import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, writeFileSync, renameSync, symlinkSync, unlinkSync, linkSync } from 'node:fs';
import { join } from 'node:path';
import { phase6d1Fixture } from './helpers/phase6d1Native';
import { ManagedEdaWorker, type WorkerPacket } from '../server/managedWorker';
import { NativeManagedTransport, nativeDockerArgv, PINNED_NATIVE_IMAGE, NATIVE_SPAWN_OPTIONS } from '../server/nativeManagedTransport';
import { controlFrame, NativeStreamParser, wireHeader, type WireBinding } from '../server/nativeWorkerProtocol';
import { verifyNativeStaging, stageNativeWorker } from '../server/nativeWorkerStaging';
import { sha256 } from '../server/phase4Target';
import { Phase5HypothesisEvidence } from '../server/phase5Evidence';

test('Phase 6D.1 concrete fake native streams prepare, publish twice and close one owned process',async()=>{
  const f=phase6d1Fixture();try {
    await f.worker.start();const s=f.compose();assert.equal(f.worker.status().phase,'READY');
    for(let n=0;n<2;n++){const r=await s.collect();assert.equal(r.state,'completed',r.reason);assert.equal(f.worker.status().phase,'READY');
      const b=s.store.resolve(s.owner,{captureRef:r.artifacts[0]});assert.equal(b.state.origin,'MANAGED_LIVE_CAPTURE');assert.equal(b.state.analysis.parasiticArtifactSha256,null);
      const preview=new Phase5HypothesisEvidence(undefined,s.store).previewCollected(s.owner,{captureRef:r.artifacts[0]});assert.ok(preview.assessment!.findings.every(x=>x.confidence==='NONE'));}
    assert.equal(f.spawns(),1);assert.deepEqual(f.requests.map(p=>p.kind),['PREPARE','OBSERVE','OBSERVE']);
    const p=f.transport.reviewPackage();assert.equal(p.options.shell,false);assert.equal(p.argv.includes('--pull=never'),true);
    assert.ok(!/repair_design|repair_timing|estimate_parasitics|global_route|detailed_route|pin_access|write_db|write_def/.test(p.staging.bootstrap));
    assert.equal(p.staging.bootstrapSha256,sha256(readFileSync(join(p.staging.directory,'worker-bootstrap.tcl'))));
    await f.worker.close();assert.equal(f.worker.status().phase,'CLOSED');assert.equal(f.child().exitCode,0);assert.equal(f.spawns(),1);
  } finally {await f.cleanup();}
});

