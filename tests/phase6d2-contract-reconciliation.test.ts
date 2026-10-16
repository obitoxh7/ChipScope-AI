import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL_PHASE4_REGISTRATION, readVerifiedCapture, selectPhase4Path, verifiedCaptureExecutionContext } from '../server/phase4Evidence';
import { assessHistoricalDiagnosticCapture, captureExecutionContext, compareDiagnosticCaptures, readCapturedRaw } from '../server/diagnosticCapture';
import { ManagedEdaWorker } from '../server/managedWorker';
import { LiveCaptureSessions } from '../server/liveCapture';
import { sha256, validContext } from '../server/phase4Target';
import { parseReportLocally } from '../src/lib/parser';
import { managedFixture } from './helpers/phase6dSynthetic';
import { captureFixture } from './helpers/phase6bSynthetic';

// Genuine evidence is read, hashed and assessed only. No real transport,
// staging, native process, constraints or historical file writes occur.
const capture=readVerifiedCapture(LOCAL_PHASE4_REGISTRATION),a=capture.manifest.artifacts;
const report=parseReportLocally(capture.bytes[a.timing.file].toString('utf8'),a.timing.file);
const oracle=JSON.parse(capture.bytes[a.oracle.file].toString('utf8'));
const path=selectPhase4Path(report.metrics.timing_paths!,oracle.expected.pathIndex);
const owner=LOCAL_PHASE4_REGISTRATION.context.ownerId;
const manifestBytes=readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory,'openroad-phase2.provenance.json'));
const bundle=assessHistoricalDiagnosticCapture(capture,report.id,path,owner,manifestBytes);

test('Phase 6D.2 genuine existing grant authorizes scope without rewriting historical identity',()=>{
  assert.equal(validContext(bundle.state.context),false);
  assert.deepEqual(bundle.state.context,capture.manifest.context);
  assert.deepEqual(captureExecutionContext(bundle),LOCAL_PHASE4_REGISTRATION.context);
  assert.notEqual(bundle.state.context.ownerId,owner);
  assert.notEqual(bundle.state.context.workspaceId,LOCAL_PHASE4_REGISTRATION.context.workspaceId);
  const timing=bundle.artifacts.find(a=>a.role==='TIMING_REPORT')!;
  assert.equal(readCapturedRaw(owner,bundle,timing.id).sha256,a.timing.sha256);
  assert.throws(()=>readCapturedRaw(bundle.state.context.ownerId!,bundle,timing.id));
});

for(const forgedOwner of ['arbitrary-legacy-owner',capture.manifest.context.ownerId!])test(`Phase 6D.2 historical owner cannot authenticate as ${forgedOwner}`,()=>{
  assert.throws(()=>verifiedCaptureExecutionContext(capture,forgedOwner));
  assert.throws(()=>assessHistoricalDiagnosticCapture(capture,report.id,path,forgedOwner,manifestBytes));
});

for(const changes of [{ownerId:'forged-owner'},{workspaceId:'other-workspace'},
  {workspaceId:LOCAL_PHASE4_REGISTRATION.context.workspaceId.toUpperCase()},
  {workspaceId:' '+LOCAL_PHASE4_REGISTRATION.context.workspaceId+' '},
  {workspaceId:LOCAL_PHASE4_REGISTRATION.context.workspaceId+'/../chipscopeai-local'}])test(`Phase 6D.2 changed grant context cannot normalize into authority ${JSON.stringify(changes)}`,()=>{
  const original=capture.context;
  try{capture.context={...original,...changes};assert.throws(()=>verifiedCaptureExecutionContext(capture,owner));}
  finally{capture.context=original;}
});

test('Phase 6D.2 JSON and copied grant objects do not convey authority',()=>{
  assert.throws(()=>verifiedCaptureExecutionContext({...capture},owner));
  assert.throws(()=>assessHistoricalDiagnosticCapture({...capture},report.id,path,owner,manifestBytes));
  assert.throws(()=>captureExecutionContext(structuredClone(bundle)));
});

test('Phase 6D.2 correct snapshot bytes with forged provenance do not issue a grant',()=>{
  const original=capture.manifest;
  try{capture.manifest={...original,context:{...original.context,workspaceId:'forged-provenance'}};
    assert.throws(()=>assessHistoricalDiagnosticCapture(capture,report.id,path,owner,manifestBytes));}
  finally{capture.manifest=original;}
});

test('Phase 6D.2 changed or absent verified artifact invalidates the grant',()=>{
  const original=capture.bytes[a.snapshot.file];
  try{capture.bytes[a.snapshot.file]=Buffer.from('changed snapshot');assert.throws(()=>verifiedCaptureExecutionContext(capture,owner));
    delete capture.bytes[a.snapshot.file];assert.throws(()=>verifiedCaptureExecutionContext(capture,owner));}
  finally{capture.bytes[a.snapshot.file]=original;}
});

for(const legacy of ['DOMAIN\\legacy user','arbitrary-owner','local-developer'])test(`Phase 6D.2 generic registered sources cannot forge an owner alias ${legacy}`,()=>{
  const f=captureFixture();f.source.state.context.ownerId=legacy;
  assert.throws(()=>captureExecutionContext(f.resolve()));
});

