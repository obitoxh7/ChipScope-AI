import { randomUUID } from 'node:crypto';
import type { BrokerActionContext } from './edaBroker';
import type { CaptureStateIdentity, DiagnosticCaptureBundle } from '../src/lib/engineering/captureContract';
import { readCapturedRaw, compareDiagnosticCaptures, captureExecutionContext } from './diagnosticCapture';
import { buildLiveCaptureScript, consumeManagedObservationPermit, LIVE_CAPTURE_CAPABILITY, verifyLiveOutput,
  type ManagedObservationPermit, type OwnedLiveWorker, type NativeWorkerOutput, type LiveWorkerWitness, type LiveSessionRegistration } from './liveCapture';
import { PHASE4_OPENROAD, PHASE4_HASH_VERIFIER, tclLiteral, assertPhase4Channels } from './phase4Template';
import { canonical, immutable, exactKeys, sha256, nativeHeader, nativeKind, safeId } from './phase4Target';

export const MANAGED_PREPARATION=immutable({id:'OPENROAD_VERIFIED_INPUT_PREPARATION_V1',version:1,timeoutMs:120000,
  maximumOutput:65536,inputs:['liberty','snapshot','sdc'],analysisBasis:'REOPENED_INPUTS_ORIGINAL_STATE_UNPROVEN'});
export type WorkerLifecycle='CREATED'|'STARTING'|'READY'|'LEASED'|'INVALIDATED'|'CLOSING'|'CLOSED'|'FAILED';
export interface WorkerIdentity {workerId:string;generation:number;processStart:string;transportId:string;imageId:string;executableSha256:string;pid:number}
export interface WorkerHealth {identity:WorkerIdentity;ownership:object;alive:boolean;sequence:number;epoch:number;untrackedCommands:number}
export interface WorkerLaunch {schemaVersion:1;identity:Omit<WorkerIdentity,'pid'>;ownership:object;inputs:Record<string,Uint8Array>;executable:string}
export interface WorkerPacket {schemaVersion:1;requestId:string;kind:'PREPARE'|'OBSERVE';sequence:number;epoch:number;command:string;commandSha256:string;timeoutMs:number;maximumOutput:number}
// Private provenance for the concrete transport. Serialization never conveys
// authority; legacy synthetic transports need not consume these records.
const launches=new WeakMap<WorkerLaunch,{transport:ManagedWorkerTransport;preparation:string;observationTemplate:string;used:boolean}>();
const packets=new WeakMap<WorkerPacket,{launch:WorkerLaunch;used:boolean}>();
export function consumeNativeLaunch(launch:WorkerLaunch,transport:ManagedWorkerTransport) {
  const grant=launches.get(launch);if(!grant||grant.transport!==transport||grant.used)throw new Error('Unissued or replayed native launch.');
  grant.used=true;return {preparation:grant.preparation,observationTemplate:grant.observationTemplate};
}
export function consumeNativePacket(packet:WorkerPacket,launch:WorkerLaunch):void {
  const grant=packets.get(packet);if(!grant||grant.launch!==launch||grant.used)throw new Error('Unissued, wrong-worker or replayed native packet.');
  grant.used=true;
}
export interface WorkerReply {schemaVersion:1;requestId:string;kind:WorkerPacket['kind'];sequence:number;epochStart:number;epochEnd:number;identity:WorkerIdentity;
  stdoutBytes:Uint8Array;stderrBytes:Uint8Array;exitCode:number|null;timedOut?:boolean;truncated?:boolean}
/** Trusted composition only, never an HTTP transport or caller command API.
 * A real driver must spawn, own sole stdin/queue, stage these bytes read-only,
 * frame both streams and attest health from that same continuously owned process.
 * No real driver is configured or launched by this module. */
