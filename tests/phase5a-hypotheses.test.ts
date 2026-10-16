import assert from 'node:assert/strict';
import test from 'node:test';
import { contextForAssertion } from '../src/lib/contextPolicy';
import { derivePathHypotheses, type HypothesisAssessment, type HypothesisInput } from '../src/lib/engineering/hypotheses';
import { compareRuns, buildGraph, buildTwin, deriveDecisions } from '../src/lib/engineering/evidence';
import { assess, hypothesisFixture, selectedPath } from './helpers/phase5Synthetic';

const routing = (a: HypothesisAssessment) => a.findings.find(f=>f.category === 'ROUTING_DETOUR_CONGESTION')!;
function refused(a: HypothesisAssessment, reason?: string) {
  assert.equal(routing(a).state,'UNSUPPORTED'); assert.equal(routing(a).confidence,'NONE');
  if (reason) assert.ok(a.reasons.includes(reason),a.reasons.join(','));
  assert.ok(a.findings.every(f=>f.state !== 'SUPPORTED_CANDIDATE' && f.causation === 'unverified'));
}
test('Phase 5A strongest valid result is supported co-location with inconclusive routing mechanism', () => {
  const a = assess(), r = routing(a); assert.deepEqual(a.reasons,[]); assert.equal(r.state,'INCONCLUSIVE');
  assert.equal(r.confidence,'LOW'); assert.equal(r.confidenceCeiling,'LOW'); assert.equal(r.triggerMetrics[0].value,-0.25);
  assert.equal(a.evidence.filter(e=>e.kind==='RELATIONSHIP').length,1);
  assert.ok(r.missingEvidence.includes('VALIDATED_DATA_CELL_NET_DELAY_DECOMPOSITION')); assert.ok(r.missingEvidence.includes('ROUTED_NET_DETOUR_REFERENCE'));
  const ids = new Set(a.evidence.map(e=>e.id));
  for (const e of a.evidence) for (const id of e.sourceEvidenceIds) assert.ok(ids.has(id));
  for (const f of a.findings) for (const id of [...f.supportingEvidence,...f.contradictingEvidence,...f.triggerMetrics.map(m=>m.evidenceId)]) assert.ok(ids.has(id));
  assert.ok(a.evidence.every(e=>e.provenance.length && e.provenance.every(p=>p.lineStart>0 && p.lineEnd>=p.lineStart)));
});
test('Phase 5A missing timing cannot turn overlap into a diagnosis', () => {
  const f = hypothesisFixture(); delete selectedPath(f).provenance!.canonicalSlack;
  const a = assess(f); refused(a,'SLACK_MISSING_UNSUPPORTED_OR_CONFLICTING'); assert.equal(a.evidence.length,0);
});
test('Phase 5A negative slack without observed spatial evidence cannot become a congestion diagnosis', () => {
  for (const key of ['placement','congestion'] as const) { const f = hypothesisFixture(); delete f[key]; const a = assess(f); refused(a); assert.ok(a.evidence.some(e=>e.kind==='DERIVED_RESULT')); assert.equal(a.evidence.some(e=>e.kind==='RELATIONSHIP'),false); }
});
for (const axis of ['ownerId','projectId','workspaceId','design','runId','stage','corner','mode','scenario'] as const) test(`Phase 5A incompatible ${axis} is rejected before association`, () => {
  const f = hypothesisFixture(); f.congestion!.context = contextForAssertion({...f.run.context,[axis]:'other'}); refused(assess(f),'SPATIAL_CONTEXT_MISMATCH');
});
test('Phase 5A incomplete context and mixed source run fail closed', () => {
  const f = hypothesisFixture(); delete f.run.context.scenario; refused(assess(f),'INCOMPLETE_CONTEXT');
  const mixed = hypothesisFixture(); mixed.run.reports[0].runId = 'unrelated-run'; refused(assess(mixed),'MIXED_REPORT_CONTEXT');
});
test('Phase 5A unsupported units and NaN/Infinity cannot become known path slack', () => {
  const badUnit = hypothesisFixture(); selectedPath(badUnit).provenance!.originalSlack!.unit = 'cycles'; refused(assess(badUnit),'SLACK_MISSING_UNSUPPORTED_OR_CONFLICTING');
  for (const value of [NaN,Infinity,-Infinity]) { const f = hypothesisFixture(); selectedPath(f).provenance!.canonicalSlack!.value = value; refused(assess(f),'SLACK_MISSING_UNSUPPORTED_OR_CONFLICTING'); }
  const row = hypothesisFixture(); selectedPath(row).pathElements![0].incr = Infinity; refused(assess(row),'PATH_ELEMENTS_UNAVAILABLE_OR_INVALID');
});
test('Phase 5A invalid spatial units, nonfinite points and malformed boxes fail closed', () => {
  const f = hypothesisFixture(); f.placement!.unitsPerMicron = 0; refused(assess(f),'PLACEMENT_UNITS_OR_PROVENANCE_INVALID');
  const point = hypothesisFixture(); point.placement!.placements[1].locationMicrons = [NaN,3.5]; refused(assess(point),'PLACEMENT_UNITS_OR_PROVENANCE_INVALID');
  const box = hypothesisFixture(); box.congestion!.hotspots[0].bboxMicrons = [2,3,Infinity,5]; refused(assess(box),'HOTSPOT_UNITS_OR_PROVENANCE_INVALID');
});
test('Phase 5A positive reported slack contradicts the negative setup trigger without inventing zero', () => {
  const f = hypothesisFixture(), p = selectedPath(f); p.slack = '0.25ns'; p.status = 'MET'; p.provenance!.canonicalSlack!.value = p.provenance!.originalSlack!.value = 0.25;
  const a = assess(f); refused(a); assert.equal(routing(a).contradictingEvidence.length,1); assert.equal(routing(a).triggerMetrics[0].value,0.25);
});
test('Phase 5A bogus legacy delay totals cannot create a detour ratio or upgrade routing hypothesis', () => {
  const f = hypothesisFixture(), p = selectedPath(f); p.cellDelay = 0; p.netDelay = 1000; p.dataPathDelay = 1000;
  const a = assess(f); assert.equal(routing(a).state,'INCONCLUSIVE'); assert.doesNotMatch(JSON.stringify(a),/net_delay_ratio|"state":"VERIFIED_CAUSE"/);
  assert.ok(routing(a).missingEvidence.includes('VALIDATED_DATA_CELL_NET_DELAY_DECOMPOSITION'));
});
test('Phase 5A optional slew/fanout metadata is not a validated driver/limit contract', () => {
  const f = hypothesisFixture(), p = selectedPath(f); p.transition = 999; p.fanout = 999; p.capacitance = 999;
  p.pathElements![0].transition = 999; p.pathElements![0].fanout = 999;
  const a = assess(f), driver = a.findings.find(x=>x.category==='DRIVER_SLEW_HIGH_FANOUT')!;
  assert.equal(driver.state,'UNSUPPORTED'); assert.equal(driver.supportingEvidence.length,0); assert.equal(driver.confidence,'NONE');
  assert.ok(driver.missingEvidence.includes('COMPATIBLE_TRANSITION_LIMIT')); assert.ok(driver.missingEvidence.includes('VALIDATED_PATH_FANOUT'));
});
test('Phase 5A clock latency difference without clock roles and reference is unsupported', () => {
  const f = hypothesisFixture(), p = selectedPath(f); p.launchClock = 'clk'; p.captureClock = 'virtual'; p.clockLatency = 3; p.clockSkew = 2;
  const clock = assess(f).findings.find(x=>x.category==='CLOCK_SKEW_ANOMALY')!;
  assert.equal(clock.state,'UNSUPPORTED'); assert.equal(clock.supportingEvidence.length,0); assert.ok(clock.missingEvidence.includes('DEFENSIBLE_CLOCK_SKEW_REFERENCE'));
});
test('Phase 5A another path cannot lend placement or timing evidence to the selection', () => {
  const f = hypothesisFixture(); f.selection.timingPathId = 'another-path'; refused(assess(f),'PATH_REFERENCE_MISSING_OR_AMBIGUOUS');
  const unknown = hypothesisFixture(); selectedPath(unknown).pathElements = [{pin:'unrelated/Y',type:'GENERIC',incr:0,path:0}]; refused(assess(unknown),'PATH_SPATIAL_ASSOCIATION_UNPROVEN');
});
test('Phase 5A conflicting display, original slack, status and setup summary refuse classification', () => {
  const f = hypothesisFixture(); selectedPath(f).slack = '-10ns'; refused(assess(f),'SLACK_MISSING_UNSUPPORTED_OR_CONFLICTING');
  const status = hypothesisFixture(); selectedPath(status).status = 'MET'; refused(assess(status),'SLACK_STATUS_CONFLICT');
  const summary = hypothesisFixture(), r = summary.run.reports[0], wns = r.observations!.find(o=>o.metric==='wns')!;
  r.observations!.push({...structuredClone(wns),value:-5,original:{...wns.original,value:-5}});
  refused(assess(summary),'CONFLICTING_SETUP_EVIDENCE');
});
test('Phase 5A missing timing and spatial provenance fail closed', () => {
  const f = hypothesisFixture(); delete selectedPath(f).provenance; refused(assess(f),'TIMING_PROVENANCE_UNAVAILABLE');
  const place = hypothesisFixture(); place.placement!.placements[0].provenance.excerpt = ''; refused(assess(place),'PLACEMENT_UNITS_OR_PROVENANCE_INVALID');
  const hotspot = hypothesisFixture(); hotspot.congestion!.hotspots[0].provenance.line = 0; refused(assess(hotspot),'HOTSPOT_UNITS_OR_PROVENANCE_INVALID');
});
test('Phase 5A stale, unknown and partial geometry never become current known evidence', () => {
  for (const freshness of ['STALE','UNKNOWN'] as const) { const f = hypothesisFixture(); f.freshness = freshness; refused(assess(f)); }
  for (const state of ['partial','rejected','unsupported'] as const) { const f = hypothesisFixture(); f.congestion!.state = state; refused(assess(f),'HOTSPOT_GEOMETRY_UNAVAILABLE_OR_PARTIAL'); }
});
test('Phase 5A duplicate reports, placements and hotspots cannot inflate confidence', () => {
  const report = hypothesisFixture(); report.run.reports.push(structuredClone(report.run.reports[0])); refused(assess(report),'REPORT_REFERENCE_MISSING_OR_AMBIGUOUS');
  const place = hypothesisFixture(); place.placement!.placements.push(structuredClone(place.placement!.placements[1])); refused(assess(place));
  const spot = hypothesisFixture(); spot.congestion!.hotspots.push(structuredClone(spot.congestion!.hotspots[0])); refused(assess(spot),'HOTSPOT_UNITS_OR_PROVENANCE_INVALID');
});
test('Phase 5A deterministic output, IDs and read-only recommendations are separate from actions', () => {
  const f = hypothesisFixture(), first = assess(f); assert.deepEqual(first,assess(structuredClone(f)));
  f.placement!.placements.reverse(); assert.deepEqual(first,assess(f));
  for (const finding of first.findings) { assert.equal(finding.kind,'HYPOTHESIS'); assert.equal(finding.suggestedInvestigation.kind,'RECOMMENDATION'); assert.equal(finding.suggestedInvestigation.risk,'read_only'); assert.equal(finding.suggestedInvestigation.executable,false); }
  assert.doesNotMatch(JSON.stringify(first),/"state":"VERIFIED_CAUSE"|hiddenStateIdentical|originalPathVerified|report_checks|repair_design|resize|buffering/);
  assert.ok(first.findings.every(x=>x.confidence !== ('HIGH' as string) && x.causation==='unverified'));
});
test('Phase 5A assessment does not mutate frozen run, graph, twin, decisions or comparison semantics', () => {
  const f = hypothesisFixture(), copy = structuredClone(f), before = {graph:buildGraph(f.run),twin:buildTwin(f.run),decisions:deriveDecisions(buildTwin(f.run))};
  derivePathHypotheses(f); assert.deepEqual(f,copy);
  assert.deepEqual({graph:buildGraph(f.run),twin:buildTwin(f.run),decisions:deriveDecisions(buildTwin(f.run))},before);
  assert.throws(()=>compareRuns(f.run,f.run),/distinct/);
});
