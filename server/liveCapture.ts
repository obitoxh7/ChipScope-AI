import { randomUUID } from 'node:crypto';
import type { BrokerActionContext, ExecutionRequest, ExecutionResult } from './edaBroker';
import type { CaptureExecutionReceipt, CaptureStateIdentity, DiagnosticCaptureBundle } from '../src/lib/engineering/captureContract';
import { DIAGNOSTIC_CAPTURE_PLAN } from '../src/lib/engineering/captureContract';
import { assertPhase4Channels, EXACT_NATIVE_RESOLVER, PHASE4_HASH_VERIFIER, PHASE4_OPENROAD, tclLiteral } from './phase4Template';
import { canonical, exactKeys, immutable, nativeHeader, nativeKind, safeId, sameContext, sha256, validContext, validName, type NativeKind } from './phase4Target';
import type { RegisteredCaptureSource } from './diagnosticCapture';
import { readCapturedRaw, compareDiagnosticCaptures, captureExecutionContext } from './diagnosticCapture';
import { Phase4Authorization } from './phase4Authorization';
import { parseOpenstaDiagnosticUnits } from '../src/lib/openstaDiagnostics';
import { contextValue } from '../src/lib/contextPolicy';

export const LIVE_CAPTURE_OPERATION='capture_live_setup_diagnostics';
export const LIVE_CAPTURE_CAPABILITY=immutable({id:'OPENSTA_TARGETED_EXPANDED_CAPTURE_V1' as const,version:1 as const,
  plan:DIAGNOSTIC_CAPTURE_PLAN,maximumOutput:65536,timeoutMs:120000,
  grammar:'OPENSTA_FIXED_TEXT',units:'SAME_EXCLUSIVE_STATE_FIXED_TEXT_REPORT_UNITS',
  evidence:['TIMING_CHECK_IDENTITY','ORDERED_PATH_OBSERVATIONS','TIMING_SUMMARY','UNIT_EVIDENCE','CLOCK_OBSERVATIONS'],
  unavailable:['ACTIVE_ARC_DELAY','ROUTING_REFERENCE'],
  prerequisites:['EXCLUSIVE_MANAGED_LIVE_WORKER','CONTINUOUS_PROCESS_AND_STATE_EPOCH','NATIVE_PREPARATION_RECEIPT','EXPLICIT_SINGLE_USE_APPROVAL','EXACT_EVIDENCE_TARGET'],
  semantics:'COMPONENT_SYNTAX_VALIDATED_LIVE_COMBINATION_AWAITING_REAL_VALIDATION',mutation:'NO_DESIGN_OR_CONSTRAINT_MUTATION'});
export interface LiveCaptureTarget {
  reportId:string;pathId:string;startpoint:string;endpoint:string;group:string;timingScope:'setup';
  startpointKind:NativeKind;endpointKind:NativeKind; evidenceRefs:string[];
}
export interface LiveWorkerWitness {
  processNonce:string;generation:number;stateEpoch:number;preparationReceiptSha256:string;
  imageId:string;executableSha256:string;context:BrokerActionContext;
  origin:'ORIGINAL_AUTHORITATIVE'|'MANAGED_LIVE'|'REOPENED_DIAGNOSTIC'|'PARTIAL_RECONSTRUCTION';alive:true;exclusive:true;
}
export interface NativeCaptureOutput {exitCode:number|null;stdout:string;stderr:string;timedOut?:boolean;truncated?:boolean}
export interface NativeWorkerOutput extends NativeCaptureOutput {stdoutBytes:Uint8Array;stderrBytes:Uint8Array}
export interface LiveObservation {action:LiveCaptureAction;native:NativeCaptureOutput;sequence:number;startedAt:string;finishedAt:string;continuityVerified:boolean}
const observations=new WeakSet<LiveObservation>();
const attempts=new WeakSet<LiveObservation>();
const observationBytes=new WeakMap<LiveObservation,{stdout:Buffer;stderr:Buffer;validUtf8:boolean}>();
/** Trusted managed-worker composition only. Its transport must own the entire
 * native command queue and attest process continuity/preparation, not infer
 * them from loaded filenames. Never implement this interface over HTTP facts.
 * The worker must reject concurrent/state-changing activity under this lease. */