export interface ManagedWorkerTransport {
  start(launch:WorkerLaunch):Promise<WorkerHealth>;
  request(packet:WorkerPacket):Promise<WorkerReply>;
  health():WorkerHealth;
  terminate():Promise<void>;
  close():Promise<void>;
}
export interface ManagedWorkerConfiguration {reference:string;evidence:DiagnosticCaptureBundle;
  inputs:{liberty:Uint8Array;snapshot:Uint8Array;sdc:Uint8Array};transportFactory:()=>ManagedWorkerTransport}
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const files={liberty:'capture.lib',snapshot:'state.odb',sdc:'state.sdc'} as const;
export function managedPreparationScript(design:string,hashes:Record<keyof typeof files,string>,executableHash:string,nonce:string):string {
  if(!safeId(design)||!safeId(nonce)||!digest(executableHash)||Object.values(hashes).some(h=>!digest(h)))throw new Error('Invalid preparation identities.');
  const checks=Object.entries(files).map(([role,name])=>`chipscope_hash ${tclLiteral('/work/'+name)} ${tclLiteral(hashes[role as keyof typeof files])}`);
  const material=sha256(canonical({contract:MANAGED_PREPARATION,design,hashes,executableHash}));
  return [PHASE4_HASH_VERIFIER,'if {[catch {',`chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral(executableHash)}`,...checks,
    `read_liberty ${tclLiteral('/work/capture.lib')}`,`read_db -hier ${tclLiteral('/work/state.odb')}`,`read_sdc ${tclLiteral('/work/state.sdc')}`,
    'set cs_managed_block [[[ord::get_db] getChip] getBlock]',
    `if {[$cs_managed_block getName] ne ${tclLiteral(design)}} { error {Managed design mismatch} }`,...checks,
    `chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral(executableHash)}`,
    `puts {CHIPSCOPE_PREPARED:${nonce}:${material}}`,'} cs_prepare_error]} { puts stderr $cs_prepare_error; error {Managed preparation failed} }',''].join('\n');
}

/** A new owned lifecycle; never an attachment/relabel of a reopened process.
 * Its managed ownership classification does not change the reopened analysis
 * basis, historical bundle origin, parasitics or exact-path equivalence. */