// Every listed substitution is applied on the actual streaming boundary,
// after approval, rather than by returning a fabricated WorkerReply.
const frameAttacks:[string,(bytes:Buffer,b:WireBinding,channel:'stdout'|'stderr')=>Buffer][]=[
  ['worker-ID substitution',(x,b,c)=>Buffer.from(x.toString().replace(b.identity.workerId,'worker-00000000-0000-0000-0000-000000000000'))],
  ['generation substitution',(x,b,c)=>Buffer.from(x.toString().replace(wireHeader(b,'BEGIN',c,'-'),wireHeader({...b,identity:{...b.identity,generation:2}},'BEGIN',c,'-')))],
  ['process-start nonce substitution / PID reuse',(x,b,c)=>Buffer.from(x.toString().replace(b.identity.processStart,'00000000-0000-0000-0000-000000000000'))],
  ['transport substitution',(x,b,c)=>Buffer.from(x.toString().replace(b.identity.transportId,'transport-00000000-0000-0000-0000-000000000000'))],
  ['request UUID mismatch',(x,b,c)=>Buffer.from(x.toString().replace(b.requestId,'00000000-0000-0000-0000-000000000000'))],
  ['sequence mismatch',(x,b,c)=>Buffer.from(x.toString().replace(wireHeader(b,'BEGIN',c,'-'),wireHeader({...b,sequence:99},'BEGIN',c,'-')))],
  ['epoch mismatch',(x,b,c)=>Buffer.from(x.toString().replace(wireHeader(b,'BEGIN',c,'-'),wireHeader({...b,epochStart:99},'BEGIN',c,'-')))],
  ['ending epoch mismatch',(x,b,c)=>Buffer.from(x.toString().replace(wireHeader(b,'END',c,'0'),wireHeader({...b,epochEnd:99},'END',c,'0')))],
  ['command-digest mismatch',(x,b,c)=>Buffer.from(x.toString().replace(b.commandSha256,'a'.repeat(64)))],
  ['staging identity substitution',(x,b,c)=>Buffer.from(x.toString().replace(b.stagingId,'00000000-0000-0000-0000-000000000000'))],
  ['container identity substitution',(x,b,c)=>Buffer.from(x.toString().replace(b.container,'chipscope-managed-forged'))],
  ['bootstrap digest substitution',(x,b,c)=>Buffer.from(x.toString().replace(b.bootstrapSha256,'a'.repeat(64)))],
  ['image identity substitution',(x,b,c)=>Buffer.from(x.toString().replace(b.identity.imageId,'sha256:'+'a'.repeat(64)))],
  ['executable identity substitution',(x,b,c)=>Buffer.from(x.toString().replace(b.identity.executableSha256,'a'.repeat(64)))],
  ['capability substitution',(x,b,c)=>Buffer.from(x.toString().replace('|OBSERVE|','|REPAIR|'))],
  ['unsolicited output',(x)=>Buffer.concat([Buffer.from('unsolicited\n'),x])],
  ['stdout/stderr mixing',(x,b,c)=>Buffer.from(x.toString().replace(wireHeader(b,'BEGIN',c,'-'),wireHeader(b,'BEGIN',c==='stdout'?'stderr':'stdout','-')))],
  ['duplicate BEGIN',(x,b,c)=>Buffer.concat([controlFrame(wireHeader(b,'BEGIN',c,'-')),x])],
  ['duplicate END',(x,b,c)=>Buffer.concat([x,controlFrame(wireHeader(b,'END',c,'0'))])],
  ['body after END',(x)=>Buffer.concat([x,Buffer.from('late bytes')])],
  ['malformed status',(x,b,c)=>Buffer.from(x.toString().replace(wireHeader(b,'END',c,'0'),wireHeader(b,'END',c,'NaN')))],
  ['contradictory status',(x,b,c)=>c==='stderr'?Buffer.from(x.toString().replace(wireHeader(b,'END',c,'0'),wireHeader(b,'END',c,'1'))):x],
  ['invalid UTF-8 body',(x,b,c)=>Buffer.concat([controlFrame(wireHeader(b,'BEGIN',c,'-')),Buffer.from([0xff]),controlFrame(wireHeader(b,'END',c,'0'))])],
  ['non-ASCII header',(x)=>Buffer.concat([Buffer.from([0,255]),x])],
  ['reserved NUL in body',(x,b,c)=>Buffer.concat([controlFrame(wireHeader(b,'BEGIN',c,'-')),Buffer.from([0]),Buffer.from('bad'),controlFrame(wireHeader(b,'END',c,'0'))])],
  ['header overflow',(x)=>Buffer.concat([Buffer.from([0]),Buffer.alloc(2049,65),x])],
  ['stdout overflow',(x,b,c)=>c==='stdout'?Buffer.concat([controlFrame(wireHeader(b,'BEGIN',c,'-')),Buffer.alloc(65537,65)]):x],
  ['stderr overflow',(x,b,c)=>c==='stderr'?Buffer.concat([controlFrame(wireHeader(b,'BEGIN',c,'-')),Buffer.alloc(65537,65)]):x],
];
for(const [name,attack] of frameAttacks)test('Phase 6D.1 '+name+' invalidates before publication',async()=>{
  const f=phase6d1Fixture();try {await f.worker.start();const s=f.compose();f.mutate((c,x,b)=>b.kind==='OBSERVE'?attack(x,b,c):x);
    const result=await s.collect();assert.notEqual(result.state,'completed');assert.deepEqual(result.artifacts,[]);assert.equal(f.transport.health().alive,false);
    assert.throws(()=>f.worker.witness());await assert.rejects(f.worker.start());assert.equal(f.spawns(),1);
  }finally {await f.cleanup();}
});
for(const name of ['startup-banner confusion','startup identity mismatch','startup schema mismatch','startup duplicate HELLO'])test('Phase 6D.1 '+name+' refuses preparation',async()=>{
  const f=phase6d1Fixture();try {f.helloMutate((c,x)=>name==='startup-banner confusion'?Buffer.concat([Buffer.from('OpenROAD ready\n'),x]):name==='startup identity mismatch'?Buffer.from(x.toString().replace('worker-','forged-')):name==='startup schema mismatch'?Buffer.from(x.toString().replace('CSW1','CSW2')):Buffer.concat([x,x.subarray(x.indexOf(0))]));
    await assert.rejects(f.worker.start());assert.equal(f.requests.length,0);assert.equal(f.worker.status().phase,'FAILED');
  }finally{await f.cleanup();}
});

