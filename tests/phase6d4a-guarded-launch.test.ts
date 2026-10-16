import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { GuardedNativeHost, OneShotNativeTransport, CONTAINER_PROJECTION, type LocalLaunchSystem } from '../server/guardedNativeLaunch';
import { NATIVE_SPAWN_OPTIONS } from '../server/nativeManagedTransport';
import { phase6d1Fixture } from './helpers/phase6d1Native';
import { localLaunchSystem, localDockerEnvironment } from '../server/localLaunchSystem';
import type { WorkerPacket } from '../server/managedWorker';

const options={shell:false as const,windowsHide:true as const,timeout:10000,maxBuffer:4096};
const cid='b'.repeat(64);
function fixture() {
  let guard:GuardedNativeHost,sys:LocalLaunchSystem;
  let removed=false,cleanupFailure=false,spawnFailure=false,aclFailure=false,aclPause=false,helperPause=false,killFailure=false,listingOverride:Buffer|undefined;
  const helpers:string[][]=[],privacy:boolean[]=[];
  const f=phase6d1Fixture((host,p)=>{
    sys={platform:'win32',endpoint:'npipe:////./pipe/docker_engine',configure:()=>{},
      privateDirectory:async(_root,seal)=>{privacy.push(seal);if(aclFailure)throw new Error('Synthetic ACL rejection');if(aclPause)await new Promise(()=>{});},
      spawn:argv=>{if(spawnFailure)throw new Error('Synthetic spawn rejection');return host.spawn('docker',argv,NATIVE_SPAWN_OPTIONS);},
      docker:async(argv,timeout,maxBuffer)=>{
        helpers.push([...argv]);if(helperPause)await new Promise(()=>{});
        if(argv[1]==='ls')return listingOverride??Buffer.from(removed||f.child()?.exitCode===0?'':cid+'\n');
        if(argv[1]==='kill'){if(killFailure)throw new Error('Synthetic kill failure');if(!cleanupFailure)removed=true;}
        return host.execFile('docker',argv,{...options,timeout,maxBuffer});
      }};
    guard=new GuardedNativeHost(sys,p);return new OneShotNativeTransport(guard);
  });
  return {...f,guard:()=>guard,system:()=>sys,helpers,privacy,
    cleanupFailure:()=>{cleanupFailure=true;},spawnFailure:()=>{spawnFailure=true;},aclFailure:()=>{aclFailure=true;},aclPause:()=>{aclPause=true;},helperPause:()=>{helperPause=true;},killFailure:()=>{killFailure=true;},listing:(bytes:Buffer)=>{listingOverride=bytes;}};
}

