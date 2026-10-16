import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveInvestigationPlan, INVESTIGATION_POLICY, type InvestigationPlan } from '../src/lib/engineering/investigation';
import { derivePathHypotheses } from '../src/lib/engineering/hypotheses';
import { buildGraph, buildTwin, deriveDecisions } from '../src/lib/engineering/evidence';
import { executeAction, proposeAction } from '../src/lib/engineering/workflow';
import type { EvidenceDecision, WorkflowAction } from '../src/lib/engineering/model';
import { contextForAssertion } from '../src/lib/contextPolicy';
import { diagnosticFixture } from './helpers/phase5bSynthetic';
import { hypothesisFixture, selectedPath } from './helpers/phase5Synthetic';

const preview = () => {const f=diagnosticFixture();return {f,plan:deriveInvestigationPlan(f.input)};};
function blocked(plan:InvestigationPlan) {assert.equal(plan.state,'BLOCKED_EVIDENCE');assert.equal(plan.previews.length,0);assert.equal(plan.observedProblem,null);assert.ok(plan.reasons.length>0);}
test('Phase 5C wraps existing selected-path hypotheses and preserves their complete authoritative assessment',()=>{
  const {f,plan}=preview();assert.equal(plan.state,'PREVIEW_AVAILABLE',plan.reasons.join(','));assert.equal(plan.policy,INVESTIGATION_POLICY);
  assert.equal(plan.previews.length,3);assert.deepEqual(plan.assessment,derivePathHypotheses(f.input));
  assert.equal(plan.observedProblem!.measurement.value,-250);assert.equal(plan.observedProblem!.measurement.unit,'ns');
  assert.equal(plan.subject!.timingPathId,f.input.selection.timingPathId);assert.equal(plan.subject!.endpoint,'out[2]');
  for(const p of plan.previews) {
    const h=plan.assessment!.findings.find(h=>h.id===p.hypothesisId)!;
    assert.deepEqual(p.supportingEvidence,h.supportingEvidence);assert.deepEqual(p.contradictingEvidence,h.contradictingEvidence);assert.deepEqual(p.missingEvidence,h.missingEvidence);
    assert.equal(p.hypothesisState,h.state);assert.equal(p.confidence,h.confidence);assert.equal(p.confidenceCeiling,h.confidenceCeiling);
    assert.equal(p.investigation.intent,h.suggestedInvestigation.intent);
    assert.ok(h.suggestedInvestigation.prerequisites.every(r=>p.prerequisites.includes(r)));
  }
});
test('Phase 5C all supporting, contradicting and diagnostic references close over existing provenance-bearing evidence',()=>{
  const {plan}=preview(), evidence=new Map(plan.assessment!.evidence.map(e=>[e.id,e]));
  for(const p of plan.previews) for(const id of p.evidenceIds) {assert.ok(evidence.has(id));assert.ok(evidence.get(id)!.provenance.length);}
  assert.ok(evidence.has(plan.observedProblem!.factEvidenceId));assert.ok(evidence.has(plan.observedProblem!.conditionEvidenceId));
  assert.equal(plan.previews[0].hypothesisCategory,'ROUTING_DETOUR_CONGESTION');
  assert.ok(plan.previews[0].supportingEvidence.some(id=>evidence.get(id)!.kind==='RELATIONSHIP'));
});
test('Phase 5C priority follows bound relationship then deterministic category tie-breaking',()=>{
  const {plan}=preview();assert.deepEqual(plan.previews.map(p=>p.hypothesisCategory),['ROUTING_DETOUR_CONGESTION','CLOCK_SKEW_ANOMALY','DRIVER_SLEW_HIGH_FANOUT']);
  assert.deepEqual(plan.previews.map(p=>p.priority.order),[1,2,3]);
  assert.equal(plan.previews[0].priority.basis,'BOUND_RELATIONSHIP_CANDIDATE');
  assert.ok(plan.previews.slice(1).every(p=>p.priority.basis==='MISSING_CLASSIFICATION_EVIDENCE'));
  assert.ok(plan.previews.every(p=>p.priority.tieBreak===p.hypothesisCategory));
});
test('Phase 5C positive selected slack makes no mechanism preview and retains contradicting evidence',()=>{
  const f=hypothesisFixture(), p=selectedPath(f);p.slack='0.25ns';p.status='MET';p.provenance!.canonicalSlack!.value=p.provenance!.originalSlack!.value=.25;
  const plan=deriveInvestigationPlan(f);assert.equal(plan.state,'NO_OBSERVED_PROBLEM');assert.equal(plan.previews.length,0);assert.equal(plan.observedProblem,null);
  const h=plan.assessment!.findings.find(h=>h.category==='ROUTING_DETOUR_CONGESTION')!;assert.equal(h.contradictingEvidence.length,1);
  assert.ok(plan.assessment!.evidence.some(e=>e.id===h.contradictingEvidence[0] && e.measurement!.value===.25));
});
test('Phase 5C observed zero slack is not an observed timing violation',()=>{
  const f=hypothesisFixture(), p=selectedPath(f);p.slack='0ns';p.status='MET';p.provenance!.canonicalSlack!.value=p.provenance!.originalSlack!.value=0;
  const plan=deriveInvestigationPlan(f);assert.equal(plan.state,'NO_OBSERVED_PROBLEM');assert.equal(plan.previews.length,0);
});
test('Phase 5C missing problem measurement is blocked rather than filled with zero',()=>{
  const f=diagnosticFixture();delete selectedPath(f.input).provenance!.canonicalSlack;
  const plan=deriveInvestigationPlan(f.input);blocked(plan);assert.ok(plan.reasons.includes('SLACK_MISSING_UNSUPPORTED_OR_CONFLICTING'));
});
for(const axis of ['ownerId','projectId','workspaceId','design','runId','stage','corner','mode','scenario'] as const) test(`Phase 5C refuses cross-context ${axis} before preview`,()=>{
  const f=diagnosticFixture();f.input.congestion!.context=contextForAssertion({...f.input.run.context,[axis]:'other'});
  const plan=deriveInvestigationPlan(f.input);blocked(plan);assert.ok(plan.reasons.includes('SPATIAL_CONTEXT_MISMATCH'));
  const g=diagnosticFixture();g.diagnostics.measurements[0].context[axis]='other';blocked(deriveInvestigationPlan(g.input));
});
test('Phase 5C another selected path or report cannot borrow diagnostic or spatial evidence',()=>{
  for(const field of ['timingPathId','reportId'] as const) {const f=diagnosticFixture();f.input.selection[field]='other';blocked(deriveInvestigationPlan(f.input));}
  const g=diagnosticFixture();g.diagnostics.path.pathId='other';blocked(deriveInvestigationPlan(g.input));
});
test('Phase 5C wrong pin, net and clock associations block previews',()=>{
  for(const field of ['pin','net','clock'] as const) {const f=diagnosticFixture();f.diagnostics.measurements.find(m=>m.association[field])!.association[field]='other';blocked(deriveInvestigationPlan(f.input));}
});
test('Phase 5C stale/unknown parent freshness and stale diagnostic batches are blocked',()=>{
  for(const freshness of ['STALE','UNKNOWN'] as const) {const f=diagnosticFixture();f.input.freshness=freshness;blocked(deriveInvestigationPlan(f.input));}
  const g=diagnosticFixture();g.diagnostics.freshness='STALE';g.diagnostics.state='stale';blocked(deriveInvestigationPlan(g.input));
});
test('Phase 5C globally partial report and explicit unknown cells remain conservatively labelled',()=>{
  const {f,plan}=preview();assert.equal(f.diagnostics.state,'partial');assert.equal(plan.state,'PREVIEW_AVAILABLE');
  assert.deepEqual(plan.assessment!.diagnostics,f.diagnostics);
  const d=plan.previews.find(p=>p.hypothesisCategory==='DRIVER_SLEW_HIGH_FANOUT')!;
  assert.ok(d.unknownDiagnosticIds.length>0);const unknown=plan.assessment!.diagnostics!.measurements.filter(m=>d.unknownDiagnosticIds.includes(m.id));
  assert.ok(unknown.every(m=>m.state==='unknown' && m.value===null));assert.ok(unknown.every(m=>!d.evidenceIds.includes(m.id)));
  assert.equal(d.hypothesisState,'UNSUPPORTED');
});
test('Phase 5C partial spatial evidence blocks rather than implying known co-location',()=>{
  for(const key of ['placement','congestion'] as const) {const f=diagnosticFixture();f.input[key]!.state='partial';blocked(deriveInvestigationPlan(f.input));}
});
test('Phase 5C conflicting evidence retains both original values and run-level conflict references',()=>{
  const f=hypothesisFixture(), r=f.run.reports[0], w=r.observations!.find(o=>o.metric==='wns')!;
  r.observations!.push({...structuredClone(w),value:-5,original:{...w.original,value:-5}});
  const plan=deriveInvestigationPlan(f);blocked(plan);assert.ok(plan.reasons.includes('CONFLICTING_SETUP_EVIDENCE'));
  const conflict=plan.conflictingEvidence.find(m=>m.metric==='wns')!;assert.equal(conflict.state,'conflicting');assert.equal(conflict.value,null);
  assert.deepEqual(conflict.evidence.map(e=>e.value).sort(),[-.25,-5].sort());assert.ok(plan.runDecisionReferences.length>0);
  assert.ok(plan.runDecisionReferences.every(d=>d.scope==='RUN'));assert.deepEqual(plan.assessment,derivePathHypotheses(f));
});
test('Phase 5C duplicate sources cannot raise priority or confidence',()=>{
  const f=diagnosticFixture();f.diagnostics.measurements.push(structuredClone(f.diagnostics.measurements[0]));blocked(deriveInvestigationPlan(f.input));
  const g=diagnosticFixture();g.input.congestion!.hotspots.push(structuredClone(g.input.congestion!.hotspots[0]));blocked(deriveInvestigationPlan(g.input));
  const h=diagnosticFixture();h.input.run.reports.push(structuredClone(h.input.run.reports[0]));blocked(deriveInvestigationPlan(h.input));
});
for(const value of [NaN,Infinity,-Infinity]) test(`Phase 5C ${String(value)} cannot become a known problem, geometry or diagnostic value`,()=>{
  const f=diagnosticFixture();selectedPath(f.input).provenance!.canonicalSlack!.value=value;blocked(deriveInvestigationPlan(f.input));
  const g=diagnosticFixture();g.diagnostics.measurements[0].value=value;blocked(deriveInvestigationPlan(g.input));
  const h=diagnosticFixture();h.input.placement!.placements[0].locationMicrons=[value,0];blocked(deriveInvestigationPlan(h.input));
  const j=diagnosticFixture();j.diagnostics.measurements.find(m=>m.state==='unknown')!.value=value;blocked(deriveInvestigationPlan(j.input));
});
test('Phase 5C unit mismatch, invalid units and max/min mixing cannot justify a preview',()=>{
  const f=diagnosticFixture();f.diagnostics.measurements[0].unit='pF';blocked(deriveInvestigationPlan(f.input));
  const g=diagnosticFixture();g.diagnostics.unitSources.time!.unit='cycles';blocked(deriveInvestigationPlan(g.input));
  const h=diagnosticFixture();selectedPath(h.input).pathType='Hold';selectedPath(h.input).provenance!.timingScope='hold';blocked(deriveInvestigationPlan(h.input));
});
test('Phase 5C missing provenance and foreign clock roles/transition limits cannot become preview evidence',()=>{
  const f=diagnosticFixture();delete selectedPath(f.input).provenance;blocked(deriveInvestigationPlan(f.input));
  const g=diagnosticFixture();g.diagnostics.measurements.find(m=>m.association.clockRole==='launch')!.association.clockRole='capture';blocked(deriveInvestigationPlan(g.input));
  const h=diagnosticFixture();(h.diagnostics.measurements[0] as unknown as Record<string,unknown>).limit={pin:'other/P',value:0,unit:'ns'};blocked(deriveInvestigationPlan(h.input));
});
test('Phase 5C absent fanout and unsupported optional summaries cannot become observed high fanout',()=>{
  const {plan}=preview(), unknown=plan.assessment!.diagnostics!.measurements.find(m=>m.metric==='pin_fanout' && m.state==='unknown')!;
  const d=plan.previews.find(p=>p.hypothesisCategory==='DRIVER_SLEW_HIGH_FANOUT')!;
  assert.equal(unknown.value,null);assert.ok(d.unknownDiagnosticIds.includes(unknown.id));assert.ok(!d.evidenceIds.includes(unknown.id));assert.equal(d.confidence,'NONE');
  assert.ok(d.expectedDiscriminator.requiredEvidence.includes('DEFENSIBLE_FANOUT_REFERENCE'));
});
test('Phase 5C overlap remains a relationship and never grants causal or ECO authority',()=>{
  const {plan}=preview(), r=plan.previews[0];assert.equal(r.hypothesisState,'INCONCLUSIVE');assert.equal(r.confidence,'LOW');assert.equal(r.causation,'unverified');
  assert.ok(r.supportingEvidence.some(id=>plan.assessment!.evidence.find(e=>e.id===id)!.kind==='RELATIONSHIP'));
  assert.equal(r.expectedImpact,null);assert.ok(r.missingEvidence.includes('ROUTED_NET_DETOUR_REFERENCE'));
});
test('Phase 5C measured slew/fanout/capacitance without limits/reference remains unsupported',()=>{
  const {plan}=preview(), d=plan.previews.find(p=>p.hypothesisCategory==='DRIVER_SLEW_HIGH_FANOUT')!;
  assert.equal(d.hypothesisState,'UNSUPPORTED');assert.equal(d.confidence,'NONE');assert.equal(d.supportingEvidence.length,0);assert.ok(d.diagnosticEvidenceIds.length>0);
  assert.ok(d.missingEvidence.includes('COMPATIBLE_TRANSITION_LIMIT'));assert.ok(d.missingEvidence.includes('DEFENSIBLE_FANOUT_REFERENCE'));
  assert.ok(d.investigation.requestedEvidence.includes('VALIDATED_DATA_DRIVER_ROLE'));
});
test('Phase 5C clock latency, uncertainty and CRPR remain separate observations without anomaly',()=>{
  const {plan}=preview(), c=plan.previews.find(p=>p.hypothesisCategory==='CLOCK_SKEW_ANOMALY')!;
  const measurements=c.diagnosticEvidenceIds.map(id=>plan.assessment!.evidence.find(e=>e.id===id)!.diagnosticMeasurement!);
  assert.ok(measurements.some(m=>m.metric==='clock_network_latency' && m.value===10));
  assert.ok(measurements.some(m=>m.metric==='clock_uncertainty_adjustment' && m.value===-1));
  assert.ok(measurements.some(m=>m.metric==='clock_crpr_adjustment' && m.value===0));
  assert.equal(measurements.some(m=>m.metric==='explicit_clock_skew'),false);assert.equal(c.hypothesisState,'UNSUPPORTED');assert.equal(c.confidence,'NONE');
});
test('Phase 5C discriminator conditions request future compatible evidence without evaluating or observing it',()=>{
  const {plan}=preview();for(const p of plan.previews) {
    const d=p.expectedDiscriminator;assert.equal(d.kind,'CONDITIONAL_RESULT_CRITERIA');assert.equal(d.binding,'SAME_COMPLETE_CONTEXT_AND_SELECTED_IDENTITY');
    assert.ok(d.strengthen.predicate && d.weaken.predicate);assert.notEqual(d.strengthen.predicate,d.weaken.predicate);
    assert.equal(d.otherwise.predicate,'MISSING_PARTIAL_CONFLICTING_STALE_OR_INCOMPATIBLE');assert.equal(d.evaluatesFutureResults,false);assert.equal(d.changesHypothesisAutomatically,false);
    assert.ok(p.missingEvidence.every(m=>d.requiredEvidence.includes(m)));
  }
});
test('Phase 5C recommendations cannot be proposed or executed as frozen workflow actions',async()=>{
  const {f,plan}=preview();for(const p of plan.previews) {
    assert.equal(p.actionClass,'READ_ONLY_DIAGNOSTIC');assert.equal(p.executionState,'PREVIEW_ONLY');assert.equal(p.executable,false);assert.equal(p.investigation.executable,false);assert.equal(p.expectedImpact,null);
    assert.throws(()=>proposeAction(f.input.run,p as unknown as EvidenceDecision),/Decision does not belong/);
    await assert.rejects(executeAction(p as unknown as WorkflowAction,f.input.run),/Only approved/);
  }
});
test('Phase 5C preview has no executable Tcl, broker operation, approval or numeric ECO impact fields',()=>{
  const {plan}=preview();for(const p of plan.previews) {
    for(const key of ['command','tcl','script','operation','approvalId','receipt','action','state']) assert.equal(Object.hasOwn(p,key),false);
    assert.ok(p.forbiddenClaims.includes('EXECUTABLE_TCL'));assert.ok(p.forbiddenClaims.includes('NUMERIC_ECO_IMPROVEMENT'));
    assert.equal(p.expectedImpact,null);assert.doesNotMatch(JSON.stringify(p.investigation),/report_checks|repair_design|resize_cell|insert_buffer|set_clock|exec\s|puts\s/);
  }
});
for(const extra of [{assessment:{state:'SUPPORTED_CANDIDATE'}},{expectedImpact:1.5},{confidence:92},{command:'repair_design'},{approved:true},{llmExplanation:'Congestion is the verified root cause'}]) test(`Phase 5C internal wrapper rejects forged ${Object.keys(extra)[0]}`,()=>{
  const f=diagnosticFixture();const plan=deriveInvestigationPlan({...f.input,...extra});blocked(plan);assert.ok(plan.reasons.includes('CALLER_METADATA_REFUSED'));
});
test('Phase 5C legacy optional totals and explanation fields have no mechanism authority',()=>{
  const f=diagnosticFixture(), p=selectedPath(f.input);p.fanout=999;p.transition=999;p.clockSkew=999;p.netDelay=999;p.cellDelay=0;
  const plan=deriveInvestigationPlan(f.input);assert.equal(plan.state,'PREVIEW_AVAILABLE');assert.ok(plan.previews.every(p=>p.hypothesisState!=='SUPPORTED_CANDIDATE' && p.expectedImpact===null));
});
test('Phase 5C stable IDs/order, no mutation and frozen twin/graph/decision/hypothesis semantics',()=>{
  const {f,plan}=preview(), original=structuredClone(f.input), before={twin:buildTwin(f.input.run),graph:buildGraph(f.input.run),decisions:deriveDecisions(buildTwin(f.input.run)),hypotheses:derivePathHypotheses(f.input)};
  assert.deepEqual(plan,deriveInvestigationPlan(structuredClone(f.input)));assert.deepEqual(f.input,original);
  f.input.placement!.placements.reverse();assert.deepEqual(plan,deriveInvestigationPlan(f.input));
  assert.deepEqual({twin:buildTwin(f.input.run),graph:buildGraph(f.input.run),decisions:deriveDecisions(buildTwin(f.input.run)),hypotheses:derivePathHypotheses(f.input)},before);
  const g=hypothesisFixture();g.run.createdAt='2026-10-05T10:00:00.000Z';const first=deriveInvestigationPlan(g);g.run.createdAt='2026-10-05T11:00:00.000Z';assert.deepEqual(first,deriveInvestigationPlan(g));
});
