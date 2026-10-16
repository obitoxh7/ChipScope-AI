import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { chmodSync, writeFileSync, rmSync } from 'node:fs';
import { relative, isAbsolute, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { liveFixture } from './phase6cSynthetic';
import { ManagedEdaWorker, type WorkerIdentity } from '../../server/managedWorker';
import { NativeManagedTransport, PINNED_NATIVE_IMAGE, PINNED_NATIVE_EXECUTABLE_SHA256, type NativeChild, type NativeHost } from '../../server/nativeManagedTransport';
import { controlFrame, EMPTY_DIGEST, NATIVE_BANNER, wireHeader, ZERO_BINDING, type WireBinding } from '../../server/nativeWorkerProtocol';
import { sha256 } from '../../server/phase4Target';
import { LiveCaptureSessions, type LiveCaptureAction } from '../../server/liveCapture';
import { Phase4Authorization } from '../../server/phase4Authorization';
import { LocalPhase4EvidenceResolver } from '../../server/phase4Evidence';
import { LiveCaptureAdapter } from '../../server/liveCaptureAdapter';
import { LiveCaptureStore } from '../../server/liveCaptureStore';
import { EdaBroker } from '../../server/edaBroker';
import { ValidatedActionService } from '../../server/validatedActions';

export class FakeNativeChild extends EventEmitter implements NativeChild {
  readonly pid=5511;readonly stdout=new PassThrough();readonly stderr=new PassThrough();
  readonly stdin:Writable;exitCode:number|null=null;kills=0;
  constructor(receive:(bytes:Buffer)=>void){super();this.stdin=new Writable({write:(bytes,_encoding,done)=>{receive(Buffer.from(bytes));done();}});}
  kill(_signal:'SIGKILL'):boolean {this.kills++;if(this.exitCode===null){this.exitCode=137;this.emit('exit',137);}return true;}
  exit(code=0):void {this.exitCode=code;this.stdout.end();this.stderr.end();this.emit('exit',code);}
}
export function bindingFromRequest(bytes:Buffer):WireBinding {
  const f=bytes.toString('ascii').replace(/\n$/,'').split('|');
  assert.equal(f.length,21);assert.equal(f[1],'REQUEST');assert.equal(f[2],'stdin');
  const identity:WorkerIdentity={workerId:f[4],generation:Number(f[5]),processStart:f[6],transportId:f[7],imageId:f[11],executableSha256:f[12],pid:Number(f[13])};
  return {identity,container:f[8],stagingId:f[9],bootstrapSha256:f[10],requestId:f[3],kind:f[14] as WireBinding['kind'],sequence:Number(f[15]),epochStart:Number(f[16]),epochEnd:Number(f[17]),commandSha256:f[18],bindingDigest:f[20]};
}
export function phase6d1Fixture(composeTransport?:(host:NativeHost,packageProvider:()=>ReturnType<NativeManagedTransport['reviewPackage']>)=>NativeManagedTransport) {
  const base=liveFixture('REOPENED_DIAGNOSTIC');
  const inputs={liberty:Buffer.from('synthetic-liberty'),snapshot:Buffer.from('synthetic-odb'),sdc:Buffer.from('synthetic-sdc')};
  const state=base.base.source.state;state.inputs.exportedSnapshotSha256=sha256(inputs.snapshot);state.inputs.libertySha256=sha256(inputs.liberty);state.inputs.sdcSha256=sha256(inputs.sdc);
  state.tool.imageId=PINNED_NATIVE_IMAGE;state.tool.executableSha256=PINNED_NATIVE_EXECUTABLE_SHA256;
  let child:FakeNativeChild;let spawns=0;const execs:string[][]=[],requests:WireBinding[]=[];const cid='b'.repeat(64);
  let mutate:(channel:'stdout'|'stderr',bytes:Buffer,b:WireBinding)=>Buffer=(c,bytes)=>bytes;
  let helloMutate:(channel:'stdout'|'stderr',bytes:Buffer)=>Buffer=(_c,bytes)=>bytes;
  let pause=false,closePause=false,after=()=>{},beforeSpawn=()=>{},inspectMutate:(v:object)=>object=v=>v;
  let stagingWait:Promise<void>|undefined;
  const write=(channel:'stdout'|'stderr',bytes:Buffer,b:WireBinding)=>{
    const data=mutate(channel,bytes,b);
    // Deliberately split every control/body at varying byte offsets, including UTF-8.
    for(let offset=0;offset<data.length;){const size=1+(offset%71);child[channel].write(data.subarray(offset,offset+size));offset+=size;}
  };
  let transport:NativeManagedTransport;
  const host:NativeHost={attestPrivateDirectory:async()=>{await stagingWait;},
    spawn:(_file,argv,options)=>{
      assert.equal(options.shell,false);assert.equal(argv[0],'run');spawns++;
      const p=transport.reviewPackage();writeFileSync(p.staging.cidFile,cid+'\n',{flag:'wx',mode:0o600});beforeSpawn();
      child=new FakeNativeChild(bytes=>{const b=bindingFromRequest(bytes);requests.push(b);
        void Promise.resolve().then(async()=>{
          if(pause||b.kind==='CLOSE'&&closePause)return;
          let stdout=Buffer.alloc(0),stderr=Buffer.alloc(0);
          if(b.kind==='PREPARE')stdout=Buffer.from(p.preparation.match(/puts \{(CHIPSCOPE_PREPARED:[^}]+)\}/)![1]+'\n');
          else if(b.kind==='OBSERVE') {const command=p.observationTemplate.replaceAll(ZERO_BINDING,b.bindingDigest);
            assert.equal(sha256(command),b.commandSha256);const n=await base.registration.worker.observe(command,{timeoutMs:120000,maximumOutput:65536});stdout=Buffer.from(n.stdoutBytes);stderr=Buffer.from(n.stderrBytes);}
          for(const channel of ['stdout','stderr'] as const)write(channel,Buffer.concat([controlFrame(wireHeader(b,'BEGIN',channel,'-')),channel==='stdout'?stdout:stderr,controlFrame(wireHeader(b,'END',channel,'0'))]),b);
          after();if(b.kind==='CLOSE'&&child.exitCode===null)child.exit();
        }).catch(error=>child.emit('error',error));
      });
      queueMicrotask(()=>{
        const identity={...p.identity,pid:1234},b:WireBinding={identity,container:p.staging.container,stagingId:p.staging.stagingId,bootstrapSha256:p.staging.bootstrapSha256,
          requestId:identity.processStart,kind:'START',sequence:0,epochStart:0,epochEnd:0,commandSha256:EMPTY_DIGEST,bindingDigest:ZERO_BINDING};
        for(const channel of ['stdout','stderr'] as const)child[channel].write(helloMutate(channel,Buffer.concat([channel==='stdout'?NATIVE_BANNER:Buffer.alloc(0),controlFrame(wireHeader(b,'HELLO',channel,'0'))])));
      });return child;
    },
    execFile:async(_file,argv,options)=>{assert.equal(options.shell,false);execs.push([...argv]);
      if(argv[1]==='inspect'){const p=transport.reviewPackage();return Buffer.from(JSON.stringify(inspectMutate({Id:cid,Name:'/'+p.staging.container,Image:PINNED_NATIVE_IMAGE,Running:true,
        ReadonlyRootfs:true,NetworkMode:'none',Entrypoint:[p.argv[p.argv.indexOf('--entrypoint')+1]],Cmd:['-no_init','-exit','/work/worker-bootstrap.tcl'],
        Mounts:[{Type:'bind',Source:p.staging.directory,Destination:'/work',RW:false}]})));}
      assert.deepEqual(argv,['container','kill',cid]);return Buffer.from(cid);
    }};
  transport=composeTransport?composeTransport(host,()=>transport.reviewPackage()):new NativeManagedTransport(host);
  const config={reference:'synthetic-native-6d1',evidence:base.base.resolve(),inputs,transportFactory:()=>transport};
  const worker=new ManagedEdaWorker(config);
  const compose=()=>{
    const sessions=new LiveCaptureSessions([worker.registration()]),authority=new Phase4Authorization(new LocalPhase4EvidenceResolver(),undefined,sessions);
    const store=new LiveCaptureStore(base.temp),adapter=new LiveCaptureAdapter(authority,store),broker=new EdaBroker(new Map([['openroad',adapter]]),undefined,authority);
    const service=new ValidatedActionService(broker,authority),owner=base.owner;
    const prepare=()=>{const p=service.prepareCapture(owner,{sessionRef:config.reference});assert.equal(p.status,'VALIDATED_TEMPLATE');return (p as {action:LiveCaptureAction}).action;};
    const authorize=(a=prepare())=>authority.authorizeCapture(owner,a.id,{approved:true,context:a.context,targetDigest:a.bindingDigest}).request;
    const collect=()=>broker.execute(authorize());return {sessions,authority,store,adapter,broker,service,owner,prepare,authorize,collect};
  };
  const cleanup=async(keepStage=false)=>{await worker.close().catch(()=>{});base.cleanup();if(keepStage)return;let root:string;try{root=transport.reviewPackage().staging.root;}catch{return;}
    const rel=relative(resolve(tmpdir()),resolve(root));assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));chmodSync(root+'/inputs',0o700);rmSync(root,{recursive:true,force:true});};
  return {base,worker,transport,config,compose,cleanup,requests,execs,spawns:()=>spawns,child:()=>child,
    mutate:(fn:typeof mutate)=>{mutate=fn;},helloMutate:(fn:typeof helloMutate)=>{helloMutate=fn;},after:(fn:typeof after)=>{after=fn;},
    beforeSpawn:(fn:typeof beforeSpawn)=>{beforeSpawn=fn;},inspectMutate:(fn:typeof inspectMutate)=>{inspectMutate=fn;},pause:()=>{pause=true;},closePause:()=>{closePause=true;},
    stagingWait:(wait:Promise<void>)=>{stagingWait=wait;}};
}
