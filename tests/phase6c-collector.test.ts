import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync, readdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { liveFixture } from './helpers/phase6cSynthetic';
import { LiveCaptureSessions, LIVE_CAPTURE_OPERATION, LIVE_CAPTURE_CAPABILITY, buildLiveCaptureScript, sealCollectedRegistration, sealFailedCollectedResult, verifyCollectedResult } from '../server/liveCapture';
import { LiveCaptureStore } from '../server/liveCaptureStore';
import { DiagnosticCaptureRegistry, readCapturedRaw, compareDiagnosticCaptures, capturedDiagnosticsForHypotheses } from '../server/diagnosticCapture';
import { Phase5HypothesisEvidence } from '../server/phase5Evidence';
import { sha256 } from '../server/phase4Target';
import type { ExecutionRequest } from '../server/edaBroker';
import type { CaptureClaim } from '../src/lib/engineering/captureContract';
import { parseReportLocally } from '../src/lib/parser';

test('Phase 6C approved synthetic managed observation preserves raw native evidence and incomplete classes',async t=>{
  const f=liveFixture();try {
    const result=await f.collect();assert.equal(result.state,'completed',result.reason);assert.equal(f.calls(),1);
    const b=f.store.resolve(f.owner,{captureRef:result.artifacts[0]}),receipt=b.collection!;
    assert.equal(b.state.origin,'MANAGED_LIVE_CAPTURE');assert.equal(b.execution,'COLLECTED_READ_ONLY');assert.equal(b.executable,false);
    assert.equal(b.observations.slack!.value,-.25);assert.equal(b.channels.stderr,'CAPTURED');assert.equal(b.channels.coverage,'SEPARATE_NATIVE_CHANNELS');
    assert.equal(b.completeness.find(e=>e.kind==='ACTIVE_ARC_DELAY')!.status,'UNSUPPORTED');assert.equal(b.completeness.find(e=>e.kind==='ROUTING_REFERENCE')!.status,'UNAVAILABLE');
    assert.equal(receipt.planVersion,1);assert.equal(receipt.capabilityVersion,1);assert.equal(receipt.parserEnvelopeVersion,1);assert.equal(receipt.worker.stateEpoch,3);
    assert.equal(receipt.stdoutSha256,sha256(result.stdout));assert.equal(receipt.stderrSha256,sha256(result.stderr));assert.equal(receipt.approval.approvedBy,f.owner);
    for(const a of b.artifacts)assert.equal(sha256(readCapturedRaw(f.owner,b,a.id).bytes),a.sha256);
    assert.equal(b.artifacts.length,7);assert.ok(Object.isFrozen(receipt));assert.ok(Object.isFrozen(b));
    const native=b.artifacts.find(a=>a.role==='NATIVE_REPORT')!,parser=b.artifacts.find(a=>a.role==='TIMING_REPORT')!;
    assert.ok(!Buffer.from(readCapturedRaw(f.owner,b,native.id).bytes).toString().startsWith('Report: setup'));
    assert.ok(Buffer.from(readCapturedRaw(f.owner,b,parser.id).bytes).toString().startsWith('Report: setup\nTime Unit: ps\n'));
    assert.equal(parser.capability,LIVE_CAPTURE_CAPABILITY.id);assert.equal(parser.grammar,'CODE_OWNED_FIXED_TEXT_UNIT_ENVELOPE_V1');
    assert.equal(compareDiagnosticCaptures(b,b,'ENDPOINT_IDENTITY').status,'COMPATIBLE');
    for(const claim of ['ORDERED_PATH_IDENTITY','ACTIVE_ARC_IDENTITY','TIMING_VALUE_COMPARISON','ROUTING_MECHANISM'] as CaptureClaim[])assert.notEqual(compareDiagnosticCaptures(b,b,claim).status,'COMPATIBLE');
    t.diagnostic('Synthetic worker only: no original authoritative state or real native execution established.');
  } finally {f.cleanup();}
});
test('Phase 6C capture plan and preview are not approval and direct adapter/session bypass fails',async()=>{
  const f=liveFixture();try {
    const action=f.prepare(),fake:ExecutionRequest={ownerId:f.owner,runId:action.context.runId,workspaceId:action.context.workspaceId,tool:'openroad',operation:LIVE_CAPTURE_OPERATION,approved:true,parameters:{targetDigest:action.bindingDigest},captureAction:action};
    assert.equal((await f.broker.execute(fake)).state,'blocked');assert.equal((await f.adapter.execute(fake)).state,'failed');
    await assert.rejects(()=>f.sessions.observe(fake,f.authority));assert.equal(f.calls(),0);
    for(const approval of [LIVE_CAPTURE_CAPABILITY.plan,{approved:true,preview:action},{approved:true,context:action.context,targetDigest:action.bindingDigest,command:action.command}])assert.throws(()=>f.authority.authorizeCapture(f.owner,action.id,approval));
    assert.equal(f.calls(),0);
  }finally{f.cleanup();}
});
for(const extra of [{command:'repair_timing'},{target:{endpoint:'other'}},{rationale:'[exec touch pwn]'},{preview:{}},{approved:true},{plan:{}},{capability:'ECO'},{state:{origin:'ORIGINAL_AUTHORITATIVE'}}])test(`Phase 6C reference-only preparation refuses ${Object.keys(extra)[0]}`,()=>{
  const f=liveFixture();try{assert.equal(f.service.prepareCapture(f.owner,{sessionRef:f.registration.reference,...extra}).status,'REJECTED');assert.equal(f.calls(),0);}finally{f.cleanup();}
});
for(const mutate of [
  (r:ExecutionRequest)=>{r.operation='repair_design';},(r:ExecutionRequest)=>{r.operation='inspect_setup_path_endpoint';},
  (r:ExecutionRequest)=>{r.captureAction!.target.endpoint='other';},(r:ExecutionRequest)=>{r.captureAction!.context.corner='other';},
  (r:ExecutionRequest)=>{r.captureAction!.command='repair_design';},(r:ExecutionRequest)=>{r.captureAction!.planVersion=9 as 1;},
  (r:ExecutionRequest)=>{r.captureAction!.capabilityVersion=9 as 1;},(r:ExecutionRequest)=>{r.ownerId='other';},
])test('Phase 6C serialized/tampered grant cannot authorize operation, target, context, command or version',async()=>{
  const f=liveFixture();try{const request=structuredClone(f.authorize());mutate(request);assert.equal((await f.broker.execute(request)).state,'blocked');assert.equal(f.calls(),0);}finally{f.cleanup();}
});
test('Phase 6C approval, broker and adapter grants remain single-use and operation-specific',async()=>{
  const f=liveFixture();try{
    const a=f.prepare(),r=f.authorize(a);assert.throws(()=>f.authority.authorizeCapture(f.owner,a.id,f.approval(a)));
    assert.equal(f.authority.admitBroker(r),true);f.authority.handoffToAdapter(r);assert.throws(()=>f.authority.consumeAdapter(r));
    assert.equal((await f.adapter.execute(r)).state,'failed');assert.equal(f.calls(),0);
    const q=f.authorize();assert.equal((await f.broker.execute(q)).state,'completed');assert.equal((await f.broker.execute(q)).state,'blocked');assert.equal(f.calls(),1);
  }finally{f.cleanup();}
});
test('Phase 6C original-authoritative metadata and reopened-to-managed substitution are refused',()=>{
  assert.throws(()=>liveFixture('ORIGINAL_AUTHORITATIVE'));
  const f=liveFixture('REOPENED_DIAGNOSTIC');try{const a=f.prepare();f.witness.origin='MANAGED_LIVE';assert.throws(()=>f.authority.authorizeCapture(f.owner,a.id,f.approval(a)));assert.equal(f.calls(),0);}finally{f.cleanup();}
});
for(const key of ['processNonce','generation','stateEpoch','preparationReceiptSha256','imageId','executableSha256','origin'] as const)test(`Phase 6C changed ${key} invalidates the approved analysis binding`,async()=>{
  const f=liveFixture();try{const r=f.authorize();if(key==='generation'||key==='stateEpoch')f.witness[key]++;else (f.witness as unknown as Record<string,unknown>)[key]='changed';assert.equal((await f.broker.execute(r)).state,'blocked');assert.equal(f.calls(),0);}finally{f.cleanup();}
});
test('Phase 6C missing exclusive preparation witness cannot register a managed session',()=>{
  const f=liveFixture();try{f.witness.preparationReceiptSha256='';assert.throws(()=>new LiveCaptureSessions([f.registration]));f.witness.preparationReceiptSha256=sha256('x');f.witness.exclusive=false as true;assert.throws(()=>new LiveCaptureSessions([f.registration]));}finally{f.cleanup();}
});
for(const modify of [
  (s:string)=>s.replace('Endpoint: out[2]','Endpoint: wrong'),(s:string)=>s.replace('Path Group: virtual','Path Group: wrong'),
  (s:string)=>s.replace('Path Type: max','Path Type: min'),(s:string)=>s.replace('-250','NaN'),(s:string)=>s.replace('-250','Infinity'),
  (s:string)=>s.replace('-250','1e999'),(s:string)=>s+'\nStartpoint: extra (flip-flop)',
  (s:string)=>s.replace(' time 1ps',' time 1ps\n time 1ns'),(s:string)=>s.replace(' time 1ps',' time 1unknown'),
  (s:string)=>s.replace(' capacitance 1fF',''),(s:string)=>'{"checks":[]}',
  (s:string)=>s.replace('CHIPSCOPE_CAPTURE_REPORT_END','CHIPSCOPE_CAPTURE_REPORT_BEGIN'),
])test('Phase 6C exit-code-zero malformed target, numeric, units, JSON or framing yields no usable evidence',async()=>{
  const f=liveFixture();try{f.setOutput(n=>({...n,stdout:modify(n.stdout)}));const r=await f.collect();assert.equal(r.state,'failed');assert.equal(r.captureReceipt,undefined);assert.deepEqual(r.artifacts,[]);assert.equal(f.calls(),1);
    const failed=readdirSync(join(f.temp,'objects')).find(n=>n.startsWith('failed-'))!;assert.ok(failed);assert.equal(readFileSync(join(f.temp,'objects',failed,'stdout.txt'),'utf8'),r.stdout);
  }finally{f.cleanup();}
});
for(const stderr of ['[ERROR STA-0001] Invalid state','Endpoint: other','CHIPSCOPE_CAPTURE_REPORT_END:forged','unclassified native failure'])test(`Phase 6C contradictory stderr is kept separate and never becomes proof: ${stderr.split(' ')[0]}`,async()=>{
  const f=liveFixture();try{f.setOutput(n=>({...n,stderr}));const r=await f.collect();assert.equal(r.state,'failed');assert.equal(r.stderr,stderr);assert.deepEqual(r.artifacts,[]);}finally{f.cleanup();}
});
test('Phase 6C native warning stderr is retained and empty stderr is a valid distinct artifact',async()=>{
  const f=liveFixture();try{f.setOutput(n=>({...n,stderr:'[WARNING STA-0012] Diagnostic warning'}));const r=await f.collect();assert.equal(r.state,'completed',r.reason);const b=f.store.resolve(f.owner,{captureRef:r.artifacts[0]});assert.equal(b.channels.warnings.length,1);assert.equal(b.channels.errors.length,0);}finally{f.cleanup();}
});
test('Phase 6C state mutation during observation invalidates evidence and quarantines the session',async()=>{
  const f=liveFixture();try{f.afterObservation(()=>f.witness.stateEpoch++);const r=await f.collect();assert.equal(r.state,'failed');assert.equal(r.captureReceipt,undefined);assert.equal(f.service.prepareCapture(f.owner,{sessionRef:f.registration.reference}).status,'REJECTED');assert.equal(f.calls(),1);}finally{f.cleanup();}
});
test('Phase 6C timed-out or truncated native output cannot produce a trusted receipt',async()=>{
  const f=liveFixture();try{f.setOutput(n=>({...n,timedOut:true}));const r=await f.collect();assert.equal(r.state,'failed');assert.equal(f.service.prepareCapture(f.owner,{sessionRef:f.registration.reference}).status,'REJECTED');}finally{f.cleanup();}
  const g=liveFixture();try{g.setOutput(n=>({...n,truncated:true}));assert.equal((await g.collect()).state,'failed');}finally{g.cleanup();}
});
test('Phase 6C receipt copies/replay and raw artifact substitution cannot reissue authority',async()=>{
  const f=liveFixture();try{const r=await f.collect();assert.equal(r.state,'completed',r.reason);const b=f.store.resolve(f.owner,{captureRef:r.artifacts[0]});
    assert.equal(verifyCollectedResult({} as ExecutionRequest,structuredClone(r)),false);
    assert.throws(()=>new DiagnosticCaptureRegistry({} as never,structuredClone(b.collection!)));
    assert.throws(()=>sealCollectedRegistration({action:r.captureReceipt} as never,{} as never));
    assert.throws(()=>sealFailedCollectedResult({state:'failed',artifacts:[]} as never,{} as never,{action:{approval:{}}} as never));
    assert.throws(()=>f.store.commit(f.owner,structuredClone(b),join(f.temp,'objects',b.collection!.id)));
    assert.throws(()=>f.store.resolve('other',{captureRef:r.artifacts[0]}));
    assert.throws(()=>new LiveCaptureStore(f.temp).resolve(f.owner,{captureRef:r.artifacts[0]}));
    const raw=join(f.temp,'objects',b.collection!.id,'stdout.txt');chmodSync(raw,0o600);writeFileSync(raw,'substituted');assert.throws(()=>f.store.resolve(f.owner,{captureRef:r.artifacts[0]}));
    assert.equal(compareDiagnosticCaptures(b,b,'ENDPOINT_IDENTITY').status,'UNAVAILABLE');
  }finally{f.cleanup();}
});
test('Phase 6C reference-only Phase 5 integration creates separate lineage without confidence promotion',async()=>{
  const f=liveFixture();try{const r=await f.collect();assert.equal(r.state,'completed',r.reason);const resolver=new Phase5HypothesisEvidence(undefined,f.store),input={captureRef:r.artifacts[0]};
    const p=resolver.previewCollected(f.owner,input);assert.equal(p.state,'RESOLVED',p.reasons.join(','));assert.ok(p.assessment!.findings.every(f=>f.confidence==='NONE'&&f.state==='UNSUPPORTED'));
    assert.equal(p.preview!.state,'BLOCKED_EVIDENCE');assert.equal(p.preview!.subject,null);assert.ok(p.assessment!.diagnostics);assert.deepEqual(p.captureGaps,[]);
    assert.ok(p.preview!.previews.every(p=>p.expectedImpact===null&&!p.executable));assert.deepEqual(resolver.previewCollected(f.owner,input),p);
    for(const extra of [{diagnostics:{}},{approved:true},{confidence:99},{command:'repair_design'}])assert.equal(resolver.previewCollected(f.owner,{...input,...extra}).state,'UNAVAILABLE');
    assert.equal(resolver.previewCollected('other',input).state,'UNAVAILABLE');
    assert.equal(f.store.commit(f.owner,p.capture!,join(f.temp,'objects',p.capture!.collection!.id)),r.artifacts[0]);
  }finally{f.cleanup();}
});
for(const origin of ['REOPENED_DIAGNOSTIC','PARTIAL_RECONSTRUCTION'] as const)test(`Phase 6C ${origin} stays distinct and cannot fill original-capture hypotheses`,async()=>{
  const f=liveFixture(origin);try{const r=await f.collect();assert.equal(r.state,'completed',r.reason);const b=f.store.resolve(f.owner,{captureRef:r.artifacts[0]});assert.equal(b.state.origin,origin);assert.equal(capturedDiagnosticsForHypotheses(b,b.state.context,{reportId:b.target.reportId,timingPathId:b.target.pathId}),null);assert.equal(new Phase5HypothesisEvidence(undefined,f.store).previewCollected(f.owner,{captureRef:r.artifacts[0]}).state,'UNAVAILABLE');}finally{f.cleanup();}
});
test('Phase 6C fixed template emits no mutation commands and serializes metacharacters as literal hex',()=>{
  const f=liveFixture();try{const a=f.prepare(),name='out[2]; [exec touch pwn] $x {evil} \\';const script=buildLiveCaptureScript({...a,target:{...a.target,endpoint:name}});
    assert.ok(script.includes(Buffer.from(name).toString('hex')));assert.ok(!script.includes(name));
    assert.ok(!/\b(?:read_db|read_sdc|read_liberty|global_route|detailed_route|estimate_parasitics|pin_access|repair_design|repair_timing|write_db|write_def)\b/.test(script));
    assert.ok(Object.isFrozen(LIVE_CAPTURE_CAPABILITY.plan));
  }finally{f.cleanup();}
});
test('Phase 6C a used genuine receipt cannot be registered again, even with identical raw metadata',async()=>{
  const f=liveFixture();try{const r=await f.collect(),b=f.store.resolve(f.owner,{captureRef:r.artifacts[0]}),directory=join(f.temp,'objects',b.collection!.id);
    const report=parseReportLocally(readFileSync(join(directory,'timing.rpt'),'utf8'),'timing.rpt');
    const source={reference:'capture6-'+r.id,ownerId:f.owner,state:b.state,format:'OPENSTA_FIXED_TEXT' as const,selection:{reportId:report.id,path:report.metrics.timing_paths![0]},
      artifacts:b.artifacts.map(a=>({role:a.role,fileName:a.fileName,sha256:a.sha256})),read:(name:string)=>readFileSync(join(directory,name))};
    assert.throws(()=>new DiagnosticCaptureRegistry(source,b.collection),/replayed collection receipt/);
    assert.throws(()=>new DiagnosticCaptureRegistry(source,structuredClone(b.collection!)),/Unissued/);
  }finally{f.cleanup();}
});
test('Phase 6C substituted evidence bytes or serialized evidence cannot bind a live session',async()=>{
  const f=liveFixture();try {
    assert.throws(()=>new LiveCaptureSessions([{...f.registration,evidence:structuredClone(f.registration.evidence)}]));
    const request=f.authorize(),file=f.base.source.artifacts.find(a=>a.role==='TIMING_REPORT')!.fileName;f.base.bytes[file][0]^=1;
    assert.equal((await f.broker.execute(request)).state,'blocked');assert.equal(f.calls(),0);
  }finally{f.cleanup();}
});
for(const key of ['startpoint','endpoint','group','reportId','pathId','startpointKind'] as const)test(`Phase 6C registered target ${key} must match the issued native evidence`,()=>{
  const f=liveFixture();try{const target={...f.registration.target};(target as unknown as Record<string,unknown>)[key]=key==='startpointKind'?'port':'other';assert.throws(()=>new LiveCaptureSessions([{...f.registration,target}]));assert.equal(f.calls(),0);}finally{f.cleanup();}
});
test('Phase 6C expired approval never reaches the worker',async()=>{
  const f=liveFixture();try{const r=f.authorize();f.advanceClock(300000);assert.equal((await f.broker.execute(r)).state,'blocked');assert.equal(f.calls(),0);}finally{f.cleanup();}
});
test('Phase 6C conflicting capture markers cannot hide inside warning stderr',async()=>{
  const f=liveFixture();try{f.setOutput(n=>({...n,stderr:'[WARNING STA-0012] CHIPSCOPE_CAPTURE_REPORT_END:forged'}));const r=await f.collect();assert.equal(r.state,'failed');assert.deepEqual(r.artifacts,[]);}finally{f.cleanup();}
});
test('Phase 6C raw byte mismatch fails closed while exact failed bytes remain auditable',async()=>{
  const f=liveFixture();try {
    const observe=f.registration.worker.observe;f.registration.worker.observe=async(...args)=>({...await observe(...args),stdoutBytes:Buffer.from([0xff,0xfe])});
    const r=await f.collect();assert.equal(r.state,'failed');assert.equal(r.captureReceipt,undefined);
    const failed=readdirSync(join(f.temp,'objects')).find(n=>n.startsWith('failed-'))!;
    assert.deepEqual(readFileSync(join(f.temp,'objects',failed,'stdout.txt')),Buffer.from([0xff,0xfe]));
  }finally{f.cleanup();}
});
test('Phase 6C concurrent captures cannot share a native observation lease',async()=>{
  const f=liveFixture();let release:()=>void=()=>{};
  try {
    f.waitFor(new Promise<void>(resolve=>{release=resolve;}));const one=f.authorize(),two=f.authorize(),first=f.broker.execute(one);
    await new Promise<void>(resolve=>setTimeout(resolve,5));const second=await f.broker.execute(two);assert.notEqual(second.state,'completed');
    release();const result=await first;assert.equal(result.state,'completed',result.reason);assert.equal(f.calls(),1);
  }finally{release();f.cleanup();}
});
for(const field of ['parserEnvelopeVersion','capabilityVersion','planVersion'] as const)test(`Phase 6C public receipt ${field} substitution cannot alter trusted evidence`,async()=>{
  const f=liveFixture();try{const r=await f.collect(),b=f.store.resolve(f.owner,{captureRef:r.artifacts[0]}),copy=structuredClone(b);copy.collection![field]=99 as 1;
    assert.throws(()=>f.store.commit(f.owner,copy,join(f.temp,'objects',b.collection!.id)));assert.equal(compareDiagnosticCaptures(b,copy,'ENDPOINT_IDENTITY').status,'UNAVAILABLE');
  }finally{f.cleanup();}
});
test('Phase 6C successful repeated collection preserves separate receipts without raising hypothesis confidence',async()=>{
  const f=liveFixture();try{const first=await f.collect(),second=await f.collect();assert.equal(first.state,'completed',first.reason);assert.equal(second.state,'completed',second.reason);
    assert.notEqual(first.captureReceipt!.id,second.captureReceipt!.id);assert.equal(second.captureReceipt!.sequence,2);
    const resolver=new Phase5HypothesisEvidence(undefined,f.store),a=resolver.previewCollected(f.owner,{captureRef:first.artifacts[0]}),b=resolver.previewCollected(f.owner,{captureRef:second.artifacts[0]});
    assert.deepEqual(a.assessment!.findings.map(f=>[f.state,f.confidence]),b.assessment!.findings.map(f=>[f.state,f.confidence]));
    assert.equal(a.assessment!.evidence.length,b.assessment!.evidence.length);
    assert.equal(compareDiagnosticCaptures(a.capture!,b.capture!,'TIMING_VALUE_COMPARISON').status,'UNAVAILABLE');
  }finally{f.cleanup();}
});
test('Phase 6C valid adapter output is unpublished until the broker verifies its original result',async()=>{
  const f=liveFixture();try{const request=f.authorize();assert.equal(f.authority.admitBroker(request),true);f.authority.handoffToAdapter(request);
    const result=await f.adapter.execute(request);assert.equal(result.state,'completed',result.reason);
    assert.throws(()=>f.store.resolve(f.owner,{captureRef:result.artifacts[0]}));assert.equal(f.authority.verifyResult(request,structuredClone(result)),false);
    assert.equal(f.authority.verifyResult(request,result),true);assert.equal(f.store.resolve(f.owner,{captureRef:result.artifacts[0]}).collection,result.captureReceipt);
    assert.equal(f.authority.verifyResult(request,result),false);
    const directory=join(f.temp,'objects',result.captureReceipt!.id),objects=readdirSync(directory).filter(n=>/^bundle-[a-f0-9]{64}\.json$/.test(n));
    assert.equal(objects.length,1);assert.equal(objects[0],'bundle-'+sha256(readFileSync(join(directory,objects[0])))+'.json');
  }finally{f.cleanup();}
});
test('Phase 6C publication refuses artifacts changed after execution but before broker verification',async()=>{
  const f=liveFixture();try{const request=f.authorize();assert.equal(f.authority.admitBroker(request),true);f.authority.handoffToAdapter(request);const result=await f.adapter.execute(request);
    assert.equal(result.state,'completed',result.reason);const file=join(f.temp,'objects',result.captureReceipt!.id,'native-report.rpt');chmodSync(file,0o600);writeFileSync(file,'substituted');
    assert.throws(()=>f.authority.verifyResult(request,result));assert.throws(()=>f.store.resolve(f.owner,{captureRef:result.artifacts[0]}));
  }finally{f.cleanup();}
});
test('Phase 6C worker aliases cannot obtain independent concurrent leases',()=>{
  const f=liveFixture();try{assert.throws(()=>new LiveCaptureSessions([f.registration,{...f.registration,reference:'second-reference'}]),/worker aliases/);}finally{f.cleanup();}
});
test('Phase 6C absent analysis inputs and unknown preparation version refuse registration before execution',()=>{
  const f=liveFixture();try{const state=structuredClone(f.state);state.inputs.loadedDatabaseSha256=null;assert.throws(()=>new LiveCaptureSessions([{...f.registration,state}]));
    state.inputs.loadedDatabaseSha256=f.state.inputs.loadedDatabaseSha256;state.preparation.recipeVersion='unknown';assert.throws(()=>new LiveCaptureSessions([{...f.registration,state}]));assert.equal(f.calls(),0);
  }finally{f.cleanup();}
});
