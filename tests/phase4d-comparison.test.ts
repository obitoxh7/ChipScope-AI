import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256 } from '../server/phase4Target';
import { compareTimingObservations, type TimingComparisonResult, type TimingObservation } from '../src/lib/engineering/timingComparison';
import { compare, observation, request, reseal } from './helpers/phase4dSynthetic';

function refused(r: TimingComparisonResult, reason: string) {
  assert.equal(r.decision,'NOT_COMPARABLE'); assert.ok(r.reasons.includes(reason),r.reasons.join(','));
  assert.equal(Object.hasOwn(r,'deltaSlackNs'),false); assert.equal(Object.hasOwn(r,'unit'),false);
  assert.deepEqual(r.reasons,[...new Set(r.reasons)].sort());
}
test('Phase 4D endpoint claim permits partial replay and different winning startpoint without stronger claims', () => {
  const c = observation('candidate'); c.target.startpoint = 'different_launch/Q';
  const r = compare(undefined,c); assert.equal(r.decision,'COMPARABLE'); assert.equal(r.deltaSlackNs,0);
  assert.equal(r.candidate!.verification.pathIdentity,'ENDPOINT_TARGET_VERIFIED');
  assert.equal(r.candidate!.verification.timingState,'PARTIAL_STATE_RECONSTRUCTED'); assert.equal(r.causation,'unverified');
});
test('Phase 4D query populations must correspond, including restricted startpoint', () => {
  const b = observation('baseline'), c = observation('candidate');
  b.queryPopulation = {kind:'STARTPOINT_TO_ENDPOINT',startpoint:b.target.startpoint,startpointKind:b.target.startpointKind};
  refused(compare(b,c),'QUERY_POPULATION_MISMATCH');
  c.queryPopulation = structuredClone(b.queryPopulation); assert.equal(compare(b,c).decision,'COMPARABLE');
  c.target.startpoint = 'different/Q'; c.queryPopulation.startpoint = c.target.startpoint;
  refused(compare(b,c),'STARTPOINT_POPULATION_MISMATCH');
  c.queryPopulation.startpoint = b.target.startpoint; refused(compare(b,c),'CANDIDATE_QUERY_POPULATION_UNPROVEN');
});
test('Phase 4D exact-path claim fails with endpoint-only evidence and cannot be enabled by fabricated levels', () => {
  refused(compare(undefined,undefined,'SAME_EXACT_PATH_REPORTED_SLACK'),'ORIGINAL_PATH_IDENTITY_UNPROVEN');
  const b = observation('baseline'), c = observation('candidate');
  b.verification.pathIdentity = c.verification.pathIdentity = 'ORIGINAL_PATH_VERIFIED';
  refused(compare(b,c,'SAME_EXACT_PATH_REPORTED_SLACK'),'EXACT_PATH_COMPARISON_POLICY_UNSUPPORTED');
});
for (const axis of ['ownerId','projectId','workspaceId','design','stage','corner','mode','scenario'] as const) test(`Phase 4D same slack with incompatible ${axis} fails`, () => {
  const c = observation('candidate'); c.context[axis] = 'incompatible'; refused(compare(undefined,c),`${axis.toUpperCase()}_MISMATCH`);
});
test('Phase 4D missing and mixed context fail instead of trusting numerically equal slack', () => {
  const c = observation('candidate'); delete c.context.corner;
  refused(compare(undefined,c),'CANDIDATE_CONTEXT_INCOMPLETE_OR_MIXED');
  c.context.corner = 'TT'; c.sourceRunId = 'other-run'; refused(compare(undefined,c),'CANDIDATE_CONTEXT_INCOMPLETE_OR_MIXED');
  Object.assign(c,{context:undefined}); refused(compare(undefined,c),'CANDIDATE_CONTEXT_INCOMPLETE_OR_MIXED');
});
test('Phase 4D setup/max and hold/min scope cannot be combined', () => {
  const c = observation('candidate'); c.measurement.scope = 'hold'; c.measurement.pathDelay = 'min';
  refused(compare(undefined,c),'TIMING_SCOPE_OR_POPULATION_MISMATCH');
  c.measurement.pathDelay = 'max'; refused(compare(undefined,c),'CANDIDATE_MEASUREMENT_SEMANTICS_INVALID');
});
for (const [key,reason] of [['libertySha256','LIBERTY_MISMATCH'],['sdcSha256','SDC_MISMATCH'],['rcSha256','RC_CONFIGURATION_MISMATCH'],['executableSha256','TOOL_EXECUTABLE_MISMATCH'],['recipeId','ANALYSIS_RECIPE_MISMATCH']] as const) test(`Phase 4D same slack with changed ${key} fails`, () => {
  const c = observation('candidate'); c.analysis[key] = sha256('different'); refused(compare(undefined,c),reason);
});
test('Phase 4D immutable image, normalized launch and router semantics must match', () => {
  let c = observation('candidate'); c.analysis.imageId = `sha256:${sha256('other image')}`; refused(compare(undefined,c),'TOOL_IMAGE_MISMATCH');
  for (const change of [{threads:2},{noInit:false},{noSettings:false}]) {
    c = observation('candidate'); Object.assign(c.analysis.launch,change); refused(compare(undefined,c),'LAUNCH_SETTINGS_MISMATCH');
  }
  for (const change of [{adjustment:0.2},{adjustmentLayers:'met2-met5'},{signalLayers:'met2-met5'},{clockLayers:'met2-met5'},{congestionIterations:2},{allowCongestion:false}]) {
    c = observation('candidate'); Object.assign(c.analysis.router,change); refused(compare(undefined,c),'ROUTER_SETTINGS_MISMATCH');
  }
});
test('Phase 4D incompatible parasitic preparation and missing prerequisites fail', () => {
  const c = observation('candidate'); c.analysis.parasiticMethod = 'placement'; refused(compare(undefined,c),'PARASITIC_PREPARATION_MISMATCH');
  c.analysis.parasiticMethod = 'global_routing'; c.verification.preparation = 'UNVERIFIED'; refused(compare(undefined,c),'CANDIDATE_RECONSTRUCTION_PREREQUISITES_UNPROVEN');
  c.verification.preparation = 'NATIVE_PREREQUISITES_VERIFIED'; c.verification.timingState = 'RECONSTRUCTION_UNSUPPORTED';
  refused(compare(undefined,c),'CANDIDATE_RECONSTRUCTION_PREREQUISITES_UNPROVEN');
});
test('Phase 4D missing, wrong or ambiguous endpoint/group correspondence fails', () => {
  for (const [key,value,reason] of [['endpoint','different/D','ENDPOINT_CORRESPONDENCE_MISMATCH'],['endpointKind','port','ENDPOINT_CORRESPONDENCE_MISMATCH'],['endpoint','','CANDIDATE_TARGET_CORRESPONDENCE_MISSING'],['group','otherclk','PATH_GROUP_MISMATCH']] as const) {
    const c = observation('candidate'); c.target[key] = value; refused(compare(undefined,c),reason);
  }
  const c = observation('candidate'); c.verification.pathIdentity = 'UNVERIFIED'; refused(compare(undefined,c),'CANDIDATE_ENDPOINT_IDENTITY_UNPROVEN');
});
test('Phase 4D implementation, report, execution, line, time, run, command and target identities may differ', () => {
  const b = observation('baseline'), c = observation('candidate');
  c.implementationSha256 = sha256('changed-implementation'); c.provenance.reportSha256 = sha256('different-report');
  c.provenance.executionId = 'different-execution'; c.provenance.sourceRef = 'execution:different-execution:stdout';
  c.provenance.finishedAt = '2026-10-05T00:00:00.000Z'; c.provenance.sourceLineStart = 5; c.provenance.sourceLineEnd = 99; c.provenance.slackSourceLine = 97;
  c.provenance.commandSha256 = sha256('different-command'); c.provenance.targetDigest = sha256('different-target'); c.context.runId = c.sourceRunId = 'different-run';
  const r = compare(b,c); assert.equal(r.decision,'COMPARABLE'); assert.equal(r.deltaSlackNs,0);
  assert.equal(r.candidate!.implementationSha256,c.implementationSha256); assert.deepEqual(r.candidate!.provenance,c.provenance);
});
test('Phase 4D missing, conflicting and unsupported slack never becomes zero', () => {
  const c = observation('candidate'); c.measurement.value = null; refused(compare(undefined,c),'CANDIDATE_SLACK_MISSING');
  c.measurement.value = 0;
  for (const state of ['conflicting','unsupported'] as const) { c.measurement.state = state; refused(compare(undefined,c),'CANDIDATE_SLACK_EVIDENCE_UNSUPPORTED_OR_CONFLICTING'); }
});
test('Phase 4D NaN and signed Infinity are refused on either side', () => {
  for (const value of [NaN,Infinity,-Infinity]) for (const role of ['baseline','candidate'] as const) {
    const b = observation('baseline'), c = observation('candidate'); (role === 'baseline' ? b : c).measurement.value = value;
    refused(compare(b,c),`${role.toUpperCase()}_SLACK_NONFINITE`);
  }
});
test('Phase 4D canonical unit conversion preserves own measurement units and rejects unsupported units', () => {
  const c = observation('candidate'); c.measurement.value = -533.2; c.measurement.unit = 'ps';
  const r = compare(undefined,c); assert.equal(r.decision,'COMPARABLE'); assert.equal(r.deltaSlackNs,0); assert.equal(r.candidate!.measurement.unit,'ps');
  c.measurement.unit = 'cycles'; refused(compare(undefined,c),'CANDIDATE_UNIT_UNSUPPORTED');
});
test('Phase 4D conversion overflow, underflow and subtraction overflow fail closed', () => {
  const b = observation('baseline'), c = observation('candidate'); c.measurement.value = Number.MAX_VALUE; c.measurement.unit = 'us';
  refused(compare(b,c),'CANDIDATE_CANONICAL_SLACK_UNAVAILABLE');
  c.measurement.value = Number.MIN_VALUE; c.measurement.unit = 'ps'; refused(compare(b,c),'CANDIDATE_CANONICAL_SLACK_UNAVAILABLE');
  b.measurement.value = -Number.MAX_VALUE; c.measurement.value = Number.MAX_VALUE; c.measurement.unit = 'ns';
  refused(compare(b,c),'DELTA_NONFINITE');
});
test('Phase 4D ordered direction reverses delta and deterministic identity', () => {
  const b = observation('baseline'), c = observation('candidate'); b.measurement.value = -1; c.measurement.value = 2;
  const forward = compare(b,c), reverse = compare(c,b);
  assert.equal(forward.deltaSlackNs,3); assert.equal(reverse.deltaSlackNs,-3); assert.notEqual(forward.id,reverse.id);
  assert.equal(forward.id,compare(structuredClone(b),structuredClone(c)).id);
  const reordered = Object.fromEntries(Object.entries(c).reverse()) as unknown as TimingObservation;
  assert.equal(forward.id,compare(b,reordered).id);
  c.measurement.value = 3; assert.notEqual(forward.id,compare(b,c).id);
  assert.notEqual(forward.id,compare(b,c,'SAME_EXACT_PATH_REPORTED_SLACK').id);
});
test('Phase 4D exact zero and tiny nonzero arithmetic have no epsilon or judgment labels', () => {
  const b = observation('baseline'), c = observation('candidate'); b.measurement.value = 1; c.measurement.value = 1;
  assert.equal(compare(b,c).deltaSlackNs,0); c.measurement.value = 1 + Number.EPSILON;
  const r = compare(b,c); assert.equal(r.deltaSlackNs,Number.EPSILON);
  assert.doesNotMatch(JSON.stringify(r),/IMPROVED|REGRESSED|UNCHANGED/);
});
test('Phase 4D independent provenance is retained; stolen, missing and out-of-bound provenance fails', () => {
  const b = observation('baseline'), c = observation('candidate'), valid = compare(b,c);
  assert.notEqual(valid.baseline!.provenance.sourceRef,valid.candidate!.provenance.sourceRef);
  assert.notEqual(valid.baseline!.provenance.sourceLineStart,valid.candidate!.provenance.sourceLineStart);
  c.provenance = structuredClone(b.provenance); refused(compare(b,c),'CANDIDATE_PROVENANCE_INVALID');
  refused(compare(b,c),'PROVENANCE_TRANSPLANT_OR_OBSERVATION_ALIAS');
  Object.assign(c,{provenance:undefined}); refused(compare(b,c),'CANDIDATE_PROVENANCE_INVALID');
  c.provenance = observation('candidate').provenance; c.provenance.slackSourceLine = c.provenance.sourceLineEnd+1;
  refused(compare(b,c),'CANDIDATE_PROVENANCE_INVALID');
});
test('Phase 4D equal report evidence retains two observations and proves no hidden state, exact path or causality', () => {
  const b = observation('baseline'), c = observation('candidate'); c.provenance.reportSha256 = b.provenance.reportSha256;
  const r = compare(b,c); assert.equal(r.decision,'COMPARABLE'); assert.equal(r.reportEvidence!.byteEquivalent,true);
  assert.notEqual(r.baseline!.id,r.candidate!.id); assert.notEqual(r.baseline!.ref,r.candidate!.ref);
  assert.equal(r.causation,'unverified'); assert.ok(r.limitations.includes('HIDDEN_STATE_EQUIVALENCE_UNPROVEN')); assert.ok(r.limitations.includes('ORIGINAL_PATH_IDENTITY_UNPROVEN'));
  assert.doesNotMatch(JSON.stringify(r),/hiddenStateIdentical|originalPathVerified|EXACT_STATE_RECONSTRUCTED/);
  refused(compare(b,c,'SAME_EXACT_PATH_REPORTED_SLACK'),'ORIGINAL_PATH_IDENTITY_UNPROVEN');
  refused(compare(b,b),'DISTINCT_OBSERVATIONS_REQUIRED');
});
test('Phase 4D unavailable observations and malformed semantics produce deterministic refusal', () => {
  refused(compareTimingObservations(request(),{}),'BASELINE_OBSERVATION_MISSING');
  const c = observation('candidate'); Object.assign(c,{verification:undefined,evidenceRefs:undefined,limitations:undefined});
  refused(compare(undefined,c,'SAME_EXACT_PATH_REPORTED_SLACK'),'ORIGINAL_PATH_IDENTITY_UNPROVEN');
  const invalidRequest = {...request(),version:2} as unknown as ReturnType<typeof request>;
  refused(compareTimingObservations(invalidRequest,{baseline:reseal(observation('baseline')),candidate:reseal(observation('candidate'))}),'UNSUPPORTED_COMPARISON_POLICY');
});
