import type { Readable, Writable } from 'node:stream';
import type { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { consumeNativeLaunch, consumeNativePacket, type ManagedWorkerTransport, type WorkerHealth, type WorkerIdentity, type WorkerLaunch, type WorkerPacket, type WorkerReply } from './managedWorker';
import { canonical, exactKeys, immutable, sha256 } from './phase4Target';
import { PHASE4_OPENROAD } from './phase4Template';
import { NativeStreamParser, wireHeader, EMPTY_DIGEST, ZERO_BINDING, type WireBinding } from './nativeWorkerProtocol';
import { readContainerId, stageNativeWorker, verifyNativeStaging, type NativeStaging } from './nativeWorkerStaging';
import { disabledNativeHost } from './nativeWorkerHost';

export const PINNED_NATIVE_IMAGE='sha256:2e5bf6fe865e102ca2313aba1d849da50f5973bc91c4212a2f68e7d905a39c8f';
export const PINNED_NATIVE_EXECUTABLE_SHA256='62dd60d4c77fd03f75a3601507e47f6edcb4dcbe6e24d24c1b1f49b61be17283';
export const NATIVE_SPAWN_OPTIONS=Object.freeze({shell:false as const,windowsHide:true,stdio:['pipe','pipe','pipe'] as const});
export interface NativeChild extends EventEmitter {
  readonly pid:number;readonly stdin:Writable;readonly stdout:Readable;readonly stderr:Readable;
  readonly exitCode:number|null;kill(signal:'SIGKILL'):boolean;
}
export interface NativeHost {
  // Trusted, injected composition only. Nothing accepts this through JSON/API.
  spawn(file:'docker',argv:readonly string[],options:typeof NATIVE_SPAWN_OPTIONS):NativeChild;
  execFile(file:'docker',argv:readonly string[],options:{shell:false;windowsHide:true;timeout:number;maxBuffer:number}):Promise<Buffer>;
  attestPrivateDirectory(directory:string):Promise<void>;
  // Optional trusted local composition gate, inside the startup deadline.
  beforeSpawn?():Promise<void>;
}
export function nativeDockerArgv(launch:WorkerLaunch,stage:NativeStaging):readonly string[] {
  verifyNativeStaging(stage);
  if(launch.executable!==PHASE4_OPENROAD||launch.identity.imageId!==PINNED_NATIVE_IMAGE||launch.identity.executableSha256!==PINNED_NATIVE_EXECUTABLE_SHA256
    ||!/^worker-[a-f0-9-]{36}$/.test(launch.identity.workerId)||stage.container!=='chipscope-managed-'+launch.identity.workerId
    ||/[\x00-\x1f,]/.test(stage.directory)||!stage.directory.endsWith('inputs'))throw new Error('Invalid pinned executable/image or mount identity.');
  return Object.freeze(['run','--rm','--name',stage.container,'--cidfile',stage.cidFile,'--pull=never','--network','none','--read-only','-i',
    '--mount','type=bind,source='+stage.directory+',target=/work,readonly','--entrypoint',PHASE4_OPENROAD,PINNED_NATIVE_IMAGE,'-no_init','-exit','/work/worker-bootstrap.tcl']);
}
interface Pending {
  binding:WireBinding;outputs:Partial<Record<'stdout'|'stderr',{status:number;body:Buffer}>>;
  resolve:(reply:WorkerReply)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>;
}
/** Concrete sole-channel driver. This module imports no process launcher.
 * Its default executor cannot spawn. Only an injected synthetic host is used
 * in this phase; future real composition needs separate approval and review. */
export class NativeManagedTransport implements ManagedWorkerTransport {
  readonly #host:NativeHost;#launch?:WorkerLaunch;#stage?:NativeStaging;#program?:{preparation:string;observationTemplate:string};
  #child?:NativeChild;#childPid?:number;#identity?:WorkerIdentity;#cid?:string;#alive=false;#used=false;#failed=false;#reason?:string;
  #sequence=0;#epoch=0;#pending?:Pending;#closing=false;#closeFrames=false;#exitCode:number|null=null;
  #hello=new Map<string,string>();#parsers?:Record<'stdout'|'stderr',NativeStreamParser>;
  #startResolve?:()=>void;#startReject?:(error:Error)=>void;#closeResolve?:()=>void;#closeReject?:(error:Error)=>void;
  #seen=new Set<string>();#argv?:readonly string[];
  #eof=new Set<string>();
  #startupDeadline=0;
  constructor(host:NativeHost=disabledNativeHost){this.#host=host;Object.freeze(this);}
  reviewPackage() {
    if(!this.#stage||!this.#launch||!this.#argv)throw new Error('No staged launch package.');
    return immutable({classification:'SYNTHETIC_SOFTWARE_PACKAGE_NOT_NATIVE_VALIDATION',file:'docker',argv:[...this.#argv],options:NATIVE_SPAWN_OPTIONS,
      identity:{...this.#launch.identity},staging:{...this.#stage},preparation:this.#program!.preparation,observationTemplate:this.#program!.observationTemplate});
  }
  private fail(reason:string):void {
    if(this.#failed)return;this.#failed=true;this.#reason=reason;this.#alive=false;
    const error=new Error(reason);this.#startReject?.(error);this.#closeReject?.(error);
    if(this.#pending){clearTimeout(this.#pending.timer);this.#pending.reject(error);this.#pending=undefined;}
    void this.terminate().catch(()=>{});
  }
  private binding(requestId:string,kind:WireBinding['kind'],sequence:number,epochEnd:number,commandSha256:string,bindingDigest=ZERO_BINDING):WireBinding {
    return {identity:this.#identity!,container:this.#stage!.container,stagingId:this.#stage!.stagingId,bootstrapSha256:this.#stage!.bootstrapSha256,
      requestId,kind,sequence,epochStart:this.#epoch,epochEnd,commandSha256,bindingDigest};
  }
  private hello(channel:'stdout'|'stderr',header:string):void {
    if(this.#hello.has(channel)||this.#alive||this.#pending||!this.#launch||!this.#stage)throw new Error('Unsolicited startup identity.');
    const fields=header.split('|'),pid=Number(fields[13]);
    if(!/^[1-9][0-9]*$/.test(fields[13])||!Number.isSafeInteger(pid))throw new Error('Invalid native PID.');
    const identity={...this.#launch.identity,pid};
    const expected:WireBinding={identity,container:this.#stage.container,stagingId:this.#stage.stagingId,bootstrapSha256:this.#stage.bootstrapSha256,
      requestId:identity.processStart,kind:'START',sequence:0,epochStart:0,epochEnd:0,commandSha256:EMPTY_DIGEST,bindingDigest:ZERO_BINDING};
    if(header!==wireHeader(expected,'HELLO',channel,'0')||this.#identity&&canonical(identity)!==canonical(this.#identity))throw new Error('Wrong native startup identity.');
    this.#identity=immutable(identity);this.#hello.set(channel,header);
    if(this.#hello.size===2)this.#startResolve?.();
  }
  private end(channel:'stdout'|'stderr',status:number,body:Buffer):void {
    const p=this.#pending;if(!p||p.outputs[channel])throw new Error('Unsolicited or duplicate native END.');
    p.outputs[channel]={status,body};
    const out=p.outputs.stdout,err=p.outputs.stderr;if(!out||!err)return;
    if(out.status!==err.status||out.status!==0)throw new Error('Contradictory or failed native Tcl status.');
    if(p.binding.kind==='CLOSE'&&(out.body.length||err.body.length))throw new Error('Unexpected close report body.');
    clearTimeout(p.timer);this.#pending=undefined;this.#sequence=p.binding.sequence;this.#epoch=p.binding.epochEnd;
    if(p.binding.kind==='CLOSE')this.#closeFrames=true;
    else {this.#parsers!.stdout.idle();this.#parsers!.stderr.idle();}
    p.resolve({schemaVersion:1,requestId:p.binding.requestId,kind:p.binding.kind as WorkerPacket['kind'],sequence:this.#sequence,
      epochStart:p.binding.epochStart,epochEnd:this.#epoch,identity:this.#identity!,stdoutBytes:out.body,stderrBytes:err.body,exitCode:status});
  }
  async start(launch:WorkerLaunch):Promise<WorkerHealth> {
    if(this.#used)throw new Error('Native start is single-use; no attachment/retry.');this.#used=true;
    this.#startupDeadline=Date.now()+120000;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      const startup=new Promise<void>((resolve,reject)=>{this.#startResolve=resolve;this.#startReject=reject;
        timer=setTimeout(()=>this.fail('Native startup deadline exceeded.'),120000);});
      // Handle rejection even while staging/attestation is pending.
      void startup.catch(()=>{});
      this.#program=consumeNativeLaunch(launch,this);this.#launch=launch;
      this.#stage=await stageNativeWorker(launch,this.#program,root=>this.#host.attestPrivateDirectory(root));this.#argv=nativeDockerArgv(launch,this.#stage);
      verifyNativeStaging(this.#stage);
      await this.#host.beforeSpawn?.();verifyNativeStaging(this.#stage);
      if(this.#failed)throw new Error(this.#reason);
      // Synchronous staging/verification can delay delivery of the timer.
      // The existing shared deadline must also gate the actual OS handoff.
      if(Date.now()>=this.#startupDeadline)throw new Error('Native startup deadline exceeded.');
      const child=this.#host.spawn('docker',this.#argv,NATIVE_SPAWN_OPTIONS);this.#child=child;
      if(!Number.isSafeInteger(child.pid)||child.pid<1)throw new Error('Unowned Docker client process.');
      this.#childPid=child.pid;
      const parser=(channel:'stdout'|'stderr')=>new NativeStreamParser(channel,h=>this.hello(channel,h),(s,b)=>this.end(channel,s,b),r=>this.fail(r));
      this.#parsers={stdout:parser('stdout'),stderr:parser('stderr')};
      for(const channel of ['stdout','stderr'] as const){child[channel].on('data',chunk=>this.#parsers![channel].push(chunk));
        child[channel].on('end',()=>{this.#parsers![channel].eof(this.#closing&&this.#closeFrames);this.#eof.add(channel);this.finishClose();});child[channel].on('error',()=>this.fail('Native stream error.'));}
      child.stdin.on('error',()=>this.fail('Native command channel error.'));
      child.on('error',()=>this.fail('Native child error.'));
      child.on('exit',(code:number|null)=>{this.#exitCode=code;this.#alive=false;
        if(this.#closing&&this.#closeFrames&&code===0)this.finishClose();else this.fail('Unexpected native child exit.');});
      await startup;
      this.#cid=readContainerId(this.#stage);await this.attestContainer();verifyNativeStaging(this.#stage);
      if(this.#failed||child.exitCode!==null)throw new Error('Native process changed during startup.');
      if(Date.now()>=this.#startupDeadline)throw new Error('Native startup deadline exceeded.');
      this.#alive=true;return this.health();
    } catch(error){this.fail(error instanceof Error?error.message:'Native start failed.');throw error;}
    finally {clearTimeout(timer);this.#startResolve=undefined;this.#startReject=undefined;}
  }
  private async attestContainer():Promise<void> {
    if(!this.#cid||!this.#stage)throw new Error('Container ownership unavailable.');
    const projection='{"Id":{{json .Id}},"Name":{{json .Name}},"Image":{{json .Image}},"Running":{{json .State.Running}},"ReadonlyRootfs":{{json .HostConfig.ReadonlyRootfs}},"NetworkMode":{{json .HostConfig.NetworkMode}},"Entrypoint":{{json .Config.Entrypoint}},"Cmd":{{json .Config.Cmd}},"Mounts":{{json .Mounts}}}';
    const bytes=await this.#host.execFile('docker',['container','inspect',this.#cid,'--format',projection],{shell:false,windowsHide:true,timeout:10000,maxBuffer:4096});
    if(bytes.length>4096||!Buffer.from(bytes.toString('utf8')).equals(bytes))throw new Error('Invalid container attestation.');
    const text=bytes.toString('utf8').replace(/\n$/,''),actual=JSON.parse(text);
    // The projection is compact JSON. Canonical reserialization rejects
    // duplicate/conflicting fields rather than letting JSON.parse overwrite.
    if(JSON.stringify(actual)!==text||!exactKeys(actual,['Id','Name','Image','Running','ReadonlyRootfs','NetworkMode','Entrypoint','Cmd','Mounts'])
      ||actual.Id!==this.#cid||actual.Name!=='/'+this.#stage.container||actual.Image!==PINNED_NATIVE_IMAGE||actual.Running!==true
      ||actual.ReadonlyRootfs!==true||actual.NetworkMode!=='none'||canonical(actual.Entrypoint)!==canonical([PHASE4_OPENROAD])
      ||canonical(actual.Cmd)!==canonical(['-no_init','-exit','/work/worker-bootstrap.tcl'])||!Array.isArray(actual.Mounts)||actual.Mounts.length!==1
      ||actual.Mounts[0].Type!=='bind'||actual.Mounts[0].Destination!=='/work'||actual.Mounts[0].RW!==false||actual.Mounts[0].Source!==this.#stage.directory)throw new Error('Created container identity/envelope mismatch.');
  }
  health():WorkerHealth {
    if(!this.#identity||!this.#launch)throw new Error('Native worker not started.');
    if(this.#alive&&!this.#failed)try{verifyNativeStaging(this.#stage!);if(this.#child!.pid!==this.#childPid||this.#child!.exitCode!==null||readContainerId(this.#stage!)!==this.#cid)throw new Error('Owned process/staging changed.');}
    catch(error){this.fail(error instanceof Error?error.message:'Native ownership unavailable.');}
    return {identity:this.#identity,ownership:this.#launch.ownership,alive:this.#alive&&!this.#failed,sequence:this.#sequence,epoch:this.#epoch,untrackedCommands:this.#failed?1:0};
  }
  private send(binding:WireBinding,timeoutMs:number):Promise<WorkerReply> {
    if(this.#pending||this.#failed||!this.#alive||this.#seen.has(binding.requestId))throw new Error('Unavailable, concurrent or replayed native request.');
    this.#seen.add(binding.requestId);
    return new Promise<WorkerReply>((resolve,reject)=>{
      this.#parsers!.stdout.expect(binding);this.#parsers!.stderr.expect(binding);
      this.#pending={binding,outputs:{},resolve,reject,timer:setTimeout(()=>this.fail('Native request deadline exceeded.'),timeoutMs)};
      const bytes=Buffer.from(wireHeader(binding,'REQUEST','stdin','-')+'\n','ascii');
      this.#child!.stdin.write(bytes,error=>{if(error)this.fail('Native request write failed.');});
    });
  }
  async request(packet:WorkerPacket):Promise<WorkerReply> {
    try {
      if(!this.#launch||this.#closing||!this.health().alive)throw new Error('Native lifecycle unavailable.');
      consumeNativePacket(packet,this.#launch);
      if(!exactKeys(packet,['schemaVersion','requestId','kind','sequence','epoch','command','commandSha256','timeoutMs','maximumOutput'])
        ||packet.schemaVersion!==1||packet.sequence!==this.#sequence+1||packet.epoch!==this.#epoch||packet.timeoutMs!==120000||packet.maximumOutput!==65536
        ||!/^[a-f0-9-]{36}$/.test(packet.requestId)||sha256(packet.command)!==packet.commandSha256)throw new Error('Invalid issued packet contract.');
      let bindingDigest=ZERO_BINDING;
      if(packet.kind==='PREPARE') {if(this.#sequence!==0||this.#epoch!==0||packet.command!==this.#program!.preparation)throw new Error('Invalid preparation program.');}
      else if(packet.kind==='OBSERVE') {
        bindingDigest=packet.command.match(/CHIPSCOPE_CAPTURE_OBJECT:([a-f0-9]{64}):/)?.[1]||'';
        if(this.#epoch!==1||bindingDigest===ZERO_BINDING||packet.command!==this.#program!.observationTemplate.replaceAll(ZERO_BINDING,bindingDigest))throw new Error('Unsupported observation program.');
      } else throw new Error('Unsupported native capability.');
      const remaining=packet.kind==='PREPARE'?this.#startupDeadline-Date.now():packet.timeoutMs;
      if(remaining<=0)throw new Error('Combined startup/preparation deadline exceeded.');
      const reply=await this.send(this.binding(packet.requestId,packet.kind,packet.sequence,packet.kind==='PREPARE'?1:this.#epoch,packet.commandSha256,bindingDigest),Math.min(packet.timeoutMs,remaining));
      if(!this.health().alive)throw new Error('Transport uncertainty after native reply.');return reply;
    } catch(error){this.fail(error instanceof Error?error.message:'Native request failed.');throw error;}
  }
  async terminate():Promise<void> {
    this.#alive=false;
    if(this.#child&&this.#child.pid===this.#childPid)this.#child.kill('SIGKILL');
    if(this.#cid) {try{await this.attestContainer();await this.#host.execFile('docker',['container','kill',this.#cid],{shell:false,windowsHide:true,timeout:10000,maxBuffer:4096});}catch{/* Never kill by guessed name or unverified identity. */}}
  }
  private finishClose():void {
    if(this.#closing&&this.#closeFrames&&this.#exitCode===0&&this.#eof.size===2&&!this.#failed)this.#closeResolve?.();
  }
  async close():Promise<void> {
    if(this.#closing)throw new Error('Native close is single-use.');
    if(!this.#used||this.#failed){await this.terminate();return;}
    if(this.#pending){this.fail('Close interrupted outstanding native request.');await this.terminate();return;}
    this.#closing=true;let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      const exit=new Promise<void>((resolve,reject)=>{this.#closeResolve=resolve;this.#closeReject=reject;timer=setTimeout(()=>this.fail('Native close deadline exceeded.'),10000);});
      void exit.catch(()=>{});
      await this.send(this.binding(randomUUID(),'CLOSE',this.#sequence+1,this.#epoch,EMPTY_DIGEST),10000);
      this.#child!.stdin.end();await exit;
      if(this.#failed||this.#exitCode!==0)throw new Error('Native close did not establish successful exit.');
    }catch(error){this.fail(error instanceof Error?error.message:'Native close failed.');throw error;}
    finally {clearTimeout(timer);this.#closeResolve=undefined;this.#closeReject=undefined;}
  }
}
