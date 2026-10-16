import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { NativeManagedTransport, NATIVE_SPAWN_OPTIONS, PINNED_NATIVE_IMAGE, type NativeHost, type NativeChild } from './nativeManagedTransport';
import { assertNoSymlinkPath, readContainerId, verifyNativeStaging } from './nativeWorkerStaging';
import { PHASE4_OPENROAD } from './phase4Template';
import { canonical, exactKeys } from './phase4Target';
import type { WorkerPacket, WorkerReply } from './managedWorker';

// Trusted local dependencies, never deserialized or registered with Express.
// Importing this module does not enable the permanently disabled default host.
export interface LocalLaunchSystem {
  readonly endpoint:string;
  readonly platform:'win32'|'linux';
  privateDirectory(root:string,seal:boolean):Promise<void>;
  configure(root:string):void;
  spawn(argv:readonly string[]):NativeChild;
  docker(argv:readonly string[],timeout:number,maxBuffer:number):Promise<Buffer>;
}
export const CONTAINER_PROJECTION='{"Id":{{json .Id}},"Name":{{json .Name}},"Image":{{json .Image}},"Running":{{json .State.Running}},"ReadonlyRootfs":{{json .HostConfig.ReadonlyRootfs}},"NetworkMode":{{json .HostConfig.NetworkMode}},"Entrypoint":{{json .Config.Entrypoint}},"Cmd":{{json .Config.Cmd}},"Mounts":{{json .Mounts}}}';
const EXEC_OPTIONS={shell:false,windowsHide:true,timeout:10000,maxBuffer:4096};
type Package=ReturnType<NativeManagedTransport['reviewPackage']>;
export interface ContainmentResult { status:'NOT_SPAWNED'|'REMOVED'|'UNRESOLVED'; cid?:string; reason?:string; }

function bounded<T>(work:Promise<T>,ms=10000):Promise<T> {
  return new Promise((ok,no)=>{const timer=setTimeout(()=>no(new Error('Local helper deadline exceeded.')),ms);
    work.then(v=>{clearTimeout(timer);ok(v);},e=>{clearTimeout(timer);no(e);});});
}
function output(bytes:Buffer):string {
  if(!Buffer.isBuffer(bytes)||bytes.length>4096||!Buffer.from(bytes.toString('utf8')).equals(bytes))throw new Error('Invalid bounded helper output.');
  return bytes.toString('utf8');
}
function record(bytes:Buffer):any {
  const text=output(bytes).replace(/\n$/,''),v=JSON.parse(text);
  if(JSON.stringify(v)!==text)throw new Error('Ambiguous container JSON.');return v;
}

/** One ephemeral attempt. OS handoff is possible only through a trusted local
 * composition supplying its dependencies; no environment enable switch exists.
 * Literal mount equality is intentional. Unproved Docker Desktop translation
 * is refused rather than normalized or inferred from destination/hash text. */