for(const changes of [{ownerId:'different-owner'},{workspaceId:'different-workspace'},
  {workspaceId:'SYNTHETIC-WORKSPACE'},{workspaceId:'synthetic-workspace/../synthetic-workspace'}])test(`Phase 6D.2 cross-scope session reuse fails ${JSON.stringify(changes)}`,async()=>{
  const f=managedFixture();try{await f.worker.start();const r=f.worker.registration(),w=f.worker.witness();
    const context={...w.context,...changes};
    assert.throws(()=>new LiveCaptureSessions([{...r,state:{...r.state,context},worker:{...r.worker,witness:()=>({...w,context}),observe:async()=>{throw new Error('Never observe');}}}]));
    assert.equal(f.transport.requests.length,1);
  }finally{await f.cleanup();}
});

test('Phase 6D.2 export hash binds reopened bytes while the historical loaded hash stays distinct',async()=>{
  const f=managedFixture();try{const old=JSON.stringify(f.config.evidence),before=f.config.evidence.state.inputs;
    assert.notEqual(before.loadedDatabaseSha256,before.exportedSnapshotSha256);
    await f.worker.start();const state=f.worker.registration().state;
    assert.equal(state.inputs.loadedDatabaseSha256,sha256(f.config.inputs.snapshot));
    assert.equal(state.inputs.exportedSnapshotSha256,null);
    assert.equal(JSON.stringify(f.config.evidence),old);
    assert.equal(state.analysis.recordedTimingLabel,'REOPENED_INPUTS_ORIGINAL_STATE_UNPROVEN');
    assert.equal(state.analysis.parasiticArtifactSha256,null);assert.equal(state.analysis.runtimeInventorySha256,null);
    assert.equal(state.routing.segmentsSha256,null);assert.equal(state.routing.referenceSha256,null);
    assert.equal(f.worker.status().originalStateEquivalent,false);
  }finally{await f.cleanup();}
});

for(const hash of [null,sha256('historical loaded database'),sha256('forged exported bytes')])test(`Phase 6D.2 missing or substituted exported hash never falls back ${hash}`,async()=>{
  const f=managedFixture();try{const source=f.base.base.source;
    source.state.inputs.loadedDatabaseSha256=sha256(f.config.inputs.snapshot);
    source.state.inputs.exportedSnapshotSha256=hash;
    assert.throws(()=>new ManagedEdaWorker({...f.config,evidence:f.base.base.resolve()}));
    assert.equal(f.transport.launch,undefined);
  }finally{await f.cleanup();}
});

test('Phase 6D.2 mismatched snapshot bytes fail before a transport factory is reached',async()=>{
  const f=managedFixture();let factories=0;
  try{assert.throws(()=>new ManagedEdaWorker({...f.config,inputs:{...f.config.inputs,snapshot:Buffer.from('wrong snapshot')},
    transportFactory:()=>{factories++;return f.transport;}}));assert.equal(factories,0);}
  finally{await f.cleanup();}
});

test('Phase 6D.2 caller-selected hash authority and original-equivalence flags are refused',async()=>{
  const f=managedFixture();try{for(const extra of [{snapshotSha256:sha256(f.config.inputs.snapshot)},
    {hashRole:'loadedDatabaseSha256'},{context:LOCAL_PHASE4_REGISTRATION.context},{ownerAlias:owner},
    {originalStateEquivalent:true},{analysisBasis:'ORIGINAL_AUTHORITATIVE'}])assert.throws(()=>new ManagedEdaWorker({...f.config,...extra}));
  }finally{await f.cleanup();}
});

test('Phase 6D.2 exported identity cannot replace loaded identity in historical analysis comparison',()=>{
  const f=captureFixture(),s=f.source.state;
  s.inputs.exportedSnapshotSha256=sha256('different exported ODB');
  const left=f.resolve();s.inputs.loadedDatabaseSha256=s.inputs.exportedSnapshotSha256;const right=f.resolve();
  const result=compareDiagnosticCaptures(left,right,'TIMING_VALUE_COMPARISON');
  assert.equal(result.status,'INCOMPATIBLE');assert.ok(result.reasons.includes('DIFFERENT_loadedDatabase'));
});

test('Phase 6D.2 same ODB bytes and endpoints cannot prove same analysis or original active arcs',()=>{
  assert.equal(compareDiagnosticCaptures(bundle,bundle,'ENDPOINT_IDENTITY').status,'COMPATIBLE');
  for(const claim of ['TIMING_VALUE_COMPARISON','ACTIVE_ARC_IDENTITY','ROUTING_MECHANISM'] as const)
    assert.notEqual(compareDiagnosticCaptures(bundle,bundle,claim).status,'COMPATIBLE');
  assert.equal(bundle.state.origin,'HISTORICAL_CAPTURE');assert.equal(bundle.execution,'ASSESSMENT_ONLY');
  assert.equal(bundle.causation,'unverified');
});

test('Phase 6D.2 legacy evidence remains byte-for-byte unchanged after constructor-only genuine preflight',()=>{
  const original=JSON.stringify(bundle);let factories=0,starts=0;
  const worker=new ManagedEdaWorker({reference:'genuine-preflight-only',evidence:bundle,
    inputs:{liberty:capture.bytes[a.liberty.file],snapshot:capture.bytes[a.snapshot.file],sdc:capture.bytes[a.sdc.file]},
    transportFactory:()=>{factories++;return {start:async()=>{starts++;throw new Error('No native execution');},request:async()=>{throw new Error('No execution');},
      health:()=>{throw new Error('No managed process');},terminate:async()=>{},close:async()=>{}};}});
  assert.equal(worker.status().phase,'CREATED');assert.equal(worker.status().originalStateEquivalent,false);
  assert.equal(factories,1);assert.equal(starts,0);assert.equal(JSON.stringify(bundle),original);assert.throws(()=>worker.registration());
});
