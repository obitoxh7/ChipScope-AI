import test from 'node:test';
import assert from 'node:assert/strict';
import { ManagedEdaWorker, managedPreparationScript } from '../server/managedWorker';
import { managedFixture } from './helpers/phase6dSynthetic';
import { LiveCaptureSessions, consumeManagedObservationPermit, verifyCollectedResult } from '../server/liveCapture';
import { LiveCaptureStore } from '../server/liveCaptureStore';
import { Phase5HypothesisEvidence } from '../server/phase5Evidence';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

test('Phase 6D owned startup, preparation, repeated approved captures and close preserve one epoch',async()=>{
  const f=managedFixture();try{assert.equal(f.worker.status().phase,'CREATED');assert.throws(()=>f.worker.witness());await f.worker.start();
    assert.deepEqual(f.worker.status().history,['CREATED','STARTING','READY']);const s=f.compose();
    for(let n=0;n<2;n++){const r=await s.collect();assert.equal(r.state,'completed',r.reason);assert.equal(f.worker.status().phase,'READY');assert.equal(r.captureReceipt!.worker.stateEpoch,1);
      const b=s.store.resolve(s.owner,{captureRef:r.artifacts[0]});assert.equal(b.state.origin,'MANAGED_LIVE_CAPTURE');assert.equal(b.state.analysis.parasiticArtifactSha256,null);
      const p=new Phase5HypothesisEvidence(undefined,s.store).previewCollected(s.owner,{captureRef:r.artifacts[0]});assert.equal(p.state,'RESOLVED');assert.ok(p.assessment!.findings.every(x=>x.confidence==='NONE'));}
    assert.equal(f.transport.requests.length,3);assert.equal(f.worker.status().epoch,1);assert.equal(f.config.evidence.state.origin,'HISTORICAL_CAPTURE');
    await f.worker.close();assert.equal(f.worker.status().phase,'CLOSED');assert.throws(()=>f.worker.registration());await assert.rejects(f.worker.start());
  }finally{await f.cleanup();}
});
for(const key of ['workerId','generation','processStart','transportId','imageId','executableSha256','pid'] as const)test(`Phase 6D forged handshake ${key} fails startup`,async()=>{
  const f=managedFixture();try{f.transport.handshake=h=>({...h,identity:{...h.identity,[key]:key==='pid'?0:key==='generation'?2:'forged'}});await assert.rejects(f.worker.start());assert.equal(f.worker.status().phase,'FAILED');await assert.rejects(f.worker.start());assert.throws(()=>f.worker.witness());}finally{await f.cleanup();}
});
for(const key of ['ownership','alive','sequence','epoch','untrackedCommands'] as const)test(`Phase 6D missing/forged startup witness ${key} fails closed`,async()=>{
  const f=managedFixture();try{f.transport.handshake=h=>({...h,[key]:key==='ownership'?{}:key==='alive'?false:1});await assert.rejects(f.worker.start());assert.equal(f.worker.status().phase,'FAILED');}finally{await f.cleanup();}
});
for(const role of ['liberty','snapshot','sdc'] as const)test(`Phase 6D substituted ${role} bytes fail before transport start`,async()=>{
  const f=managedFixture();try{assert.throws(()=>new ManagedEdaWorker({...f.config,inputs:{...f.config.inputs,[role]:Buffer.from('substitute')}}));assert.equal(f.transport.launch,undefined);}finally{await f.cleanup();}
});
test('Phase 6D serialized evidence and extra preparation metadata cannot create workers',async()=>{
  const f=managedFixture();try{assert.throws(()=>new ManagedEdaWorker({...f.config,evidence:structuredClone(f.config.evidence)}));
    for(const extra of [{command:'repair_design'},{preparationVersion:2},{origin:'ORIGINAL_AUTHORITATIVE'},{workerId:'forged'},{preview:{approved:true}}])assert.throws(()=>new ManagedEdaWorker({...f.config,...extra}));
    assert.throws(()=>managedPreparationScript('bad;repair_design',{liberty:'a'.repeat(64),snapshot:'a'.repeat(64),sdc:'a'.repeat(64)},'a'.repeat(64),'nonce'));
  }finally{await f.cleanup();}
});
for(const key of ['requestId','kind','sequence','epochStart','epochEnd','schemaVersion','identity'] as const)test(`Phase 6D malformed preparation frame ${key} refuses readiness`,async()=>{
  const f=managedFixture();try{f.transport.response=r=>({...r,[key]:key==='identity'?{...r.identity,processStart:'reused'}:key==='kind'?'OBSERVE':key==='requestId'?'forged':99});await assert.rejects(f.worker.start());assert.equal(f.worker.status().phase,'FAILED');}finally{await f.cleanup();}
});
test('Phase 6D failed preparation status, missing marker and contradictory stderr refuse readiness',async()=>{
  for(const change of [{exitCode:1},{stdoutBytes:Buffer.from('ready')},{stderrBytes:Buffer.from('[ERROR STA-001] invalid')}]){const f=managedFixture();try{f.transport.response=r=>({...r,...change});await assert.rejects(f.worker.start());assert.equal(f.worker.status().phase,'FAILED');}finally{await f.cleanup();}}
});
for(const key of ['alive','epoch','sequence','untrackedCommands','identity'] as const)test(`Phase 6D post-approval ${key} change blocks native execution`,async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose(),request=s.authorize(),h=f.transport.health();
    if(key==='identity')h.identity={...h.identity,processStart:'reused-PID-new-start'};else (h as unknown as Record<string,unknown>)[key]=key==='alive'?false:99;
    assert.equal((await s.broker.execute(request)).state,'blocked');assert.equal(f.transport.requests.length,1);assert.equal(f.worker.status().phase,'INVALIDATED');
  }finally{await f.cleanup();}
});
test('Phase 6D process PID reuse is distinguished by start identity even with matching files',async()=>{
  const f=managedFixture();try{await f.worker.start();const pid=f.transport.health().identity.pid;f.transport.health().identity.processStart='different-start';assert.throws(()=>f.worker.witness());assert.equal(f.transport.health().identity.pid,pid);assert.equal(f.worker.status().phase,'INVALIDATED');}finally{await f.cleanup();}
});
test('Phase 6D epoch invalidation rejects queued approvals and cannot be restored with witness JSON',async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose(),a=s.prepare(),w=f.worker.witness();f.worker.invalidateState();assert.equal(f.worker.status().epoch,2);
    assert.throws(()=>s.authorize(a));assert.throws(()=>f.worker.witness());assert.equal(f.worker.status().phase,'INVALIDATED');assert.notEqual(w.stateEpoch,f.worker.status().epoch);
  }finally{await f.cleanup();}
});
test('Phase 6D exclusive lease spans native execution through broker publication',async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose(),r=s.authorize();s.authority.admitBroker(r);s.authority.handoffToAdapter(r);
    const result=await s.adapter.execute(r);assert.equal(result.state,'completed',result.reason);assert.equal(f.worker.status().phase,'LEASED');assert.throws(()=>f.worker.assertReady());
    assert.equal(s.service.prepareCapture(s.owner,{sessionRef:f.config.reference}).status,'REJECTED');assert.throws(()=>s.store.resolve(s.owner,{captureRef:result.artifacts[0]}));
    assert.equal(s.authority.verifyResult(r,result),true);assert.equal(f.worker.status().phase,'READY');assert.ok(s.store.resolve(s.owner,{captureRef:result.artifacts[0]}));assert.equal(s.authority.verifyResult(r,result),false);
  }finally{await f.cleanup();}
});
test('Phase 6D concurrent approved requests cannot interleave native commands',async()=>{
  const f=managedFixture();let release!:()=>void;try{await f.worker.start();const s=f.compose(),one=s.authorize(),two=s.authorize();f.transport.pause=new Promise<void>(r=>release=r);
    const pending=s.broker.execute(one);await new Promise(r=>setTimeout(r,5));const rejected=await s.broker.execute(two);assert.notEqual(rejected.state,'completed');assert.equal(f.transport.requests.length,2);
    release();assert.equal((await pending).state,'completed');assert.equal(f.worker.status().epoch,1);
  }finally{release?.();await f.cleanup();}
});
test('Phase 6D duplicate aliases and worker-A authorization on worker B fail closed',async()=>{
  const f=managedFixture(),g=managedFixture();try{await f.worker.start();await g.worker.start();const s=f.compose(),t=g.compose();
    assert.throws(()=>new LiveCaptureSessions([f.worker.registration(),{...f.worker.registration(),reference:'alias'}]));
    assert.equal((await t.broker.execute(s.authorize())).state,'blocked');assert.equal(g.transport.requests.length,1);
    await assert.rejects(g.worker.observeApproved({kind:'MANAGED_OBSERVATION_PERMIT'}));
    assert.throws(()=>consumeManagedObservationPermit({kind:'MANAGED_OBSERVATION_PERMIT'},g.worker));
  }finally{await f.cleanup();await g.cleanup();}
});
for(const extra of [{command:'repair_design'},{target:{endpoint:'wrong'}},{preview:{approved:true}},{hypothesis:'exec evil'},{gap:'repair_timing'},{fields:['net']},{group:'x;evil'},{context:{ownerId:'wrong'}},{capabilityVersion:2},{planVersion:2}])test(`Phase 6D injection through ${Object.keys(extra)[0]} cannot reach the command channel`,async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose();assert.equal(s.service.prepareCapture(s.owner,{sessionRef:f.config.reference,...extra}).status,'REJECTED');
    await assert.rejects(f.worker.observe('report_checks; repair_design',{timeoutMs:1,maximumOutput:1}));assert.equal(f.transport.requests.length,1);
  }finally{await f.cleanup();}
});
for(const change of [
  {epochEnd:99},{exitCode:1},{timedOut:true},{truncated:true},{stdoutBytes:Buffer.alloc(65537)},{stderrBytes:Buffer.alloc(65537)},
  {stdoutBytes:Buffer.from('malformed')},{stderrBytes:Buffer.from('[ERROR STA-0001] conflict')},
])test(`Phase 6D observation failure ${Object.keys(change)[0]} invalidates the worker`,async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose();f.transport.response=(r,p)=>p.kind==='OBSERVE'?{...r,...change}:r;
    const result=await s.collect();assert.notEqual(result.state,'completed');assert.deepEqual(result.artifacts,[]);assert.ok(['FAILED','INVALIDATED'].includes(f.worker.status().phase));
    assert.throws(()=>f.worker.registration());await assert.rejects(f.worker.start());
  }finally{await f.cleanup();}
});
for(const crash of ['during','before-publication'] as const)test(`Phase 6D crash ${crash} prevents evidence publication`,async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose();if(crash==='during'){f.transport.after=()=>{f.transport.health().alive=false;};const r=await s.collect();assert.notEqual(r.state,'completed');}
    else{const request=s.authorize();s.authority.admitBroker(request);s.authority.handoffToAdapter(request);const result=await s.adapter.execute(request);assert.equal(result.state,'completed');
      f.transport.health().alive=false;assert.throws(()=>s.authority.verifyResult(request,result));assert.throws(()=>s.store.resolve(s.owner,{captureRef:result.artifacts[0]}));}
    assert.ok(['FAILED','INVALIDATED'].includes(f.worker.status().phase));
  }finally{await f.cleanup();}
});
test('Phase 6D artifact mutation before publication releases no evidence and invalidates lease',async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose(),r=s.authorize();s.authority.admitBroker(r);s.authority.handoffToAdapter(r);const result=await s.adapter.execute(r);
    const file=join(f.base.temp,'objects',result.captureReceipt!.id,'stdout.txt');chmodSync(file,0o600);writeFileSync(file,'changed');
    assert.throws(()=>s.authority.verifyResult(r,result));assert.equal(f.worker.status().phase,'INVALIDATED');assert.throws(()=>s.store.resolve(s.owner,{captureRef:result.artifacts[0]}));
  }finally{await f.cleanup();}
});
test('Phase 6D approval expiry and serialized requests are refused without native execution',async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose(),r=s.authorize();assert.equal((await s.broker.execute(structuredClone(r))).state,'blocked');
    f.advanceClock(300001);assert.equal((await s.broker.execute(r)).state,'blocked');assert.equal(f.transport.requests.length,1);
  }finally{await f.cleanup();}
});
test('Phase 6D closed, closing and failed workers cannot be reused or publish old results',async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose(),r=s.authorize();await f.worker.close();assert.equal((await s.broker.execute(r)).state,'blocked');await assert.rejects(f.worker.start());assert.throws(()=>f.worker.witness());}finally{await f.cleanup();}
});
test('Phase 6D preparation and observation use only code-owned scripts; ownership is absent from receipts',async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose(),r=await s.collect();assert.equal(r.state,'completed',r.reason);
    assert.ok(!/repair_design|repair_timing|global_route|detailed_route|estimate_parasitics|pin_access|write_db|write_def/.test(f.transport.requests.map(p=>p.command).join('\n')));
    assert.equal(JSON.stringify(r).includes('ownership'),false);assert.equal(verifyCollectedResult({} as never,structuredClone(r)),false);
    assert.throws(()=>new LiveCaptureStore(f.base.temp).resolve(s.owner,{captureRef:r.artifacts[0]}));
  }finally{await f.cleanup();}
});
test('Phase 6D timeout during a leased request terminates instead of returning to READY',async t=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose();t.mock.timers.enable({apis:['setTimeout']});f.transport.pause=new Promise(()=>{});
    const pending=s.collect();for(let n=0;n<8;n++)await Promise.resolve();assert.equal(f.worker.status().phase,'LEASED');t.mock.timers.tick(120001);
    const r=await pending;assert.notEqual(r.state,'completed');assert.deepEqual(r.artifacts,[]);assert.equal(f.worker.status().phase,'FAILED');
    await Promise.resolve();assert.ok(f.transport.terminations>0);assert.throws(()=>f.worker.witness());
  }finally{t.mock.timers.reset();await f.cleanup();}
});
test('Phase 6D startup timeout cannot produce a state witness',async t=>{
  const f=managedFixture();try{f.transport.start=async()=>new Promise(()=>{});t.mock.timers.enable({apis:['setTimeout']});const pending=f.worker.start();
    t.mock.timers.tick(120001);await assert.rejects(pending,/deadline/);assert.equal(f.worker.status().phase,'FAILED');assert.throws(()=>f.worker.witness());
  }finally{t.mock.timers.reset();await f.cleanup();}
});
test('Phase 6D unpublished lease expires and cannot be replayed after native execution',async t=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose(),r=s.authorize();s.authority.admitBroker(r);s.authority.handoffToAdapter(r);t.mock.timers.enable({apis:['setTimeout']});
    const result=await s.adapter.execute(r);assert.equal(result.state,'completed');t.mock.timers.tick(120001);assert.equal(f.worker.status().phase,'FAILED');
    assert.throws(()=>s.authority.verifyResult(r,result));assert.throws(()=>s.store.resolve(s.owner,{captureRef:result.artifacts[0]}));
  }finally{t.mock.timers.reset();await f.cleanup();}
});
test('Phase 6D closing a leased process invalidates pending output and duplicate close',async()=>{
  const f=managedFixture();let release!:()=>void;try{await f.worker.start();const s=f.compose();f.transport.pause=new Promise<void>(r=>release=r);const pending=s.collect();
    await new Promise(r=>setTimeout(r,5));await f.worker.close();release();assert.notEqual((await pending).state,'completed');assert.equal(f.worker.status().phase,'CLOSED');await f.worker.close();
  }finally{release?.();await f.cleanup();}
});
test('Phase 6D stale framed reply with reused PID and old sequence cannot satisfy another capture',async()=>{
  const f=managedFixture();try{await f.worker.start();const s=f.compose();let previous:import('../server/managedWorker').WorkerReply|undefined;
    f.transport.response=(r,p)=>{if(p.kind==='OBSERVE'){if(previous)return previous;previous=r;}return r;};assert.equal((await s.collect()).state,'completed');
    assert.notEqual((await s.collect()).state,'completed');assert.equal(f.worker.status().phase,'FAILED');
  }finally{await f.cleanup();}
});
test('Phase 6D target and group mismatch in native output cannot establish managed facts',async()=>{
  for(const [before,after] of [['Endpoint: out[2]','Endpoint: other'],['Path Group: virtual','Path Group: other']]){const f=managedFixture();try{await f.worker.start();const s=f.compose();
    f.base.setOutput(n=>({...n,stdout:n.stdout.replace(before,after)}));assert.notEqual((await s.collect()).state,'completed');assert.equal(f.worker.status().phase,'FAILED');
  }finally{await f.cleanup();}}
});
test('Phase 6D health transport failure invalidates permanently rather than recovering READY',async()=>{
  const f=managedFixture();try{await f.worker.start();const health=f.transport.health.bind(f.transport);f.transport.health=()=>{throw new Error('Health channel lost.');};
    assert.equal(f.worker.status().phase,'FAILED');f.transport.health=health;assert.throws(()=>f.worker.witness());await assert.rejects(f.worker.start());
  }finally{await f.cleanup();}
});
test('Phase 6D start and close transport errors have terminal failure semantics',async()=>{
  const f=managedFixture();try{f.transport.start=async()=>{throw new Error('No process.');};await assert.rejects(f.worker.start());assert.equal(f.worker.status().phase,'FAILED');}finally{await f.cleanup();}
  const g=managedFixture();try{await g.worker.start();g.transport.close=async()=>{throw new Error('Close failed.');};await assert.rejects(g.worker.close());assert.equal(g.worker.status().phase,'FAILED');assert.throws(()=>g.worker.witness());}finally{await g.cleanup();}
});
test('Phase 6D preparation receipt retains actual version, inputs and raw channels without authority',async()=>{
  const f=managedFixture();try{assert.throws(()=>f.worker.preparationEvidence());await f.worker.start();const audit=f.worker.preparationEvidence();
    assert.equal(audit.sha256,f.worker.witness().preparationReceiptSha256);assert.equal(JSON.stringify(audit.receipt).includes('ownership'),false);
    assert.match(audit.script,/read_liberty/);assert.match(audit.stdoutBytes.toString(),/CHIPSCOPE_PREPARED:/);assert.equal(audit.stderrBytes.length,0);
    audit.stdoutBytes[0]^=1;assert.notEqual(audit.stdoutBytes.toString(),f.worker.preparationEvidence().stdoutBytes.toString());
    assert.equal(f.worker.status().phase,'READY');assert.ok(Object.isFrozen(audit.receipt));
  }finally{await f.cleanup();}
});