export class GuardedNativeHost implements NativeHost {
  readonly #system:LocalLaunchSystem;readonly #package:()=>Package;
  #root?:string;#plan?:Package;#spawnAttempted=false;#spawnHandedOff=false;#cid?:string;
  #kill?:Promise<Buffer>;#containment?:Promise<ContainmentResult>;#directoryAttempted=false;
  #containmentDeadline=Infinity;
  #identityVerified=false;
  #cancelled=false;
  cancel():void {this.#cancelled=true;}
  constructor(system:LocalLaunchSystem,packageProvider:()=>Package) {
    if(system.endpoint!==(system.platform==='win32'?'npipe:////./pipe/docker_engine':'unix:///var/run/docker.sock')
      ||!['win32','linux'].includes(system.platform))throw new Error('Only the fixed local Docker endpoint is supported.');
    this.#system=system;this.#package=packageProvider;Object.freeze(this);
  }
  async attestPrivateDirectory(root:string):Promise<void> {
    if(this.#directoryAttempted)throw new Error('Private directory issuance is single-use.');this.#directoryAttempted=true;
    if(resolve(root)!==root||resolve(join(root,'..'))!==resolve(tmpdir())||!/^chipscope-native-[A-Za-z0-9]+$/.test(basename(root)))throw new Error('Unissued staging root.');
    assertNoSymlinkPath(root);if(!lstatSync(root).isDirectory()||readdirSync(root).length)throw new Error('Staging root must be fresh and empty.');
    await bounded(this.#system.privateDirectory(root,true));assertNoSymlinkPath(root);
    this.#system.configure(root);this.#root=root;
  }
  spawn(file:'docker',argv:readonly string[],options:typeof NATIVE_SPAWN_OPTIONS):NativeChild {
    // Consume even a rejected argv or a synchronous OS spawn failure.
    if(this.#spawnAttempted)throw new Error('Docker spawn allowance already consumed.');this.#spawnAttempted=true;
    if(this.#cancelled)throw new Error('Launch attempt cancelled.');
    const p=this.#package();this.#plan=p;
    if(!this.#root||p.staging.root!==this.#root||p.staging.directory!==join(this.#root,'inputs')
      ||p.staging.cidFile!==join(this.#root,'owned-container.cid')||file!=='docker'
      ||canonical(options)!==canonical(NATIVE_SPAWN_OPTIONS)||canonical(argv)!==canonical(p.argv)
      ||canonical(p.argv)!==canonical(['run','--rm','--name',p.staging.container,'--cidfile',p.staging.cidFile,
        '--pull=never','--network','none','--read-only','-i','--mount','type=bind,source='+p.staging.directory+',target=/work,readonly',
        '--entrypoint',PHASE4_OPENROAD,PINNED_NATIVE_IMAGE,'-no_init','-exit','/work/worker-bootstrap.tcl']))throw new Error('Unapproved launch envelope.');
    verifyNativeStaging(p.staging);
    // NativeManagedTransport awaits this host's privacy recheck before handoff.
    if(!this.#privacyVerified)throw new Error('Pre-spawn private directory proof absent.');
    this.#spawnHandedOff=true;return this.#system.spawn(argv);
  }
  #privacyVerified=false;
  async beforeSpawn():Promise<void> {
    if(!this.#root||this.#spawnAttempted)throw new Error('Invalid privacy verification lifecycle.');
    await bounded(this.#system.privateDirectory(this.#root,false));this.#privacyVerified=true;
  }
  private ownedCid():string {
    if(!this.#spawnHandedOff||!this.#plan)throw new Error('No OS spawn ownership.');
    const file=this.#plan.staging.cidFile;
    assertNoSymlinkPath(file);const stat=lstatSync(file);
    if(!stat.isFile()||stat.nlink!==1||stat.size<64||stat.size>65)throw new Error('Invalid private CID file.');
    const id=readContainerId(this.#plan.staging),bytes=readFileSync(file);
    if(!bytes.equals(Buffer.from(id))&&!bytes.equals(Buffer.from(id+'\n')))throw new Error('Nonliteral CID bytes.');
    if(this.#cid&&id!==this.#cid)throw new Error('Owned CID changed.');this.#cid=id;return id;
  }
  private async inspect(cid:string,runningRequired:boolean):Promise<Buffer> {
    if(cid!==this.ownedCid())throw new Error('Foreign container ID.');
    await bounded(this.#system.privateDirectory(this.#root!,false));
    const bytes=await this.docker(['container','inspect',cid,'--format',CONTAINER_PROJECTION]);
    const v=record(bytes),s=this.#plan!.staging;
    if(!exactKeys(v,['Id','Name','Image','Running','ReadonlyRootfs','NetworkMode','Entrypoint','Cmd','Mounts'])
      ||v.Id!==cid||v.Name!=='/'+s.container||v.Image!==PINNED_NATIVE_IMAGE||typeof v.Running!=='boolean'||runningRequired&&!v.Running
      ||v.ReadonlyRootfs!==true||v.NetworkMode!=='none'||canonical(v.Entrypoint)!==canonical([PHASE4_OPENROAD])
      ||canonical(v.Cmd)!==canonical(['-no_init','-exit','/work/worker-bootstrap.tcl'])||!Array.isArray(v.Mounts)||v.Mounts.length!==1
      ||v.Mounts[0].Type!=='bind'||v.Mounts[0].Destination!=='/work'||v.Mounts[0].RW!==false
      ||v.Mounts[0].Source!==s.directory)throw new Error('Owned container or exact mount-source proof failed.');
    // Read again after the independent inspect, before any destructive handoff.
    if(this.ownedCid()!==cid)throw new Error('CID changed during inspection.');this.#identityVerified=true;return bytes;
  }
  private docker(argv:readonly string[]):Promise<Buffer> {
    const remaining=Math.min(10000,this.#containmentDeadline-Date.now());
    if(remaining<=0)throw new Error('Containment deadline exceeded.');
    return bounded(this.#system.docker(argv,remaining,4096),remaining);
  }
  async execFile(file:'docker',argv:readonly string[],options:typeof EXEC_OPTIONS):Promise<Buffer> {
    if(file!=='docker'||canonical(options)!==canonical(EXEC_OPTIONS))throw new Error('Unapproved Docker helper.');
    const cid=this.ownedCid();
    if(canonical(argv)===canonical(['container','inspect',cid,'--format',CONTAINER_PROJECTION]))return this.inspect(cid,true);
    if(canonical(argv)===canonical(['container','kill',cid]))return this.killOwned(cid);
    throw new Error('Unapproved Docker helper argv.');
  }
  private killOwned(cid:string):Promise<Buffer> {
    if(!this.#kill)this.#kill=(async()=>{
      // Independently inspect immediately before kill, even if transport already
      // inspected. Failed kill is consumed; repeated teardown cannot retry it.
      const v=record(await this.inspect(cid,false));if(!v.Running)return Buffer.alloc(0);
      const bytes=await this.docker(['container','kill',cid]);
      if(output(bytes).replace(/\n$/,'')!==cid)throw new Error('Unconfirmed owned kill.');return bytes;
    })();return this.#kill;
  }
  contain():Promise<ContainmentResult> {
    if(!this.#containment){this.#containmentDeadline=Date.now()+30000;this.#containment=bounded((async()=>{
      if(!this.#spawnHandedOff)return {status:'NOT_SPAWNED' as const};
      let cid:string|undefined;
      try {
        await bounded(this.#system.privateDirectory(this.#root!,false));
        cid=this.ownedCid();
        // Listing is read-only and CID-bound. An empty successful response is
        // removal evidence, including after a clean --rm exit. Never guess names.
        const absent=async()=>{
          const text=output(await this.docker(['container','ls','--all','--no-trunc','--filter','id='+cid,'--format','{{.ID}}']));
          if(text==='')return true;if(text!==cid+'\n'&&text!==cid)throw new Error('Ambiguous owned-container listing.');return false;
        };
        if(await absent()) {
          if(!this.#identityVerified)throw new Error('CID absent before independent ownership attestation; cleanup unproved.');
          return {status:'REMOVED' as const,cid};
        }
        await this.killOwned(cid);
        if(!await absent())throw new Error('Owned container removal not confirmed.');
        return {status:'REMOVED' as const,cid};
      }catch(error){return {status:'UNRESOLVED' as const,cid,reason:error instanceof Error?error.message:'Containment failed.'};}
    })(),30000).catch(error=>({status:'UNRESOLVED' as const,reason:error.message}));}return this.#containment;
  }
}

/** Same transport object receives private launch/packet grants: no wrapper
 * changes their identity. An observation failure consumes the sole budget. */
export class OneShotNativeTransport extends NativeManagedTransport {
  #observationAttempted=false;
  override async request(packet:WorkerPacket):Promise<WorkerReply> {
    if(packet?.kind==='OBSERVE') {
      if(this.#observationAttempted){await this.terminate();throw new Error('One-observation allowance consumed.');}
      this.#observationAttempted=true;
    }
    return super.request(packet);
  }
}