export interface OwnedLiveWorker {
  witness():LiveWorkerWitness;
  observe(command:string,limits:{timeoutMs:number;maximumOutput:number}):Promise<NativeWorkerOutput>;
  assertReady?():void;
  observeApproved?(permit:ManagedObservationPermit):Promise<NativeWorkerOutput>;
  finishApproved?(permit:ManagedObservationPermit,accepted:boolean):void;
}
export interface ManagedObservationPermit {readonly kind:'MANAGED_OBSERVATION_PERMIT'}
const managedPermits=new WeakMap<ManagedObservationPermit,{worker:OwnedLiveWorker;action:LiveCaptureAction;used:boolean}>();
export function consumeManagedObservationPermit(permit:ManagedObservationPermit,worker:OwnedLiveWorker):LiveCaptureAction {
  const g=managedPermits.get(permit);if(!g||g.worker!==worker||g.used)throw new Error('Unissued, wrong-worker or replayed observation permit.');
  g.used=true;return g.action;
}
const observationLifecycle=new WeakMap<LiveObservation,{current:()=>void;finish:(accepted:boolean)=>void}>();
export interface LiveSessionRegistration {
  reference:string;state:CaptureStateIdentity;target:LiveCaptureTarget;worker:OwnedLiveWorker;evidence:DiagnosticCaptureBundle;
}
export interface LiveCaptureAction {
  id:string;operation:typeof LIVE_CAPTURE_OPERATION;tool:'openroad';context:BrokerActionContext;
  target:LiveCaptureTarget;state:CaptureStateIdentity;witness:LiveWorkerWitness;sessionRef:string;
  planVersion:1;capability:typeof LIVE_CAPTURE_CAPABILITY.id;capabilityVersion:1;
  bindingDigest:string;command:string;commandSha256:string;risk:'read_only';approvalStatus:'PENDING'|'APPROVED';
  approval?:{approvedBy:string;approvedAt:string};
}
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function witnessValid(w:LiveWorkerWitness):boolean {
  return exactKeys(w,['processNonce','generation','stateEpoch','preparationReceiptSha256','imageId','executableSha256','context','origin','alive','exclusive'])
    && safeId(w.processNonce)&&Number.isSafeInteger(w.generation)&&w.generation>0&&Number.isSafeInteger(w.stateEpoch)&&w.stateEpoch>=0
    && digest(w.preparationReceiptSha256)&&/^sha256:[a-f0-9]{64}$/.test(w.imageId)&&digest(w.executableSha256)&&validContext(w.context)
    && ['MANAGED_LIVE','REOPENED_DIAGNOSTIC','PARTIAL_RECONSTRUCTION'].includes(w.origin)&&w.alive===true&&w.exclusive===true;
}
const originFor=(w:LiveWorkerWitness):CaptureStateIdentity['origin']=>w.origin==='MANAGED_LIVE'?'MANAGED_LIVE_CAPTURE':w.origin==='REOPENED_DIAGNOSTIC'?'REOPENED_DIAGNOSTIC':'PARTIAL_RECONSTRUCTION';
export function buildLiveCaptureScript(action:Pick<LiveCaptureAction,'target'|'witness'|'bindingDigest'>):string {
  const {target:t,witness:w,bindingDigest:d}=action;
  if(!digest(d)||!witnessValid(w)||![t.startpoint,t.endpoint,t.group].every(validName)||!['port','pin','instance'].includes(t.startpointKind)||!['port','pin','instance'].includes(t.endpointKind)
    || !/^[A-Za-z0-9_./ -]{1,128}$/.test(t.group)||t.group.startsWith('-'))throw new Error('Invalid literal native capture target.');
  return [EXACT_NATIVE_RESOLVER,PHASE4_HASH_VERIFIER,'if {[catch {',
    `chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral(w.executableSha256)}`,
    `set cs_from [chipscope_exact ${t.startpointKind} ${tclLiteral(t.startpoint)}]`,
    `set cs_to [chipscope_exact ${t.endpointKind} ${tclLiteral(t.endpoint)}]`,
    `set cs_groups [list ${tclLiteral(t.group)}]`,
    `puts {CHIPSCOPE_CAPTURE_OBJECT:${d}:startpoint:${t.startpointKind}:${Buffer.from(t.startpoint).toString('hex')}}`,
    `puts {CHIPSCOPE_CAPTURE_OBJECT:${d}:endpoint:${t.endpointKind}:${Buffer.from(t.endpoint).toString('hex')}}`,
    `puts {CHIPSCOPE_CAPTURE_UNITS_BEGIN:${d}}`,'report_units',`puts {CHIPSCOPE_CAPTURE_UNITS_END:${d}}`,
    `puts {CHIPSCOPE_CAPTURE_REPORT_BEGIN:${d}}`,
    'report_checks -path_delay max -from $cs_from -to $cs_to -path_group $cs_groups -sort_by_slack -group_path_count 1 -endpoint_path_count 1 -fields {slew cap input net fanout} -format full_clock_expanded -digits 4 -no_line_splits',
    `puts {CHIPSCOPE_CAPTURE_REPORT_END:${d}}`,
    `chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral(w.executableSha256)}`,
    '} cs_failure]} { puts stderr $cs_failure; error {ChipScope capture failed} }',''].join('\n');
}

