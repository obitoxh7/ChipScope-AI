import { ManagedEdaWorker, type ManagedWorkerTransport, type WorkerHealth, type WorkerLaunch, type WorkerPacket, type WorkerReply } from '../../server/managedWorker';
import { liveFixture } from './phase6cSynthetic';
import { LiveCaptureSessions } from '../../server/liveCapture';
import { sha256 } from '../../server/phase4Target';
import { Phase4Authorization } from '../../server/phase4Authorization';
import { LocalPhase4EvidenceResolver } from '../../server/phase4Evidence';
import { LiveCaptureAdapter } from '../../server/liveCaptureAdapter';
import { LiveCaptureStore } from '../../server/liveCaptureStore';
import { EdaBroker } from '../../server/edaBroker';
import { ValidatedActionService } from '../../server/validatedActions';
import type { LiveCaptureAction } from '../../server/liveCapture';
import assert from 'node:assert/strict';

/** Fake packets only: cannot spawn Docker, OpenROAD, a shell or any process. */
export class SyntheticManagedTransport implements ManagedWorkerTransport {
  launch?:WorkerLaunch;current?:WorkerHealth;requests:WorkerPacket[]=[];terminations=0;closed=0;
  handshake:(h:WorkerHealth)=>WorkerHealth=h=>h;
  response:(r:WorkerReply,p:WorkerPacket)=>WorkerReply=r=>r;
  pause?:Promise<void>;after=()=>{};
  constructor(readonly native:(command:string)=>Promise<import('../../server/liveCapture').NativeWorkerOutput>){}
  async start(launch:WorkerLaunch):Promise<WorkerHealth> {
    this.launch=launch;this.current={identity:{...launch.identity,pid:1234},ownership:launch.ownership,alive:true,sequence:0,epoch:0,untrackedCommands:0};
    return this.handshake(this.current);
  }
  health():WorkerHealth {if(!this.current)throw new Error('Not started.');return this.current;}
  async request(p:WorkerPacket):Promise<WorkerReply> {
    this.requests.push(p);if(p.kind==='OBSERVE'&&this.pause)await this.pause;
    const h=this.health();let output;
    if(p.kind==='PREPARE') {const marker=p.command.match(/puts \{(CHIPSCOPE_PREPARED:[^}]+)\}/)![1];output={stdoutBytes:Buffer.from(marker+'\n'),stderrBytes:Buffer.alloc(0),exitCode:0};}
    else output=await this.native(p.command);
    h.sequence=p.sequence;h.epoch=p.kind==='PREPARE'?1:p.epoch;
    const reply=this.response({schemaVersion:1,requestId:p.requestId,kind:p.kind,sequence:p.sequence,epochStart:p.epoch,epochEnd:h.epoch,
      identity:structuredClone(h.identity),stdoutBytes:output.stdoutBytes,stderrBytes:output.stderrBytes,exitCode:output.exitCode},p);
    this.after();return reply;
  }
  async terminate():Promise<void> {this.terminations++;if(this.current)this.current.alive=false;}
  async close():Promise<void> {this.closed++;if(this.current)this.current.alive=false;}
}
export function managedFixture() {
  const base=liveFixture('REOPENED_DIAGNOSTIC');
  const inputs={liberty:Buffer.from('synthetic-liberty'),snapshot:Buffer.from('synthetic-odb'),sdc:Buffer.from('synthetic-sdc')};
  base.base.source.state.inputs.exportedSnapshotSha256=sha256(inputs.snapshot);
  base.base.source.state.inputs.libertySha256=sha256(inputs.liberty);base.base.source.state.inputs.sdcSha256=sha256(inputs.sdc);
  const evidence=base.base.resolve();
  const transport=new SyntheticManagedTransport(command=>base.registration.worker.observe(command,{timeoutMs:120000,maximumOutput:65536}));
  const config={reference:'synthetic-managed-6d',evidence,inputs,transportFactory:()=>transport};
  const worker=new ManagedEdaWorker(config);
  let clock=Date.now();
  const compose=()=>{const sessions=new LiveCaptureSessions([worker.registration()]);
    const authority=new Phase4Authorization(new LocalPhase4EvidenceResolver(),()=>new Date(clock).toISOString(),sessions);
    const store=new LiveCaptureStore(base.temp),adapter=new LiveCaptureAdapter(authority,store),broker=new EdaBroker(new Map([['openroad',adapter]]),undefined,authority);
    const service=new ValidatedActionService(broker,authority),owner=base.owner;
    const prepare=()=>{const r=service.prepareCapture(owner,{sessionRef:config.reference});assert.equal(r.status,'VALIDATED_TEMPLATE','reason' in r?r.reason:'');return (r as {action:LiveCaptureAction}).action;};
    const authorize=(a=prepare())=>authority.authorizeCapture(owner,a.id,{approved:true,context:a.context,targetDigest:a.bindingDigest}).request;
    const collect=async()=>broker.execute(authorize());
    return {sessions,authority,store,adapter,broker,service,owner,prepare,authorize,collect};};
  const cleanup=async()=>{await worker.close().catch(()=>{});base.cleanup();};
  return {worker,transport,config,base,compose,cleanup,advanceClock:(ms:number)=>{clock+=ms;}};
}
