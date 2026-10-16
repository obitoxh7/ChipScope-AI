import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { Phase5HypothesisEvidence, PHASE5_IBEX_REFERENCE } from '../server/phase5Evidence';
import { LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';
import { compareDiagnosticCaptures, readCapturedRaw } from '../server/diagnosticCapture';
import { sha256 } from '../server/phase4Target';
import type { CaptureClaim } from '../src/lib/engineering/captureContract';

const request={evidenceRef:PHASE5_IBEX_REFERENCE},owner=LOCAL_PHASE4_REGISTRATION.context.ownerId;
test('Phase 6B real historical Ibex assessment remains incomplete, raw-auditable and Phase 5 compatible',t=>{
  const r=new Phase5HypothesisEvidence().capturePreview(owner,request);
  assert.equal(r.state,'RESOLVED',r.reasons.join(','));const b=r.capture!,plan=r.preview!;
  assert.equal(b.state.origin,'HISTORICAL_CAPTURE');assert.equal(b.state.registrationSha256,LOCAL_PHASE4_REGISTRATION.manifestSha256);
  assert.equal(b.state.event.executedPlanVersion,null);assert.equal(b.state.analysis.runtimeInventorySha256,null);assert.equal(b.state.analysis.parasiticArtifactSha256,null);
  assert.equal(b.state.routing.segmentsSha256,null);assert.equal(b.state.routing.referenceSha256,null);
  assert.deepEqual(b.completeness.map(e=>[e.kind,e.status]),[
    ['TIMING_CHECK_IDENTITY','CAPTURED'],['ORDERED_PATH_OBSERVATIONS','PARTIAL'],['TIMING_SUMMARY','CAPTURED'],['UNIT_EVIDENCE','CAPTURED'],
    ['CLOCK_OBSERVATIONS','PARTIAL'],['ACTIVE_ARC_DELAY','UNSUPPORTED'],['ROUTING_REFERENCE','UNAVAILABLE'],
  ]);
  assert.equal(b.observations.slack!.value,-.5332);assert.equal(b.target.pathId,'report-66bffe769fccf4be:path:126');
  assert.equal(b.target.startpoint,'if_stage_i.instr_rdata_id_o[13]$_DFFE_PP_');assert.equal(b.target.endpoint,'instr_addr_o[3]');
  assert.deepEqual(b.observations.diagnostics,r.assessment!.diagnostics);
  assert.equal(r.assessment!.evidence.filter(e=>e.diagnosticMeasurement).length,282);
  assert.equal(r.assessment!.diagnostics!.measurements.filter(m=>m.state==='unknown').length,68);
  assert.deepEqual(plan.previews.map(p=>[p.hypothesisCategory,p.hypothesisState,p.confidence]),[
    ['ROUTING_DETOUR_CONGESTION','INCONCLUSIVE','LOW'],['CLOCK_SKEW_ANOMALY','UNSUPPORTED','NONE'],['DRIVER_SLEW_HIGH_FANOUT','UNSUPPORTED','NONE'],
  ]);
  assert.equal(compareDiagnosticCaptures(b,b,'ENDPOINT_IDENTITY').status,'COMPATIBLE');
  for(const claim of ['ORDERED_PATH_IDENTITY','ACTIVE_ARC_IDENTITY','TIMING_VALUE_COMPARISON','ROUTING_MECHANISM'] as CaptureClaim[])assert.notEqual(compareDiagnosticCaptures(b,b,claim).status,'COMPATIBLE');
  for(const a of b.artifacts){assert.equal(a.status,'VERIFIED');const raw=readCapturedRaw(owner,b,a.id);assert.equal(sha256(raw.bytes),a.sha256);assert.equal(a.stateIdentity,b.stateIdentity);}
  assert.equal(b.artifacts.length,4);assert.ok(r.captureGaps!.every(g=>!g.executable&&!g.approvedDiagnosticAvailable));
  assert.equal(r.captureGaps!.find(g=>g.gapCode==='ROUTED_NET_DETOUR_REFERENCE')!.disposition,'NEVER_CAPTURED');
  assert.equal(r.captureGaps!.find(g=>g.gapCode==='VALIDATED_DATA_CELL_NET_DELAY_DECOMPOSITION')!.disposition,'UNSUPPORTED_BY_VALIDATED_CAPABILITY');
  assert.ok(Object.isFrozen(b));assert.equal(b.channels.stderr,'UNAVAILABLE');
  t.diagnostic(JSON.stringify({historicalPhase6b:{state:b.state,completeness:b.completeness.map(e=>({kind:e.kind,status:e.status})),rawArtifactCount:4,
    reportedPins:b.observations.orderedPins.length,observed:282,unknown:68,slackNs:-.5332,dependentClaimsWithheld:b.dependentClaimsWithheld}}));
});
test('Phase 6B capture preview remains reference-only and cannot accept relabelled reopened evidence or commands',()=>{
  const resolver=new Phase5HypothesisEvidence();
  for(const extra of [{capture:{}},{origin:'AUTHORITATIVE_CAPTURE'},{state:{}},{completeness:[]},{diagnostics:{}},{raw:{}},
    {approved:true},{command:'repair_design'},{capturePlan:{}},{evidenceClass:'ACTIVE_ARC_DELAY'},{sourceRef:'phase6a-reopened'}]) {
    const r=resolver.capturePreview(owner,{...request,...extra});assert.deepEqual(r.reasons,['CALLER_METADATA_REFUSED']);assert.equal(r.capture,undefined);
  }
  assert.deepEqual(resolver.capturePreview('another-owner',request).reasons,['AUTHENTICATED_OWNER_MISMATCH']);
  assert.deepEqual(resolver.capturePreview(owner,{evidenceRef:'phase6a-reopened'}).reasons,['UNREGISTERED_EVIDENCE_REFERENCE']);
});
test('Phase 6B absent or changed registered historical artifacts cannot be filled from normalized capture metadata',()=>{
  const root=resolve(tmpdir()),temp=mkdtempSync(join(root,'chipscope-phase6b-'));
  try {
    const resolver=new Phase5HypothesisEvidence({...structuredClone(LOCAL_PHASE4_REGISTRATION),directory:temp});
    assert.deepEqual(resolver.capturePreview(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
    const name='openroad-phase2.provenance.json',original=readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory,name)),changed=Buffer.from(original);changed[0]^=1;
    writeFileSync(join(temp,name),changed);assert.deepEqual(resolver.capturePreview(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
    writeFileSync(join(temp,name),original);assert.deepEqual(resolver.capturePreview(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
  } finally {
    const contained=relative(root,resolve(temp));assert.ok(contained&&!contained.startsWith('..')&&!isAbsolute(contained));rmSync(temp,{recursive:true,force:true});
  }
});