export class ManagedEdaWorker implements OwnedLiveWorker {
  readonly #transport:ManagedWorkerTransport;
  readonly #ownership=Object.freeze({});
  readonly #identity:Omit<WorkerIdentity,'pid'>;
  readonly #reference:string;readonly #evidence:DiagnosticCaptureBundle;readonly #context:BrokerActionContext;
  readonly #target:LiveSessionRegistration['target'];readonly #inputs:Record<string,Buffer>;readonly #hashes:Record<keyof typeof files,string>;
  #phase:WorkerLifecycle='CREATED';#epoch=0;#sequence=0;#nativeIdentity?:WorkerIdentity;
  #state?:CaptureStateIdentity;#receiptHash?:string;#lease?:ManagedObservationPermit;#reason:string|null=null;
  #leaseTimer?:ReturnType<typeof setTimeout>;
  #preparationAudit?:{receipt:object;script:string;stdout:Buffer;stderr:Buffer};
  #launch?:WorkerLaunch;
  readonly #history:WorkerLifecycle[]=['CREATED'];
  constructor(config:ManagedWorkerConfiguration) {
    if(!exactKeys(config,['reference','evidence','inputs','transportFactory'])||!safeId(config.reference)||typeof config.transportFactory!=='function'
      ||!exactKeys(config.inputs,['liberty','snapshot','sdc']))throw new Error('Trusted worker configuration only.');
    const b=config.evidence,a=b.artifacts.find(a=>a.role==='TIMING_REPORT');
    if(!a||compareDiagnosticCaptures(b,b,'ENDPOINT_IDENTITY').status!=='COMPATIBLE'||!b.observations.diagnostics
      ||!b.state.tool.imageId||!/^sha256:[a-f0-9]{64}$/.test(b.state.tool.imageId)||!digest(b.state.tool.executableSha256))throw new Error('Issued evidence and pinned tool identities required.');
    const executionContext=captureExecutionContext(b);
    readCapturedRaw(executionContext.ownerId,b,a.id);
    this.#reference=config.reference;this.#evidence=b;this.#context=executionContext;
    this.#target=immutable({...b.target,startpointKind:nativeKind(nativeHeader(b.observations.diagnostics.sourceBlock,'Startpoint').description),
      endpointKind:nativeKind(nativeHeader(b.observations.diagnostics.sourceBlock,'Endpoint').description),evidenceRefs:['sha256:'+a.sha256]});
    this.#inputs={};this.#hashes={} as Record<keyof typeof files,string>;
    for(const role of ['liberty','snapshot','sdc'] as const) {
      const bytes=Buffer.from(config.inputs[role]);if(!bytes.length||bytes.length>512*1024*1024)throw new Error('Invalid bounded preparation bytes.');
      // We reopen the exported snapshot. The historical loaded database is a
      // separate input identity, retained for historical comparison/replay.
      const expected=role==='snapshot'?b.state.inputs.exportedSnapshotSha256:role==='liberty'?b.state.inputs.libertySha256:b.state.inputs.sdcSha256;
      if(!digest(expected)||sha256(bytes)!==expected)throw new Error('Preparation input differs from bound evidence.');
      this.#inputs[files[role]]=bytes;this.#hashes[role]=expected;
    }
    this.#identity=immutable({workerId:'worker-'+randomUUID(),generation:1,processStart:randomUUID(),transportId:'transport-'+randomUUID(),
      imageId:b.state.tool.imageId,executableSha256:b.state.tool.executableSha256});
    this.#transport=config.transportFactory();Object.freeze(this);
  }
  status() {if(['READY','LEASED'].includes(this.#phase)){try{this.checkHealth();}catch{/* Status reports the invalidated lifecycle. */}}
    return immutable({phase:this.#phase,identity:this.#nativeIdentity||this.#identity,epoch:this.#epoch,sequence:this.#sequence,
    reason:this.#reason,history:[...this.#history],analysisBasis:MANAGED_PREPARATION.analysisBasis,originalStateEquivalent:false});}
  private transition(phase:WorkerLifecycle) {this.#phase=phase;this.#history.push(phase);}
  private invalidate(reason:string,failed=false) {
    clearTimeout(this.#leaseTimer);
    if(['CLOSED','CLOSING','FAILED','INVALIDATED'].includes(this.#phase))return;
    this.#epoch++;this.#reason=reason;this.transition(failed?'FAILED':'INVALIDATED');
    void Promise.resolve().then(()=>this.#transport.terminate()).catch(()=>{});
  }
  private async bounded<T>(operation:Promise<T>,ms:number):Promise<T> {
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{return await Promise.race([operation,new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Worker deadline exceeded.')),ms);})]);}
    finally{clearTimeout(timer);}
  }
  private checkHealth():WorkerHealth {
    let h:WorkerHealth;
    try {h=this.#transport.health();}catch(error){this.invalidate('Transport liveness is unavailable.',true);throw error;}
    if(!exactKeys(h,['identity','ownership','alive','sequence','epoch','untrackedCommands'])||h.ownership!==this.#ownership||h.alive!==true
      ||!this.#nativeIdentity||canonical(h.identity)!==canonical(this.#nativeIdentity)||h.sequence!==this.#sequence||h.epoch!==this.#epoch||h.untrackedCommands!==0) {
      this.invalidate('Owned process identity, state or ordering changed.');throw new Error('Invalid managed process witness.');
    }return h;
  }
  assertReady():void {if(this.#phase!=='READY')throw new Error('Worker is not READY.');this.checkHealth();}
  preparationEvidence() {
    const a=this.#preparationAudit;if(!a||!this.#receiptHash)throw new Error('No successful preparation evidence.');
    return {receipt:immutable(structuredClone(a.receipt)),sha256:this.#receiptHash,script:a.script,stdoutBytes:Buffer.from(a.stdout),stderrBytes:Buffer.from(a.stderr)};
  }
  witness():LiveWorkerWitness {
    if(!['READY','LEASED'].includes(this.#phase)||!this.#receiptHash)throw new Error('Managed state is unavailable.');this.checkHealth();
    return immutable({processNonce:this.#identity.processStart,generation:this.#identity.generation,stateEpoch:this.#epoch,preparationReceiptSha256:this.#receiptHash,
      imageId:this.#identity.imageId,executableSha256:this.#identity.executableSha256,context:this.#context,origin:'MANAGED_LIVE',alive:true,exclusive:true});
  }
  async start():Promise<void> {
    if(this.#phase!=='CREATED')throw new Error('Worker start is single-use.');this.transition('STARTING');
    try {
      const script=managedPreparationScript(this.#context.design,this.#hashes,this.#identity.executableSha256,this.#identity.workerId);
      const templateWitness:LiveWorkerWitness={processNonce:this.#identity.processStart,generation:this.#identity.generation,stateEpoch:1,
        preparationReceiptSha256:'0'.repeat(64),imageId:this.#identity.imageId,executableSha256:this.#identity.executableSha256,
        context:this.#context,origin:'MANAGED_LIVE',alive:true,exclusive:true};
      this.#launch={schemaVersion:1,identity:this.#identity,ownership:this.#ownership,
        inputs:Object.fromEntries(Object.entries(this.#inputs).map(([n,b])=>[n,Buffer.from(b)])),executable:PHASE4_OPENROAD};
      launches.set(this.#launch,{transport:this.#transport,preparation:script,
        observationTemplate:buildLiveCaptureScript({target:this.#target,witness:templateWitness,bindingDigest:'0'.repeat(64)}),used:false});
      const h=await this.bounded(this.#transport.start(this.#launch),MANAGED_PREPARATION.timeoutMs);
      if(this.status().phase!=='STARTING'||!exactKeys(h,['identity','ownership','alive','sequence','epoch','untrackedCommands'])||h.ownership!==this.#ownership||h.alive!==true||h.sequence!==0||h.epoch!==0||h.untrackedCommands!==0
        ||!exactKeys(h.identity,['workerId','generation','processStart','transportId','imageId','executableSha256','pid'])||!Number.isSafeInteger(h.identity.pid)||h.identity.pid<1
        ||canonical({...h.identity,pid:undefined})!==canonical({...this.#identity,pid:undefined}))throw new Error('Malformed or unowned process handshake.');
      this.#nativeIdentity=immutable(structuredClone(h.identity));this.checkHealth();
      const packet=this.packet('PREPARE',script,MANAGED_PREPARATION.timeoutMs,MANAGED_PREPARATION.maximumOutput);
      const reply=await this.bounded(this.#transport.request(packet),packet.timeoutMs);
      const output=this.reply(packet,reply,1);
      if(this.status().phase!=='STARTING'||output.exitCode!==0||output.timedOut||output.truncated)throw new Error('Preparation failed.');
      assertPhase4Channels(output.stdout,output.stderr,MANAGED_PREPARATION.maximumOutput);
      const marker=script.match(/puts \{(CHIPSCOPE_PREPARED:[^}]+)\}/)![1];
      if(output.stdout.split(/\r?\n/).filter(l=>l.startsWith('CHIPSCOPE_PREPARED:')).join('\n')!==marker
        ||output.stderr.split(/\r?\n/).some(l=>l.trim()&&!/^\s*\[WARNING\b/.test(l)))throw new Error('Preparation readiness proof missing or contradictory.');
      this.#epoch=1;this.#sequence=1;this.checkHealth();
      const receipt={contract:MANAGED_PREPARATION,identity:this.#nativeIdentity,inputHashes:this.#hashes,commandSha256:sha256(script),
        sequence:this.#sequence,epoch:this.#epoch,stdoutSha256:sha256(output.stdoutBytes),stderrSha256:sha256(output.stderrBytes)};
      this.#receiptHash=sha256(canonical(receipt));
      this.#preparationAudit={receipt:immutable(receipt),script,stdout:Buffer.from(output.stdoutBytes),stderr:Buffer.from(output.stderrBytes)};
      this.#state=immutable({...structuredClone(this.#evidence.state),context:this.#context,origin:'MANAGED_LIVE_CAPTURE',registrationSha256:this.#receiptHash,captureId:this.#identity.workerId,
        inputs:{loadedDatabaseSha256:this.#hashes.snapshot,exportedSnapshotSha256:null,libertySha256:this.#hashes.liberty,sdcSha256:this.#hashes.sdc,rcSha256:null},
        analysis:{recordedTimingLabel:MANAGED_PREPARATION.analysisBasis,runtimeInventorySha256:null,parasiticArtifactSha256:null},
        routing:{recordedRoutingLabel:null,segmentsSha256:null,referenceSha256:null},preparation:{scriptSha256:sha256(script),recipeVersion:MANAGED_PREPARATION.id},
        event:{capturedAt:new Date().toISOString(),sequence:1,executedPlanVersion:null},freshness:'CAPTURED_SNAPSHOT'} as CaptureStateIdentity);
      this.transition('READY');
    }catch(error){this.invalidate(error instanceof Error?error.message:'Worker startup failed.',true);throw error;}
  }
  registration():LiveSessionRegistration {this.assertReady();return {reference:this.#reference,state:this.#state!,target:this.#target,worker:this,evidence:this.#evidence};}
  /** Deliberately refuses the legacy raw-string interface. */
  async observe(_command:string,_limits:{timeoutMs:number;maximumOutput:number}):Promise<NativeWorkerOutput> {throw new Error('Object-bound broker observation permit required.');}
  async observeApproved(permit:ManagedObservationPermit):Promise<NativeWorkerOutput> {
    const action=consumeManagedObservationPermit(permit,this);this.assertReady();
    if(action.capability!==LIVE_CAPTURE_CAPABILITY.id||action.capabilityVersion!==1||action.planVersion!==1||canonical(action.target)!==canonical(this.#target)
      ||canonical(action.witness)!==canonical(this.witness())||action.command!==buildLiveCaptureScript(action)||action.commandSha256!==sha256(action.command))throw new Error('Wrong worker/state/capability binding.');
    this.#lease=permit;this.transition('LEASED');
    this.#leaseTimer=setTimeout(()=>this.invalidate('Exclusive lease publication deadline exceeded.',true),LIVE_CAPTURE_CAPABILITY.timeoutMs);
    try {
      const packet=this.packet('OBSERVE',action.command,LIVE_CAPTURE_CAPABILITY.timeoutMs,LIVE_CAPTURE_CAPABILITY.maximumOutput);
      const reply=await this.bounded(this.#transport.request(packet),packet.timeoutMs),output=this.reply(packet,reply,this.#epoch);
      if(this.#phase!=='LEASED'||this.#lease!==permit)throw new Error('Lease or lifecycle changed during observation.');
      this.#sequence=packet.sequence;this.checkHealth();
      try {verifyLiveOutput(action,output);}catch(error){this.invalidate(error instanceof Error?error.message:'Invalid native output.',true);}
      return output; // Remains LEASED until broker verification/publication.
    }catch(error){this.invalidate(error instanceof Error?error.message:'Observation transport failure.',true);throw error;}
  }
  finishApproved(permit:ManagedObservationPermit,accepted:boolean):void {
    if(this.#lease!==permit)throw new Error('Stale or replayed worker lease.');this.#lease=undefined;clearTimeout(this.#leaseTimer);
    if(!accepted){this.invalidate('Observation was not broker-published.');return;}
    if(this.#phase!=='LEASED')throw new Error('Worker failed before publication.');this.transition('READY');
  }
  private packet(kind:WorkerPacket['kind'],command:string,timeoutMs:number,maximumOutput:number):WorkerPacket {
    const packet:WorkerPacket=immutable({schemaVersion:1,requestId:randomUUID(),kind,sequence:this.#sequence+1,epoch:this.#epoch,command,commandSha256:sha256(command),timeoutMs,maximumOutput});
    packets.set(packet,{launch:this.#launch!,used:false});return packet;
  }
  private reply(packet:WorkerPacket,r:WorkerReply,endEpoch:number):NativeWorkerOutput {
    const baseKeys=['schemaVersion','requestId','kind','sequence','epochStart','epochEnd','identity','stdoutBytes','stderrBytes','exitCode'];
    const allowedKeys=[...baseKeys,...(['timedOut','truncated'] as const).filter(k=>Object.hasOwn(r,k))];
    if(!exactKeys(r,allowedKeys)||(['timedOut','truncated'] as const).some(k=>Object.hasOwn(r,k)&&typeof r[k]!=='boolean')||r.exitCode!==null&&!Number.isSafeInteger(r.exitCode)
      ||r.schemaVersion!==1||r.requestId!==packet.requestId||r.kind!==packet.kind||r.sequence!==packet.sequence||r.epochStart!==packet.epoch||r.epochEnd!==endEpoch
      ||canonical(r.identity)!==canonical(this.#nativeIdentity)||!(r.stdoutBytes instanceof Uint8Array)||!(r.stderrBytes instanceof Uint8Array)
      ||r.stdoutBytes.length>packet.maximumOutput||r.stderrBytes.length>packet.maximumOutput)throw new Error('Malformed, overflowing or wrong-process transport frame.');
    const stdoutBytes=Buffer.from(r.stdoutBytes),stderrBytes=Buffer.from(r.stderrBytes),stdout=stdoutBytes.toString('utf8'),stderr=stderrBytes.toString('utf8');
    if(!Buffer.from(stdout).equals(stdoutBytes)||!Buffer.from(stderr).equals(stderrBytes))throw new Error('Invalid native UTF-8.');
    return {exitCode:r.exitCode,stdout,stderr,stdoutBytes,stderrBytes,...(r.timedOut?{timedOut:true}:{}),...(r.truncated?{truncated:true}:{})};
  }
  invalidateState(reason='Untracked state mutation.'):void {this.invalidate(reason);}
  async close():Promise<void> {
    clearTimeout(this.#leaseTimer);
    if(this.#phase==='CLOSED')return;if(this.#phase==='CLOSING')throw new Error('Close already in progress.');
    this.#epoch++;this.transition('CLOSING');
    try {await this.bounded(this.#transport.close(),10000);this.transition('CLOSED');}
    catch(error){this.#reason='Process close failed.';this.transition('FAILED');void this.#transport.terminate().catch(()=>{});throw error;}
  }
}
