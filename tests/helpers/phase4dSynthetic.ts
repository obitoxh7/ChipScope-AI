import { canonical, sha256 } from '../../server/phase4Target';
import { compareTimingObservations, TIMING_COMPARISON_POLICY, type TimingComparisonRequest, type TimingObservation } from '../../src/lib/engineering/timingComparison';

/** Synthetic policy inputs only: never an authorization/native proof fixture. */
export function reseal(o: TimingObservation): TimingObservation {
  const { id: _id, ...data } = o;
  return { ...data, id: sha256(canonical(data)) };
}
export function observation(role: 'baseline' | 'candidate'): TimingObservation {
  const native = role === 'candidate';
  return reseal({ id: '', ref: role, origin: native ? 'NATIVE_EXECUTION' : 'CAPTURED_REPORT', sourceRunId: role,
    context: { ownerId:'owner',projectId:'project',workspaceId:'workspace',design:'chip',runId:role,stage:'global-route',corner:'TT',mode:'functional',scenario:'scenario' },
    engineeringContext: { ownerId:'capture-owner',projectId:'project',workspaceId:'capture-workspace',design:'chip',runId:role,stage:'global-route',corner:'TT',mode:'functional',scenario:'scenario' },
    implementationSha256:sha256(`implementation:${role}`),
    target:{startpoint:'launch/Q',startpointKind:'pin',endpoint:'capture/D',endpointKind:'pin',group:'clk'},queryPopulation:{kind:'ENDPOINT_WORST'},
    measurement:{quantity:'time',scope:'setup',pathDelay:'max',statistic:'minimum',value:-0.5332,unit:'ns',state:'observed'},
    analysis:{libertySha256:sha256('liberty'),sdcSha256:sha256('sdc'),rcSha256:sha256('rc'),imageId:`sha256:${sha256('image')}`,executableSha256:sha256('exe'),recipeId:sha256('recipe'),
      launch:{threads:1,noInit:true,noSettings:true},router:{adjustmentLayers:'met1-met5',adjustment:0.3,signalLayers:'met1-met5',clockLayers:'met1-met5',congestionIterations:1,allowCongestion:true},parasiticMethod:'global_routing'},
    verification:{pathIdentity:native ? 'ENDPOINT_TARGET_VERIFIED' : 'CAPTURED_ENDPOINT_EVIDENCE',timingState:native ? 'PARTIAL_STATE_RECONSTRUCTED' : 'ORIGINAL_CAPTURE',preparation:native ? 'NATIVE_PREREQUISITES_VERIFIED' : 'CAPTURE_SEQUENCE_VERIFIED'},
    provenance:{kind:native ? 'native-stdout' : 'captured-report',sourceRef:native ? 'execution:synthetic-id:stdout' : 'capture:synthetic:report',artifactSha256:sha256(`artifact:${role}`),registrationSha256:sha256(`registration:${role}`),reportSha256:sha256(`report:${role}`),
      sourceLineStart:native ? 127 : 27957,sourceLineEnd:native ? 252 : 28079,slackSourceLine:native ? 249 : 28079,parserVersion:'synthetic-policy-fixture-v1',
      ...(native ? {executionId:'synthetic-id',targetDigest:sha256('target'),commandSha256:sha256('command'),finishedAt:'2026-10-04T00:00:00.000Z'} : {})},
    evidenceRefs:[`synthetic:${role}`],limitations:['SYNTHETIC_POLICY_INPUT','HIDDEN_STATE_EQUIVALENCE_UNPROVEN'] });
}
export const request = (b = 'baseline', c = 'candidate', claim: TimingComparisonRequest['claim'] = 'SAME_ENDPOINT_REPORTED_SLACK'): TimingComparisonRequest => ({policy:TIMING_COMPARISON_POLICY,version:1,claim,baselineRef:b,candidateRef:c});
export function compare(b = observation('baseline'), c = observation('candidate'), claim: TimingComparisonRequest['claim'] = 'SAME_ENDPOINT_REPORTED_SLACK') {
  return compareTimingObservations(request(b.ref,c.ref,claim),{baseline:reseal(b),candidate:reseal(c)});
}