/** Session handles are process-owned and never reconstructed from receipts. */
export class LiveCaptureSessions {
  readonly #sessions=new Map<string,{registration:LiveSessionRegistration;baseline:LiveWorkerWitness;busy:boolean;sequence:number;quarantined:boolean}>();
  constructor(registrations:LiveSessionRegistration[]=[]) {for(const r of registrations)this.register(r);}
  private register(r:LiveSessionRegistration):void {
    if(!exactKeys(r,['reference','state','target','worker','evidence'])||!safeId(r.reference)||this.#sessions.has(r.reference)||typeof r.worker?.witness!=='function'||typeof r.worker?.observe!=='function')throw new Error('Invalid trusted session registration.');
    const w=structuredClone(r.worker.witness());
    if([...this.#sessions.values()].some(e=>e.baseline.processNonce===w.processNonce))throw new Error('One registered target lease per native process; worker aliases are refused.');
    if(!witnessValid(w)||!validContext(r.state.context)||!sameContext(w.context,r.state.context)||r.state.freshness!=='CAPTURED_SNAPSHOT'||r.state.origin!==originFor(w)
      || !digest(r.state.registrationSha256)||r.state.schemaVersion!==1
      || r.state.tool.imageId!==w.imageId||r.state.tool.executableSha256!==w.executableSha256||!digest(r.state.preparation.scriptSha256)
      || contextValue(r.state.preparation.recipeVersion).state!=='known'||!['loadedDatabaseSha256','libertySha256','sdcSha256'].every(k=>digest(r.state.inputs[k as keyof CaptureStateIdentity['inputs']])))throw new Error('Missing live state/tool/context/preparation witnesses.');
    if(!exactKeys(r.target,['reportId','pathId','startpoint','endpoint','group','timingScope','startpointKind','endpointKind','evidenceRefs'])||r.target.timingScope!=='setup'
      || ![r.target.reportId,r.target.pathId,r.target.startpoint,r.target.endpoint,r.target.group].every(validName)||!r.target.evidenceRefs.length
      || new Set(r.target.evidenceRefs).size!==r.target.evidenceRefs.length||!r.target.evidenceRefs.every(x=>/^sha256:[a-f0-9]{64}$/.test(x)))throw new Error('Target must come from registered native evidence.');
    this.assertEvidence(r,w);
    const {worker,evidence,...metadata}=r;
    this.#sessions.set(r.reference,{registration:{...immutable(structuredClone(metadata)),worker,evidence},baseline:immutable(w),busy:false,sequence:0,quarantined:false});
  }
  private assertEvidence(r:LiveSessionRegistration,w:LiveWorkerWitness):void {
    const b=r.evidence,a=b.artifacts.find(a=>a.role==='TIMING_REPORT');
    if(!a||compareDiagnosticCaptures(b,b,'ENDPOINT_IDENTITY').status!=='COMPATIBLE'||b.state.freshness!=='CAPTURED_SNAPSHOT'||!sameContext(captureExecutionContext(b),w.context)||b.completeness.find(e=>e.kind==='TIMING_CHECK_IDENTITY')?.status!=='CAPTURED'
      ||r.target.reportId!==b.target.reportId||r.target.pathId!==b.target.pathId||r.target.startpoint!==b.target.startpoint||r.target.endpoint!==b.target.endpoint||r.target.group!==b.target.group
      ||canonical(r.target.evidenceRefs)!==canonical(['sha256:'+a.sha256]))throw new Error('Session target is not the issued evidence identity.');
    const raw=Buffer.from(readCapturedRaw(w.context.ownerId,b,a.id).bytes).toString('utf8'),d=b.observations.diagnostics;
    if(!d||nativeKind(nativeHeader(d.sourceBlock,'Startpoint').description)!==r.target.startpointKind||nativeKind(nativeHeader(d.sourceBlock,'Endpoint').description)!==r.target.endpointKind||!raw.includes(d.sourceBlock))throw new Error('Native target kind/provenance is unavailable or changed.');
  }
  prepare(owner:string,input:unknown):LiveCaptureAction {
    if(!exactKeys(input,['sessionRef']))throw new Error('Only a registered live session reference is accepted.');
    const e=this.#sessions.get(String(input.sessionRef));if(!e||owner!==e.baseline.context.ownerId||e.busy)throw new Error('Live session is unavailable in this authenticated scope.');
    this.assertCurrent(e.registration.reference,e.baseline);
    e.registration.worker.assertReady?.();
    const {state,target,reference}=e.registration;
    const bindingDigest=sha256(canonical({plan:LIVE_CAPTURE_CAPABILITY.plan,capability:LIVE_CAPTURE_CAPABILITY,state,target,witness:e.baseline,reference}));
    const command=buildLiveCaptureScript({target,witness:e.baseline,bindingDigest});
    return immutable({id:'action6-'+sha256(canonical({bindingDigest,nonce:randomUUID()})),operation:LIVE_CAPTURE_OPERATION,tool:'openroad',context:e.baseline.context,
      target,state,witness:e.baseline,sessionRef:reference,planVersion:1,capability:LIVE_CAPTURE_CAPABILITY.id,capabilityVersion:1,
      bindingDigest,command,commandSha256:sha256(command),risk:'read_only',approvalStatus:'PENDING'});
  }
  assertCurrent(reference:string,witness:LiveWorkerWitness):void {
    const e=this.#sessions.get(reference),current=e?.registration.worker.witness();if(!e||e.quarantined||!current||!witnessValid(current)||canonical(current)!==canonical(witness)||canonical(e.baseline)!==canonical(witness))throw new Error('Live process/state generation changed or its witness is unavailable.');
    this.assertEvidence(e.registration,witness);
  }
  async observe(request:ExecutionRequest,authority:Phase4Authorization):Promise<LiveObservation> {
    if(!(authority instanceof Phase4Authorization)||authority.captureSessions!==this)throw new Error('Managed session requires the composed broker authority.');
    const action=authority.consumeCaptureAdapter(request);
    const e=this.#sessions.get(action.sessionRef);if(!e||e.busy)throw new Error('Exclusive capture lease unavailable.');
    this.assertCurrent(action.sessionRef,action.witness);e.busy=true;
    try {
      if(action.command!==buildLiveCaptureScript(action)||sha256(action.command)!==action.commandSha256)throw new Error('Capture command integrity failure.');
      const startedAt=new Date().toISOString();
      let timer:ReturnType<typeof setTimeout>|undefined;
      const deadline=new Promise<NativeWorkerOutput>(resolve=>{timer=setTimeout(()=>{e.quarantined=true;const message='Managed observation deadline exceeded.';resolve({exitCode:null,stdout:'',stderr:message,stdoutBytes:Buffer.alloc(0),stderrBytes:Buffer.from(message),timedOut:true});},LIVE_CAPTURE_CAPABILITY.timeoutMs);});
      let output:NativeWorkerOutput;
      const worker=e.registration.worker;
      const permit:ManagedObservationPermit=Object.freeze({kind:'MANAGED_OBSERVATION_PERMIT'});
      managedPermits.set(permit,{worker,action,used:false});
      try {output=await Promise.race([worker.observeApproved?worker.observeApproved(permit):worker.observe(action.command,{timeoutMs:LIVE_CAPTURE_CAPABILITY.timeoutMs,maximumOutput:LIVE_CAPTURE_CAPABILITY.maximumOutput}),deadline]);}
      finally {clearTimeout(timer);}
      const {stdoutBytes,stderrBytes,...native}=output;
      const raw={stdout:Buffer.from(stdoutBytes),stderr:Buffer.from(stderrBytes)};
      const validUtf8=raw.stdout.toString('utf8')===native.stdout&&raw.stderr.toString('utf8')===native.stderr
        &&Buffer.from(native.stdout).equals(raw.stdout)&&Buffer.from(native.stderr).equals(raw.stderr);
      let continuityVerified=true;
      try {this.assertCurrent(action.sessionRef,action.witness);}catch{continuityVerified=false;e.quarantined=true;}
      if(native.timedOut)e.quarantined=true;
      const observation=immutable({action,native:structuredClone(native),sequence:++e.sequence,startedAt,finishedAt:new Date().toISOString(),continuityVerified});observations.add(observation);attempts.add(observation);observationBytes.set(observation,{...raw,validUtf8});
      observationLifecycle.set(observation,{current:()=>this.assertCurrent(action.sessionRef,action.witness),finish:accepted=>worker.finishApproved?.(permit,accepted)});return observation;
    } catch(error) {e.quarantined=true;throw error;} finally {e.busy=false;}
  }
}
export function readObservationBytes(observation:LiveObservation,requireUtf8=true):{stdout:Buffer;stderr:Buffer} {
  const raw=observationBytes.get(observation);if(!raw||requireUtf8&&!raw.validUtf8)throw new Error('Unissued or invalid UTF-8 native channels.');
  if(requireUtf8&&(raw.stdout.length>LIVE_CAPTURE_CAPABILITY.maximumOutput||raw.stderr.length>LIVE_CAPTURE_CAPABILITY.maximumOutput))throw new Error('Native byte output limit exceeded.');
  return {stdout:Buffer.from(raw.stdout),stderr:Buffer.from(raw.stderr)};
}

export function verifyLiveOutput(action:LiveCaptureAction,native:NativeCaptureOutput):{report:string;units:string} {
  const max=LIVE_CAPTURE_CAPABILITY.maximumOutput;
  if(native.exitCode!==0||native.timedOut||native.truncated||typeof native.stdout!=='string'||typeof native.stderr!=='string'||Buffer.byteLength(native.stdout)>max||Buffer.byteLength(native.stderr)>max)throw new Error('Native execution failed or output is incomplete.');
  assertPhase4Channels(native.stdout,native.stderr,max);
  if(native.stderr.includes('CHIPSCOPE_CAPTURE_')||native.stderr.split(/\r?\n/).some(l=>l.trim()&&!/^\s*\[WARNING\b/.test(l))||/[\x00-\x08\x0e-\x1f\x7f]/.test(native.stdout))throw new Error('Unclassified or conflicting native stderr.');
  const d=action.bindingDigest,t=action.target,lines=native.stdout.split(/\r?\n/);
  const markers=[`CHIPSCOPE_CAPTURE_OBJECT:${d}:startpoint:${t.startpointKind}:${Buffer.from(t.startpoint).toString('hex')}`,
    `CHIPSCOPE_CAPTURE_OBJECT:${d}:endpoint:${t.endpointKind}:${Buffer.from(t.endpoint).toString('hex')}`,
    `CHIPSCOPE_CAPTURE_UNITS_BEGIN:${d}`,`CHIPSCOPE_CAPTURE_UNITS_END:${d}`,`CHIPSCOPE_CAPTURE_REPORT_BEGIN:${d}`,`CHIPSCOPE_CAPTURE_REPORT_END:${d}`];
  const found=lines.filter(l=>l.trimStart().startsWith('CHIPSCOPE_CAPTURE_'));
  if(canonical(found)!==canonical(markers))throw new Error('Native capture frame or exact-object proof mismatch.');
  const units=lines.slice(lines.indexOf(markers[2])+1,lines.indexOf(markers[3])).join('\n');
  const declared=parseOpenstaDiagnosticUnits(units,'units.log',sha256(units));
  if(!declared.time||!declared.capacitance)throw new Error('Fixed-text capture units are missing, unsupported or ambiguous.');
  const report=lines.slice(lines.indexOf(markers[4])+1,lines.indexOf(markers[5])).join('\n');
  const start=nativeHeader(native.stdout,'Startpoint'),end=nativeHeader(native.stdout,'Endpoint');
  if(start.name!==t.startpoint||end.name!==t.endpoint||nativeKind(start.description)!==t.startpointKind||nativeKind(end.description)!==t.endpointKind
    || nativeHeader(report,'Startpoint').name!==t.startpoint||nativeHeader(report,'Endpoint').name!==t.endpoint
    || report.split('\n').filter(l=>l.startsWith('Path Group:')).join('\n')!==`Path Group: ${t.group}`
    || report.split('\n').filter(l=>l.startsWith('Path Type:')).join('\n')!=='Path Type: max'||/unconstrained/i.test(report))throw new Error('Native report does not match the approved target.');
  return {report,units};
}
/** The native report is preserved separately. This deterministic parser input
 * explicitly supplies ONLY fixed-text time units established by this same
 * leased observation; it does not infer JSON encoding or change native bytes. */
export function nativeParserEnvelope(report:string,units:string):string {
  const time=parseOpenstaDiagnosticUnits(units,'units.log',sha256(units)).time;
  return time?`Report: setup\nTime Unit: ${time.unit}\n${report}`:report;
}

interface RegistrationGrant {metadata:string;used:boolean;observation:LiveObservation;resultIssued:boolean}
const registrations=new WeakMap<CaptureExecutionReceipt,RegistrationGrant>();
const results=new WeakMap<ExecutionResult,{request:ExecutionRequest;receipt:CaptureExecutionReceipt;verified:boolean;fingerprint:string;publish:()=>string}>();
const failures=new WeakMap<ExecutionResult,{request:ExecutionRequest;fingerprint:string;verified:boolean}>();
/** Only an actual broker-approved observation can issue a receipt. Copies of
 * observation metadata are insufficient, including copies of native stdout. */
export function sealCollectedRegistration(observation:LiveObservation,source:RegisteredCaptureSource):CaptureExecutionReceipt {
  if(!observations.has(observation)||!observation.continuityVerified)throw new Error('Unissued native observation or changed live analysis state.');
  readObservationBytes(observation);
  const {action,native,sequence,startedAt,finishedAt}=observation,parsed=verifyLiveOutput(action,native);
  if(source.ownerId!==action.context.ownerId||source.state.origin!==originFor(action.witness)||!sameContext(source.state.context as BrokerActionContext,action.context)
    || source.state.event.executedPlanVersion!==1||source.state.event.sequence!==sequence||source.state.event.capturedAt!==finishedAt
    || source.selection.path.startpoint!==action.target.startpoint||source.selection.path.endpoint!==action.target.endpoint||source.selection.path.group!==action.target.group)throw new Error('Collected source differs from the approved observation.');
  if(canonical({...source.state,event:action.state.event,registrationSha256:action.state.registrationSha256,captureId:action.state.captureId})!==canonical(action.state))throw new Error('Captured analysis state substitution.');
  const expected:Record<string,string>={STDOUT:native.stdout,STDERR:native.stderr,NATIVE_REPORT:parsed.report,TIMING_REPORT:nativeParserEnvelope(parsed.report,parsed.units),UNIT_LOG:parsed.units,RECIPE:action.command};
  for(const [role,text]of Object.entries(expected)) {
    const refs=source.artifacts.filter(a=>a.role===role);if(refs.length!==1||sha256(source.read(refs[0].fileName))!==sha256(text)||refs[0].sha256!==sha256(text))throw new Error('Collected raw artifact substitution.');
  }
  const hashes=Object.fromEntries(source.artifacts.map(a=>[a.fileName,a.sha256]));
  const material={schemaVersion:1 as const,actionId:action.id,approval:action.approval!,planId:DIAGNOSTIC_CAPTURE_PLAN.id,planVersion:1 as const,
    capability:LIVE_CAPTURE_CAPABILITY.id,capabilityVersion:1 as const,bindingDigest:action.bindingDigest,commandSha256:action.commandSha256,parserEnvelopeVersion:1 as const,
    stateIdentity:sha256(canonical({policy:DIAGNOSTIC_CAPTURE_PLAN.id,state:source.state})),worker:{processNonce:action.witness.processNonce,generation:action.witness.generation,stateEpoch:action.witness.stateEpoch,preparationReceiptSha256:action.witness.preparationReceiptSha256},
    startedAt,finishedAt,sequence,exitCode:0 as const,stdoutSha256:sha256(native.stdout),stderrSha256:sha256(native.stderr),artifactHashes:hashes,origin:source.state.origin,context:source.state.context};
  const receipt:CaptureExecutionReceipt=immutable({...material,id:sha256(canonical(material))});
  const {read,...metadata}=source;registrations.set(receipt,{metadata:canonical(metadata),used:false,observation,resultIssued:false});observations.delete(observation);return receipt;
}
export function consumeCollectedRegistration(receipt:CaptureExecutionReceipt,source:RegisteredCaptureSource):boolean {
  const g=registrations.get(receipt),{read,...metadata}=source;
  if(!g||g.used||g.metadata!==canonical(metadata))return false;g.used=true;return true;
}
export function sealCollectedResult(result:ExecutionResult,request:ExecutionRequest,receipt:CaptureExecutionReceipt,bundle:DiagnosticCaptureBundle,publish:()=>string):void {
  const g=registrations.get(receipt);
  if(!g?.used||g.resultIssued||g.observation.action!==request.captureAction||result.captureReceipt!==receipt||result.state!=='completed'||result.exitCode!==0)throw new Error('Unissued, replayed or unbound collection result.');
  if(!exactKeys(result,['id','state','tool','startedAt','finishedAt','exitCode','stdout','stderr','artifacts','captureReceipt'])||bundle.collection!==receipt||bundle.stateIdentity!==receipt.stateIdentity
    || bundle.completeness.some(e=>e.required&&e.status!=='CAPTURED')||canonical(result.artifacts)!==canonical(['capture6-'+receipt.id]))throw new Error('Capture completion requires the exact validated bundle and artifact reference.');
  for(const a of bundle.artifacts)readCapturedRaw(request.ownerId,bundle,a.id);
  immutable(result);
  g.resultIssued=true;
  attempts.delete(g.observation);
  results.set(result,{request,receipt,verified:false,fingerprint:canonical(result),publish:()=>{
    const lifecycle=observationLifecycle.get(g.observation);let accepted=false;
    try {lifecycle?.current();const ref=publish();accepted=true;return ref;}finally{lifecycle?.finish(accepted);}
  }});
}
export function verifyCollectedResult(request:ExecutionRequest,result:ExecutionResult):boolean {
  if(result.state==='failed') {const proof=failures.get(result);if(!proof||proof.verified||proof.request!==request||canonical(result)!==proof.fingerprint)return false;proof.verified=true;return true;}
  const proof=results.get(result);if(!proof||proof.verified||proof.request!==request||canonical(result)!==proof.fingerprint||result.state!=='completed'||result.exitCode!==0||result.captureReceipt!==proof.receipt
    || sha256(result.stdout)!==proof.receipt.stdoutSha256||sha256(result.stderr)!==proof.receipt.stderrSha256)return false;
  proof.verified=true;return proof.publish()===result.artifacts[0];
}
export function sealFailedCollectedResult(result:ExecutionResult,request:ExecutionRequest,observation:LiveObservation):void {
  // A valid observation may have already consumed its registration grant before
  // a parse/storage failure; it still belongs to the same approved action.
  if(!attempts.has(observation)||observation.action!==request.captureAction||result.state!=='failed'||result.captureReceipt||result.artifacts.length)throw new Error('Unbound or replayed failed collection result.');
  failures.set(result,{request,fingerprint:canonical(result),verified:false});observations.delete(observation);
  attempts.delete(observation);
  try {observationLifecycle.get(observation)?.finish(false);}catch{/* Invalidated workers cannot recover through failure handling. */}
}