test('Phase 6D.1 default executor cannot launch any real process',async()=>{
  const f=phase6d1Fixture();let driver:NativeManagedTransport|undefined;try {
    driver=new NativeManagedTransport();const worker=new ManagedEdaWorker({...f.config,transportFactory:()=>driver!});
    await assert.rejects(worker.start(),/execution is disabled/);assert.equal(worker.status().phase,'FAILED');assert.equal(f.spawns(),0);
    assert.throws(()=>driver!.reviewPackage());
  }finally{await f.cleanup();}
});
for(const text of ['x; repair_design','--entrypoint=/bin/sh','x,source=/private,target=/work','../state.odb'])test('Phase 6D.1 injection '+text+' cannot create a native launch',async()=>{
  const driver=new NativeManagedTransport();await assert.rejects(driver.start({schemaVersion:1,identity:{workerId:text} as never,ownership:{},inputs:{[text]:Buffer.from('bad')},executable:text}),/Unissued/);
});
test('Phase 6D.1 traversal names and malformed mount strings fail the staging/argv builder',async()=>{
  const f=phase6d1Fixture();try {await f.worker.start();const p=f.transport.reviewPackage(),launch={schemaVersion:1 as const,identity:p.identity,ownership:{},inputs:{'../state.odb':Buffer.from('bad')},executable:p.argv[p.argv.indexOf('--entrypoint')+1]};
    await assert.rejects(stageNativeWorker(launch,{preparation:'bad',observationTemplate:'bad'},async()=>{}));
    for(const directory of ['C:\\tmp\\inputs,source=/host','/tmp/inputs\n--entrypoint','/tmp/not-inputs'])assert.throws(()=>nativeDockerArgv(launch,{...p.staging,directory}));
    for(const executable of ['/bin/sh','x;evil'])assert.throws(()=>nativeDockerArgv({...launch,executable},p.staging));
    assert.equal(NATIVE_SPAWN_OPTIONS.shell,false);assert.equal(p.argv.includes(PINNED_NATIVE_IMAGE),true);
  }finally{await f.cleanup();}
});
for(const name of ['bootstrap substitution','input mutation','bootstrap hash mismatch','hardlink staging'])test('Phase 6D.1 '+name+' fails staging verification',async()=>{
  const f=phase6d1Fixture();try {await f.worker.start();const p=f.transport.reviewPackage(),s=p.staging;
    if(name==='bootstrap hash mismatch')assert.throws(()=>verifyNativeStaging({...s,bootstrapSha256:'a'.repeat(64)}));
    else {const file=join(s.directory,name==='input mutation'?'state.odb':'worker-bootstrap.tcl');
      if(name==='hardlink staging')linkSync(file,join(s.root,'linked-file'));else {chmodSync(file,0o600);writeFileSync(file,'substituted');}
      assert.throws(()=>verifyNativeStaging(s));assert.equal(f.transport.health().alive,false);assert.throws(()=>f.worker.witness());}
  }finally{await f.cleanup();}
});
test('Phase 6D.1 symlink/junction staging substitution is refused',async()=>{
  const f=phase6d1Fixture();let restored=()=>{};try{await f.worker.start();const s=f.transport.reviewPackage().staging,saved=join(s.root,'saved-inputs');
    renameSync(s.directory,saved);symlinkSync(saved,s.directory,'junction');restored=()=>{unlinkSync(s.directory);renameSync(saved,s.directory);};
    assert.throws(()=>verifyNativeStaging(s));assert.equal(f.transport.health().alive,false);
  }finally{restored();await f.cleanup();}
});
test('Phase 6D.1 created-container attestation rejects another image, name or ID',async()=>{
  for(const patch of [{Image:'sha256:'+'a'.repeat(64)},{Name:'/other'},{Id:'c'.repeat(64)},{Running:false},{ReadonlyRootfs:false},{NetworkMode:'host'},{Entrypoint:['/bin/sh']},{Cmd:['evil']},{Mounts:[{Type:'bind',Source:'/bad',Destination:'/work',RW:true}]}]){
    const f=phase6d1Fixture();try{f.inspectMutate(v=>({...v,...patch}));await assert.rejects(f.worker.start());assert.equal(f.requests.length,0);assert.ok(f.execs.every(a=>a[1]!=='kill'));}finally{await f.cleanup();}}
});
for(const name of ['arbitrary Tcl payload','capability version substitution','duplicate request UUID','replayed private packet'])test('Phase 6D.1 '+name+' cannot bypass private packet issuance',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();const packet:WorkerPacket={schemaVersion:1,requestId:f.requests[0].requestId,kind:'OBSERVE',sequence:2,epoch:1,
      command:name==='arbitrary Tcl payload'?'repair_design':'report_checks',commandSha256:sha256('report_checks'),timeoutMs:120000,maximumOutput:65536};
    await assert.rejects(f.transport.request(packet),/Unissued/);assert.equal(f.requests.length,1);assert.equal(f.transport.health().alive,false);
  }finally{await f.cleanup();}
});
test('Phase 6D.1 stale process and automatic retry/reconnect cannot start again',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();f.child().exit(1);assert.throws(()=>f.worker.witness());await assert.rejects(f.worker.start());
    await assert.rejects(f.transport.start({} as never),/single-use/);assert.equal(f.spawns(),1);
  }finally{await f.cleanup();}
});
for(const name of ['partial header','partial body','EOF mid-frame','child exit mid-request'])test('Phase 6D.1 '+name+' fails with no publication',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();const s=f.compose();f.mutate((c,x,b)=>b.kind==='OBSERVE'?name==='partial header'?x.subarray(0,30):name==='partial body'?x.subarray(0,x.indexOf(0,1)+10):Buffer.alloc(0):x);
    f.after(()=>{if(name==='child exit mid-request')f.child().exit(1);else f.child().stdout.end();});
    const r=await s.collect();assert.notEqual(r.state,'completed');assert.equal(f.transport.health().alive,false);
  }finally{await f.cleanup();}
});
test('Phase 6D.1 native request timeout invalidates; no observation retry',async t=>{
  const f=phase6d1Fixture();try{await f.worker.start();const s=f.compose();t.mock.timers.enable({apis:['setTimeout']});f.pause();const pending=s.collect();
    await new Promise<void>(resolve=>setImmediate(resolve));t.mock.timers.tick(120001);const r=await pending;assert.notEqual(r.state,'completed');assert.equal(f.transport.health().alive,false);assert.equal(f.spawns(),1);
  }finally{t.mock.timers.reset();await f.cleanup();}
});
test('Phase 6D.1 close timeout uses only verified owned-container kill',async t=>{
  const f=phase6d1Fixture();try{await f.worker.start();t.mock.timers.enable({apis:['setTimeout']});f.closePause();const close=f.worker.close();
    await new Promise<void>(resolve=>setImmediate(resolve));t.mock.timers.tick(10001);await assert.rejects(close);await new Promise<void>(resolve=>setImmediate(resolve));
    assert.equal(f.worker.status().phase,'FAILED');assert.ok(f.child().kills>=1);assert.ok(f.execs.some(a=>a[1]==='kill'&&a[2]==='b'.repeat(64)));
  }finally{t.mock.timers.reset();await f.cleanup();}
});
test('Phase 6D.1 publication after unsolicited state/output uncertainty is refused',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();const s=f.compose(),r=s.authorize();s.authority.admitBroker(r);s.authority.handoffToAdapter(r);
    const result=await s.adapter.execute(r);assert.equal(result.state,'completed');f.child().stdout.write('untracked mutation\n');
    assert.throws(()=>s.authority.verifyResult(r,result));assert.throws(()=>s.store.resolve(s.owner,{captureRef:result.artifacts[0]}));assert.equal(f.transport.health().alive,false);
  }finally{await f.cleanup();}
});
test('Phase 6D.1 concurrent approved observations cannot interleave stdin',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();const s=f.compose(),one=s.authorize(),two=s.authorize();f.pause();
    const pending=s.broker.execute(one);await new Promise<void>(resolve=>setImmediate(resolve));const rejected=await s.broker.execute(two);assert.notEqual(rejected.state,'completed');
    assert.equal(f.requests.length,2);f.child().exit(1);assert.notEqual((await pending).state,'completed');assert.equal(f.spawns(),1);
  }finally{await f.cleanup();}
});
test('Phase 6D.1 replayed native reply is refused after first publication',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();const s=f.compose();assert.equal((await s.collect()).state,'completed');const b=f.requests[1];
    f.child().stdout.write(controlFrame(wireHeader(b,'BEGIN','stdout','-')));assert.equal(f.transport.health().alive,false);assert.throws(()=>s.prepare());
  }finally{await f.cleanup();}
});
test('Phase 6D.1 byte parser preserves whitespace, CRLF, UTF-8 and independent channel bodies',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();const b=f.requests[0],stdout=Buffer.from(' \r\nλ\t tail  '),stderr=Buffer.from(' warning \r\n');
    for(const [channel,body] of [['stdout',stdout],['stderr',stderr]] as const){let accepted:Buffer|undefined;const errors:string[]=[];
      const parser=new NativeStreamParser(channel,()=>{},(_s,bytes)=>{accepted=bytes;},r=>errors.push(r));
      parser.push(controlFrame(wireHeader({...b,kind:'START'},'HELLO',channel,'0')));parser.expect(b);
      const bytes=Buffer.concat([controlFrame(wireHeader(b,'BEGIN',channel,'-')),body,controlFrame(wireHeader(b,'END',channel,'0'))]);for(const byte of bytes)parser.push(Buffer.from([byte]));
      assert.deepEqual(errors,[]);assert.deepEqual(accepted,body);}
  }finally{await f.cleanup();}
});
test('Phase 6D.1 Docker client PID replacement cannot serve as process continuity or a kill target',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();(f.child() as unknown as {pid:number}).pid=9922;assert.equal(f.transport.health().alive,false);
    assert.throws(()=>f.worker.witness());assert.equal(f.child().kills,0);assert.equal(f.spawns(),1);
  }finally{await f.cleanup();}
});
test('Phase 6D.1 body-channel swap with correctly bound controls still cannot publish',async()=>{
  const f=phase6d1Fixture();let report=Buffer.alloc(0);try{await f.worker.start();const s=f.compose();f.mutate((c,x,b)=>{
    if(b.kind!=='OBSERVE')return x;const begin=controlFrame(wireHeader(b,'BEGIN',c,'-')),end=controlFrame(wireHeader(b,'END',c,'0'));
    if(c==='stdout'){report=x.subarray(begin.length,x.length-end.length);return Buffer.concat([begin,end]);}
    return Buffer.concat([begin,report,end]);});
    const r=await s.collect();assert.notEqual(r.state,'completed');assert.deepEqual(r.artifacts,[]);assert.equal(f.transport.health().alive,false);
  }finally{await f.cleanup();}
});
for(const phase of ['START','PREPARE'])test('Phase 6D.1 bounded '+phase+' timeout cannot launch a replacement',async t=>{
  const f=phase6d1Fixture();try{t.mock.timers.enable({apis:['setTimeout']});
    if(phase==='START')f.helloMutate(()=>Buffer.alloc(0));else f.pause();const start=f.worker.start();void start.catch(()=>{});
    await new Promise<void>(resolve=>setImmediate(resolve));t.mock.timers.tick(120001);await assert.rejects(start);assert.equal(f.worker.status().phase,'FAILED');assert.equal(f.spawns(),1);
  }finally{t.mock.timers.reset();await f.cleanup();}
});
test('Phase 6D.1 close waits for both native EOF channels and rejects late partial controls',async()=>{
  const f=phase6d1Fixture();try{await f.worker.start();f.mutate((c,x,b)=>b.kind==='CLOSE'&&c==='stderr'?Buffer.concat([x,Buffer.from([0]),Buffer.from('CSW1')]):x);
    await assert.rejects(f.worker.close());assert.equal(f.worker.status().phase,'FAILED');
  }finally{await f.cleanup();}
});
test('Phase 6D.1 copied buffer and launch substitution cannot redirect an approved worker',async()=>{
  const f=phase6d1Fixture();try{f.config.inputs.snapshot.fill(120);await f.worker.start();
    // Worker copied verified buffers at construction; later caller mutation is irrelevant.
    assert.equal(f.transport.reviewPackage().staging.hashes['state.odb'],sha256('synthetic-odb'));assert.equal(f.worker.status().phase,'READY');
    const g=new NativeManagedTransport();await assert.rejects(g.start({...f.config} as never),/Unissued/);
  }finally{await f.cleanup();}
});
test('Phase 6D.1 preparation shares the 120-second startup budget instead of restarting it',async t=>{
  const f=phase6d1Fixture();let release!:()=>void;
  try{t.mock.timers.enable({apis:['setTimeout','Date']});f.stagingWait(new Promise<void>(resolve=>{release=resolve;}));f.pause();
    const start=f.worker.start();void start.catch(()=>{});await new Promise<void>(resolve=>setImmediate(resolve));
    t.mock.timers.tick(90000);release();await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(f.requests.length,1);
    t.mock.timers.tick(30001);await assert.rejects(start);assert.equal(f.worker.status().phase,'FAILED');assert.equal(f.transport.health().alive,false);assert.equal(f.spawns(),1);
  }finally{release?.();t.mock.timers.reset();await f.cleanup();}
});
