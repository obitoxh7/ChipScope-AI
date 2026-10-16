import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { Phase5HypothesisEvidence, PHASE5_IBEX_REFERENCE } from '../server/phase5Evidence';
import { LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';

const request={evidenceRef:PHASE5_IBEX_REFERENCE}, owner=LOCAL_PHASE4_REGISTRATION.context.ownerId;
test('Phase 5C real pinned Ibex yields three read-only previews with routing first and unchanged Phase 5A/5B evidence',t=>{
  const r=new Phase5HypothesisEvidence().preview(owner,request);assert.equal(r.state,'RESOLVED',r.reasons.join(','));
  const plan=r.preview!;assert.equal(plan.state,'PREVIEW_AVAILABLE',plan.reasons.join(','));assert.deepEqual(plan.reasons,[]);
  assert.deepEqual(plan.assessment,r.assessment);assert.equal(plan.observedProblem!.measurement.value,-.5332);assert.equal(plan.observedProblem!.measurement.unit,'ns');
  assert.equal(plan.subject!.startpoint,'if_stage_i.instr_rdata_id_o[13]$_DFFE_PP_');assert.equal(plan.subject!.endpoint,'instr_addr_o[3]');
  assert.equal(plan.subject!.timingPathId,'report-66bffe769fccf4be:path:126');assert.equal(plan.subject!.timingScope,'setup');
  assert.deepEqual(plan.previews.map(p=>[p.hypothesisCategory,p.hypothesisState,p.confidence]),[
    ['ROUTING_DETOUR_CONGESTION','INCONCLUSIVE','LOW'],['CLOCK_SKEW_ANOMALY','UNSUPPORTED','NONE'],['DRIVER_SLEW_HIGH_FANOUT','UNSUPPORTED','NONE']]);
  assert.equal(plan.previews[0].priority.basis,'BOUND_RELATIONSHIP_CANDIDATE');assert.deepEqual(plan.previews.map(p=>p.priority.order),[1,2,3]);
  const e=r.assessment!.evidence;assert.equal(e.filter(e=>e.diagnosticMeasurement).length,282);
  assert.equal(r.assessment!.diagnostics!.measurements.filter(m=>m.state==='unknown').length,68);
  const driver=plan.previews.find(p=>p.hypothesisCategory==='DRIVER_SLEW_HIGH_FANOUT')!, clocks=plan.previews.find(p=>p.hypothesisCategory==='CLOCK_SKEW_ANOMALY')!;
  const q=plan.subject!.startpoint+'/Q';const m=(metric:string,pin?:string)=>e.find(e=>e.diagnosticMeasurement?.metric===metric && (!pin || e.diagnosticMeasurement.association.pin===pin))!.diagnosticMeasurement!;
  assert.equal(m('pin_slew',q).value,.1274);assert.equal(m('pin_fanout',q).value,2);assert.equal(m('pin_capacitance',q).value,.0147);
  assert.equal(m('clock_source_latency').value,0);assert.equal(m('clock_network_latency').value,1.095);assert.equal(m('clock_crpr_adjustment').value,0);
  assert.equal(driver.unknownDiagnosticIds.length,68);assert.ok(driver.missingEvidence.includes('COMPATIBLE_TRANSITION_LIMIT'));assert.ok(driver.missingEvidence.includes('DEFENSIBLE_FANOUT_REFERENCE'));
  assert.ok(clocks.missingEvidence.includes('DEFENSIBLE_CLOCK_SKEW_REFERENCE'));
  assert.ok(plan.previews[0].supportingEvidence.some(id=>e.find(e=>e.id===id)!.kind==='RELATIONSHIP'));
  assert.ok(r.assessment!.findings.find(f=>f.category==='ROUTING_DETOUR_CONGESTION')!.relatedEntities.includes('_18070_'));
  assert.ok(r.assessment!.findings.find(f=>f.category==='ROUTING_DETOUR_CONGESTION')!.relatedEntities.includes('openroad-tr-line-17'));
  assert.ok(plan.previews.every(p=>p.actionClass==='READ_ONLY_DIAGNOSTIC' && p.executionState==='PREVIEW_ONLY' && !p.executable && p.expectedImpact===null && p.causation==='unverified'));
  assert.ok(plan.previews.every(p=>!p.expectedDiscriminator.evaluatesFutureResults && !p.expectedDiscriminator.changesHypothesisAutomatically));
  assert.equal(r.sourceArtifacts!.manifestSha256,LOCAL_PHASE4_REGISTRATION.manifestSha256);assert.ok(Object.isFrozen(plan));
  t.diagnostic(JSON.stringify({phase5cReal:{slackNs:plan.observedProblem!.measurement.value,pathId:plan.subject!.timingPathId,observed:282,unknown:68,
    orderedPreviews:plan.previews.map(p=>({category:p.hypothesisCategory,state:p.hypothesisState,confidence:p.confidence,actionClass:p.actionClass,executionState:p.executionState,expectedImpact:p.expectedImpact}))}}));
});
test('Phase 5C public preview rejects forged evidence, hypothesis, discriminator, confidence and execution metadata',()=>{
  const resolver=new Phase5HypothesisEvidence();
  for(const extra of [{assessment:{}},{preview:{}},{diagnostics:{}},{verified:true},{expectedImpact:.2},{confidence:92},{hypothesisState:'SUPPORTED_CANDIDATE'},
    {context:{corner:'other'}},{path:{endpoint:'other'}},{approved:true},{executionState:'approved'},{command:'repair_design'},
    {expectedDiscriminator:{strengthen:'already proven'}},{llmExplanation:'Fanout 2 proves a root cause'},{freshness:'CAPTURED_SNAPSHOT'}]) {
    const r=resolver.preview(owner,{...request,...extra});assert.equal(r.state,'UNAVAILABLE');assert.deepEqual(r.reasons,['CALLER_METADATA_REFUSED']);assert.equal(r.preview,undefined);
  }
  assert.deepEqual(resolver.preview('another-owner',request).reasons,['AUTHENTICATED_OWNER_MISMATCH']);
  assert.deepEqual(resolver.preview(owner,{evidenceRef:'another-path'}).reasons,['UNREGISTERED_EVIDENCE_REFERENCE']);
  assert.deepEqual(resolver.preview(owner,null).reasons,['CALLER_METADATA_REFUSED']);
});
test('Phase 5C absent/changed registered artifacts cannot be substituted by preview metadata',()=>{
  const root=resolve(tmpdir()), temp=mkdtempSync(join(root,'chipscope-phase5c-'));
  try {
    const registration={...structuredClone(LOCAL_PHASE4_REGISTRATION),directory:temp}, resolver=new Phase5HypothesisEvidence(registration);
    assert.deepEqual(resolver.preview(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
    const name='openroad-phase2.provenance.json', original=readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory,name)), changed=Buffer.from(original);changed[0]^=1;
    writeFileSync(join(temp,name),changed);assert.deepEqual(resolver.preview(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
    writeFileSync(join(temp,name),original);assert.deepEqual(resolver.preview(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
  } finally {const contained=relative(root,resolve(temp));assert.ok(contained && !contained.startsWith('..') && !isAbsolute(contained));rmSync(temp,{recursive:true,force:true});}
});