test('one-shot genuine composition is validated solely through synthetic preparation, separate approval, publication and close',async()=>{
  const f=fixture();try {
    await f.worker.start();assert.deepEqual(f.privacy,[true,false,false]);
    const s=f.compose(),pending=s.prepare();assert.equal(pending.approvalStatus,'PENDING');
    assert.deepEqual(f.requests.map(p=>p.kind),['PREPARE']);
    const r=await s.broker.execute(s.authorize(pending));assert.equal(r.state,'completed',r.reason);
    const bundle=s.store.resolve(s.owner,{captureRef:r.artifacts[0]});
    assert.equal(bundle.state.analysis.parasiticArtifactSha256,null);assert.equal(f.worker.status().originalStateEquivalent,false);
    await f.worker.close();assert.equal((await f.guard().contain()).status,'REMOVED');assert.equal(f.spawns(),1);
    assert.equal(f.requests.filter(x=>x.kind==='OBSERVE').length,1);
    assert.equal(f.helpers.some(x=>x[1]==='kill'),false);
  }finally{await f.cleanup();}
});
test('a second separately approved observation is refused before stdin; private permit identity remains intact',async()=>{
  const f=fixture();try {await f.worker.start();const s=f.compose();assert.equal((await s.collect()).state,'completed');
    const second=await s.collect();assert.notEqual(second.state,'completed');assert.deepEqual(second.artifacts,[]);
    assert.equal(f.requests.filter(x=>x.kind==='OBSERVE').length,1);assert.equal(f.spawns(),1);
    await f.guard().contain();assert.equal(f.helpers.filter(x=>x[1]==='kill').length,1);
  }finally{await f.cleanup();}
});
test('approval bypass, copied grants and direct/raw calls never produce an observation',async()=>{
  const f=fixture();try{await f.worker.start();const s=f.compose(),a=s.prepare();
    assert.throws(()=>s.authority.authorizeCapture(s.owner,a.id,{approved:false,context:a.context,targetDigest:a.bindingDigest}));
    assert.throws(()=>s.authority.authorizeCapture('other-owner',a.id,{approved:true,context:a.context,targetDigest:a.bindingDigest}));
    await assert.rejects(f.worker.observe('report_checks',{timeoutMs:120000,maximumOutput:65536}),/permit/);
    const r=s.authorize(a),copy=JSON.parse(JSON.stringify(r));assert.notEqual((await s.broker.execute(copy)).state,'completed');
    assert.equal(f.requests.filter(x=>x.kind==='OBSERVE').length,0);
    assert.equal((await s.broker.execute(r)).state,'completed');assert.notEqual((await s.broker.execute(r)).state,'completed');
  }finally{await f.cleanup();}
});
test('a failed observation consumes the native observation allowance and invalidates publication',async()=>{
  const f=fixture();try{await f.worker.start();const s=f.compose();f.mutate((c,b,p)=>p.kind==='OBSERVE'?Buffer.from('malformed'):b);
    const result=await s.collect();assert.notEqual(result.state,'completed');assert.deepEqual(result.artifacts,[]);
    await assert.rejects(f.transport.request({kind:'OBSERVE'} as WorkerPacket),/allowance/);
    assert.equal(f.requests.filter(x=>x.kind==='OBSERVE').length,1);
  }finally{await f.cleanup();}
});
test('one spawn allowance is consumed even on synchronous OS rejection',async()=>{
  const f=fixture();try{f.spawnFailure();await assert.rejects(f.worker.start(),/spawn rejection/);
    const p=f.transport.reviewPackage();assert.throws(()=>f.guard().spawn('docker',p.argv,p.options),/consumed/);
    await assert.rejects(f.worker.start());assert.equal(f.spawns(),0);
    // OS handoff was attempted; no CID is a containment uncertainty.
    assert.equal((await f.guard().contain()).status,'UNRESOLVED');
  }finally{await f.cleanup();}
});
test('successful spawn replay and helper command tampering are rejected',async()=>{
  const f=fixture();try{await f.worker.start();const p=f.transport.reviewPackage();
    assert.throws(()=>f.guard().spawn('docker',p.argv,p.options),/consumed/);
    await assert.rejects(f.guard().execFile('docker',['exec',cid,'sh'],options),/Unapproved/);
    await assert.rejects(f.guard().execFile('docker',['container','kill','a'.repeat(64)],options),/Unapproved/);
    await assert.rejects(f.guard().execFile('docker',['container','inspect',cid,'--format',CONTAINER_PROJECTION],{...options,timeout:1}),/Unapproved/);
    assert.equal(f.spawns(),1);
  }finally{await f.cleanup();}
});
test('a rejected first argv consumes the spawn allowance without OS handoff',async()=>{
  const f=fixture();try{
    const original=f.system().privateDirectory;let attacked=false;
    f.system().privateDirectory=async(root,seal)=>{await original(root,seal);if(!seal&&!attacked){attacked=true;const p=f.transport.reviewPackage();
      assert.throws(()=>f.guard().spawn('docker',[...p.argv,'--privileged'],p.options),/envelope/);}};
    await assert.rejects(f.worker.start(),/consumed/);assert.equal(f.spawns(),0);assert.equal((await f.guard().contain()).status,'NOT_SPAWNED');
  }finally{await f.cleanup();}
});
test('a lost pre-spawn ACL proof refuses OS handoff after synthetic staging',async()=>{
  const f=fixture();try{const original=f.system().privateDirectory;
    f.system().privateDirectory=async(root,seal)=>{if(!seal)throw Error('ACL changed');await original(root,seal);};
    await assert.rejects(f.worker.start(),/ACL changed/);assert.equal(f.spawns(),0);assert.equal((await f.guard().contain()).status,'NOT_SPAWNED');
  }finally{await f.cleanup();}
});
test('operator cancellation during staging permanently prevents OS spawn',async()=>{
  const f=fixture();try{const original=f.system().privateDirectory;
    f.system().privateDirectory=async(root,seal)=>{await original(root,seal);if(!seal)f.guard().cancel();};
    await assert.rejects(f.worker.start(),/cancelled/);assert.equal(f.spawns(),0);assert.equal((await f.guard().contain()).status,'NOT_SPAWNED');
    const p=f.transport.reviewPackage();assert.throws(()=>f.guard().spawn('docker',p.argv,p.options),/consumed/);
  }finally{await f.cleanup();}
});
test('operator cancellation after owned startup invalidates and contains without observation',async()=>{
  const f=fixture();try{await f.worker.start();f.guard().cancel();f.worker.invalidateState('Synthetic operator interruption');
    assert.throws(()=>f.worker.registration());assert.equal((await f.guard().contain()).status,'REMOVED');
    assert.equal(f.requests.filter(p=>p.kind==='OBSERVE').length,0);assert.equal(f.helpers.filter(x=>x[1]==='kill').length,1);
  }finally{await f.cleanup();}
});
for(const [name,attack] of [
  ['different directory',(v:any)=>{v.Mounts[0].Source+='/other';}],
  ['case alias',(v:any)=>{v.Mounts[0].Source=v.Mounts[0].Source.toUpperCase();}],
  ['Docker Desktop translation',(v:any)=>{v.Mounts[0].Source='/run/desktop/mnt/host/c/private/inputs';}],
  ['extra bind',(v:any)=>{v.Mounts.push({...v.Mounts[0]});}],
  ['writable bind',(v:any)=>{v.Mounts[0].RW=true;}],
  ['wrong destination',(v:any)=>{v.Mounts[0].Destination='/elsewhere';}],
  ['spoofed CID',(v:any)=>{v.Id='a'.repeat(64);}],
  ['spoofed name',(v:any)=>{v.Name='/chipscope-managed-other';}],
  ['wrong image',(v:any)=>{v.Image='sha256:'+'a'.repeat(64);}],
  ['wrong command',(v:any)=>{v.Cmd=['-exit','/other.tcl'];}],
  ['network enabled',(v:any)=>{v.NetworkMode='bridge';}],
  ['writable root',(v:any)=>{v.ReadonlyRootfs=false;}],
] as const)test('mount/ownership rejection: '+name+' refuses preparation and unsafe kill',async()=>{
  const f=fixture();try{f.inspectMutate(v=>{attack(v);return v;});await assert.rejects(f.worker.start(),/proof failed/);
    assert.equal(f.requests.length,0);assert.equal((await f.guard().contain()).status,'UNRESOLVED');
    assert.equal(f.helpers.filter(x=>x[1]==='kill').length,0);
  }finally{await f.cleanup();}
});
test('pre-HELLO failure uses only the private CID and independently verified container to contain',async()=>{
  const f=fixture();try{f.helloMutate((c,x)=>Buffer.from('invalid HELLO'));await assert.rejects(f.worker.start());
    assert.equal(f.requests.length,0);const a=await f.guard().contain(),b=await f.guard().contain();assert.deepEqual(a,b);
    assert.equal(a.status,'REMOVED');assert.equal(a.cid,cid);assert.equal(f.helpers.filter(x=>x[1]==='kill').length,1);
    assert.ok(f.helpers.findIndex(x=>x[1]==='inspect')<f.helpers.findIndex(x=>x[1]==='kill'));
  }finally{await f.cleanup();}
});
for(const kind of ['missing','malformed','high-bit','hardlink','changed'] as const)test('private CID '+kind+' fails closed without a guessed kill',async()=>{
  const f=fixture();try {
    f.beforeSpawn(()=>{const file=f.transport.reviewPackage().staging.cidFile;
      if(kind==='missing')unlinkSync(file);
      else if(kind==='hardlink')linkSync(file,file+'.linked');
      else if(kind==='high-bit'){const bytes=Buffer.from(cid+'\n');bytes[0]|=128;writeFileSync(file,bytes);}
      else if(kind==='malformed')writeFileSync(file,'bad CID');
    });
    if(kind==='changed'){await f.worker.start();writeFileSync(f.transport.reviewPackage().staging.cidFile,'a'.repeat(64)+'\n');}
    else await assert.rejects(f.worker.start());
    assert.equal((await f.guard().contain()).status,'UNRESOLVED');assert.equal(f.helpers.filter(x=>x[1]==='kill').length,0);
  }finally{await f.cleanup();}
});
for(const kind of ['kill failure','removal unconfirmed'])test('cleanup uncertainty: '+kind+' is retained and never retried',async()=>{
  const f=fixture();try{f.helloMutate(()=>Buffer.from('bad'));await assert.rejects(f.worker.start());
    if(kind==='kill failure')f.killFailure();else f.cleanupFailure();
    const first=await f.guard().contain();assert.equal(first.status,'UNRESOLVED');assert.deepEqual(await f.guard().contain(),first);
    assert.equal(f.helpers.filter(x=>x[1]==='kill').length,1);
  }finally{await f.cleanup();}
});
test('ACL attestation failure prevents copying synthetic input or OS spawn',async()=>{
  const f=fixture();try{f.aclFailure();await assert.rejects(f.worker.start(),/ACL/);assert.equal(f.spawns(),0);
    assert.throws(()=>f.transport.reviewPackage());assert.equal((await f.guard().contain()).status,'NOT_SPAWNED');
  }finally{await f.cleanup();}
});
test('bounded early containment timeout cannot authorize a late kill',async t=>{
  const f=fixture();try{f.helloMutate(()=>Buffer.from('bad'));await assert.rejects(f.worker.start());f.helperPause();
    t.mock.timers.enable({apis:['setTimeout','Date']});const p=f.guard().contain();await new Promise<void>(r=>setImmediate(r));
    t.mock.timers.tick(30001);const result=await p;assert.equal(result.status,'UNRESOLVED');assert.equal(f.helpers.filter(x=>x[1]==='kill').length,0);
  }finally{t.mock.timers.reset();await f.cleanup();}
});
test('bounded Windows ACL helper timeout prevents native handoff',async t=>{
  const f=fixture();try{t.mock.timers.enable({apis:['setTimeout']});f.aclPause();const p=f.worker.start();
    await new Promise<void>(r=>setImmediate(r));t.mock.timers.tick(10001);await assert.rejects(p,/deadline/);assert.equal(f.spawns(),0);
  }finally{t.mock.timers.reset();await f.cleanup();}
});
test('remote Docker endpoints are rejected in trusted composition, not normalized',()=>{
  for(const endpoint of ['tcp://localhost:2375','ssh://localhost','npipe:////./pipe/other','unix:///other.sock'])
    assert.throws(()=>new GuardedNativeHost({endpoint,platform:'win32'} as LocalLaunchSystem,()=>{throw Error('unused');}),/local Docker/);
  // Construction is inert; it does not inspect an image or endpoint.
  assert.match(localLaunchSystem().endpoint,/^(npipe|unix):/);
});
test('local Docker environment discards inherited context, proxy, TLS and SSH authority',()=>{
  for(const os of ['win32','linux'] as const){const env=localDockerEnvironment(os,'private-root',{
    PATH:'local-path',DOCKER_HOST:'tcp://evil:2375',DOCKER_CONTEXT:'evil',DOCKER_CONFIG:'evil',DOCKER_TLS_VERIFY:'1',DOCKER_CERT_PATH:'evil',
    HTTP_PROXY:'http://evil',HTTPS_PROXY:'http://evil',SSH_AUTH_SOCK:'evil',NODE_OPTIONS:'evil',NPM_CONFIG_REGISTRY:'evil'});
    assert.deepEqual(Object.keys(env).sort(),['DOCKER_CONFIG','DOCKER_HOST','PATH']);assert.equal(env.PATH,'local-path');
    assert.equal(env.DOCKER_HOST,os==='win32'?'npipe:////./pipe/docker_engine':'unix:///var/run/docker.sock');assert.notEqual(env.DOCKER_CONFIG,'evil');assert.ok(Object.isFrozen(env));}
});
test('pre-HELLO absence cannot substitute for independently verified ownership',async()=>{
  const f=fixture();try{f.helloMutate(()=>Buffer.from('bad'));await assert.rejects(f.worker.start());f.listing(Buffer.alloc(0));
    const r=await f.guard().contain();assert.equal(r.status,'UNRESOLVED');assert.match(r.reason!,/ownership/);
    assert.equal(f.helpers.filter(x=>x[1]==='kill').length,0);
  }finally{await f.cleanup();}
});
test('ambiguous container listing refuses containment',async()=>{
  const f=fixture();try{f.helloMutate(()=>Buffer.from('bad'));await assert.rejects(f.worker.start());f.listing(Buffer.from(cid+'\n'+'a'.repeat(64)+'\n'));
    assert.equal((await f.guard().contain()).status,'UNRESOLVED');assert.equal(f.helpers.filter(x=>x[1]==='kill').length,0);
  }finally{await f.cleanup();}
});
test('production default host stays unconditionally disabled and local entrypoint has no server route',()=>{
  const host=readFileSync('server/nativeWorkerHost.ts','utf8'),server=readFileSync('server.ts','utf8');
  assert.match(host,/const assertLaunchApproved=.*throw new Error\('Real native execution is disabled/);
  assert.doesNotMatch(server,/guardedNativeLaunch|localLaunchSystem|phase6d4a-local-launch/);
});
