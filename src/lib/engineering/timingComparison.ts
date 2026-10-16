import { contextForAssertion, contextsComparable } from '../contextPolicy';
import { canonicalNumber, normalizeEngineeringQuantity, qualifiedMeasurementKey } from '../evidenceContract';
import { entityId, type RunContext } from './model';
import type { IdentityLevel } from '../../../server/phase4PathIdentity';

export const TIMING_COMPARISON_POLICY = 'TIMING_COMPARISON_V1' as const;
export const TIMING_COMPARISON_VERSION = 1 as const;
export const TIMING_CLAIMS = ['SAME_ENDPOINT_REPORTED_SLACK','SAME_EXACT_PATH_REPORTED_SLACK'] as const;
export type TimingClaim = typeof TIMING_CLAIMS[number];
export type QueryPopulation = { kind: 'ENDPOINT_WORST' } | { kind: 'STARTPOINT_TO_ENDPOINT'; startpoint: string; startpointKind: string };
export interface TimingAnalysisConditions {
  libertySha256: string; sdcSha256: string; rcSha256: string;
  imageId: string; executableSha256: string; recipeId: string;
  launch: { threads: number; noInit: boolean; noSettings: boolean };
 router: {
  adjustmentLayers: string;
  adjustment: number;
  signalLayers: string;
  clockLayers: string;
  congestionIterations: number;
  allowCongestion: boolean;
};
  parasiticMethod: string;
}
export interface TimingObservation {
  /** Content-bound identity created by the trusted resolver, not an approval. */
  id: string;
  ref: string;
  origin: 'CAPTURED_REPORT' | 'NATIVE_EXECUTION';
  sourceRunId: string;
  context: RunContext;
  engineeringContext: RunContext;
  implementationSha256: string;
  target: { startpoint: string; startpointKind: string; endpoint: string; endpointKind: string; group: string };
  queryPopulation: QueryPopulation;
  measurement: { quantity: 'time'; scope: 'setup' | 'hold'; pathDelay: 'max' | 'min'; statistic: 'minimum'; value: number | null; unit: string; state: 'observed' | 'conflicting' | 'unsupported' };
  analysis: TimingAnalysisConditions;
  verification: { pathIdentity: IdentityLevel | 'CAPTURED_ENDPOINT_EVIDENCE' | 'UNVERIFIED'; timingState: 'ORIGINAL_CAPTURE' | 'PARTIAL_STATE_RECONSTRUCTED' | 'RECONSTRUCTION_UNSUPPORTED'; preparation: 'CAPTURE_SEQUENCE_VERIFIED' | 'NATIVE_PREREQUISITES_VERIFIED' | 'UNVERIFIED' };
  provenance: { kind: 'captured-report' | 'native-stdout'; sourceRef: string; artifactSha256: string; registrationSha256: string; reportSha256: string; sourceLineStart: number; sourceLineEnd: number; slackSourceLine: number; parserVersion: string; executionId?: string; targetDigest?: string; commandSha256?: string; finishedAt?: string };
  evidenceRefs: string[];
  limitations: string[];
}
export interface TimingComparisonRequest { policy: typeof TIMING_COMPARISON_POLICY; version: 1; claim: TimingClaim; baselineRef: string; candidateRef: string }
export interface TimingComparisonResult {
  id: string; policy: typeof TIMING_COMPARISON_POLICY; version: 1; claim: string;
  baselineRef: string; candidateRef: string;
  decision: 'COMPARABLE' | 'NOT_COMPARABLE'; reasons: string[];
  baseline?: TimingObservation; candidate?: TimingObservation;
  baselineSlackNs?: number; candidateSlackNs?: number; deltaSlackNs?: number; unit?: 'ns';
  reportEvidence?: { baselineSha256: string; candidateSha256: string; byteEquivalent: boolean };
  limitations: string[];
  causation: 'unverified';
}
const LIMITATIONS = ['REPORTED_VALUES_ONLY','HIDDEN_STATE_EQUIVALENCE_UNPROVEN','ORIGINAL_PATH_IDENTITY_UNPROVEN','CAUSAL_ATTRIBUTION_UNVERIFIED'];
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const present = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 512 && !/[\x00-\x1f\x7f]/.test(v);
const measurementKey = (o?: TimingObservation) => qualifiedMeasurementKey('reported_endpoint_slack','ns', { timingScope: o?.measurement?.scope, statistic: o?.measurement?.statistic, countBasis: 'endpoints' },'timing');

/** Pure policy over server-resolved observations. This is not an import or
 * authorization API: the server adapter alone accepts public references. */
export function compareTimingObservations(request: TimingComparisonRequest, resolved: { baseline?: TimingObservation; candidate?: TimingObservation; reasons?: string[] }): TimingComparisonResult {
  const { baseline: b, candidate: c } = resolved, reasons = new Set(resolved.reasons || []);
  if (request.policy !== TIMING_COMPARISON_POLICY || request.version !== 1) reasons.add('UNSUPPORTED_COMPARISON_POLICY');
  if (!TIMING_CLAIMS.includes(request.claim)) reasons.add('UNSUPPORTED_TIMING_CLAIM');
  const inspect = (o: TimingObservation | undefined, role: 'BASELINE' | 'CANDIDATE', ref: string) => {
    if (!o) { reasons.add(`${role}_OBSERVATION_MISSING`); return; }
    if (o.ref !== ref || !digest(o.id)) reasons.add(`${role}_OBSERVATION_REFERENCE_INVALID`);
    const context = contextForAssertion(o.context || {});
    if (!context.complete || o.sourceRunId !== o.context?.runId) reasons.add(`${role}_CONTEXT_INCOMPLETE_OR_MIXED`);
    if (!present(o.implementationSha256) || !digest(o.implementationSha256)) reasons.add(`${role}_IMPLEMENTATION_PROVENANCE_MISSING`);
    const p = o.provenance;
    if (!p || !digest(p.artifactSha256) || !digest(p.registrationSha256) || !digest(p.reportSha256) || !present(p.sourceRef) || !present(p.parserVersion)
      || ![p.sourceLineStart,p.sourceLineEnd,p.slackSourceLine].every(Number.isSafeInteger)
      || p.sourceLineStart < 1 || p.sourceLineEnd < p.sourceLineStart || p.slackSourceLine < p.sourceLineStart || p.slackSourceLine > p.sourceLineEnd
      || o.origin === 'CAPTURED_REPORT' && (p.kind !== 'captured-report' || p.executionId !== undefined)
      || o.origin === 'NATIVE_EXECUTION' && (p.kind !== 'native-stdout' || !present(p.executionId) || !p.sourceRef.includes(p.executionId) || !digest(p.targetDigest) || !digest(p.commandSha256) || !Number.isFinite(Date.parse(p.finishedAt || '')))
      || !['CAPTURED_REPORT','NATIVE_EXECUTION'].includes(o.origin)) reasons.add(`${role}_PROVENANCE_INVALID`);
    if (!o.target || !['startpoint','startpointKind','endpoint','endpointKind','group'].every(k => present(o.target[k as keyof TimingObservation['target']]))) reasons.add(`${role}_TARGET_CORRESPONDENCE_MISSING`);
    if (!o.queryPopulation || !['ENDPOINT_WORST','STARTPOINT_TO_ENDPOINT'].includes(o.queryPopulation.kind)
      || o.queryPopulation.kind === 'STARTPOINT_TO_ENDPOINT' && (o.queryPopulation.startpoint !== o.target?.startpoint || o.queryPopulation.startpointKind !== o.target?.startpointKind)) reasons.add(`${role}_QUERY_POPULATION_UNPROVEN`);
    const a = o.analysis;
    if (!a || ![a.libertySha256,a.sdcSha256,a.rcSha256,a.executableSha256,a.recipeId].every(digest)
      || !/^sha256:[a-f0-9]{64}$/.test(a.imageId || '') || !a.launch || !Number.isSafeInteger(a.launch.threads) || a.launch.threads < 1
      || typeof a.launch.noInit !== 'boolean' || typeof a.launch.noSettings !== 'boolean' || !a.router
      || !present(a.router.adjustmentLayers) || !Number.isFinite(a.router.adjustment) || !present(a.router.signalLayers) || !present(a.router.clockLayers)
      || !Number.isSafeInteger(a.router.congestionIterations) || a.router.congestionIterations < 1 || typeof a.router.allowCongestion !== 'boolean'
      || a.parasiticMethod !== 'global_routing') reasons.add(`${role}_ANALYSIS_CONDITIONS_UNPROVEN`);
    if (!o.verification || !['CAPTURED_ENDPOINT_EVIDENCE','ENDPOINT_TARGET_VERIFIED','ORIGINAL_PATH_VERIFIED'].includes(o.verification.pathIdentity)) reasons.add(`${role}_ENDPOINT_IDENTITY_UNPROVEN`);
    if (!o.verification || o.verification.preparation === 'UNVERIFIED' || o.verification.timingState === 'RECONSTRUCTION_UNSUPPORTED'
      || o.origin === 'NATIVE_EXECUTION' && (o.verification.preparation !== 'NATIVE_PREREQUISITES_VERIFIED' || o.verification.timingState !== 'PARTIAL_STATE_RECONSTRUCTED')
      || o.origin === 'CAPTURED_REPORT' && (o.verification.preparation !== 'CAPTURE_SEQUENCE_VERIFIED' || o.verification.timingState !== 'ORIGINAL_CAPTURE')) reasons.add(`${role}_RECONSTRUCTION_PREREQUISITES_UNPROVEN`);
    const m = o.measurement;
    if (!m || m.quantity !== 'time' || m.statistic !== 'minimum' || !(['setup','hold'].includes(m.scope)) || m.pathDelay !== (m.scope === 'setup' ? 'max' : 'min')) reasons.add(`${role}_MEASUREMENT_SEMANTICS_INVALID`);
    if (m?.state !== 'observed') reasons.add(`${role}_SLACK_EVIDENCE_UNSUPPORTED_OR_CONFLICTING`);
    if (typeof m?.value !== 'number') reasons.add(`${role}_SLACK_MISSING`);
    else if (!Number.isFinite(m.value)) reasons.add(`${role}_SLACK_NONFINITE`);
    if (!['ns','ps','us'].includes(m?.unit || '')) reasons.add(`${role}_UNIT_UNSUPPORTED`);
    if (!Array.isArray(o.evidenceRefs) || !o.evidenceRefs.length || !o.evidenceRefs.every(present) || !Array.isArray(o.limitations) || !o.limitations.every(present)) reasons.add(`${role}_EVIDENCE_REFERENCES_MISSING`);
  };
  inspect(b,'BASELINE',request.baselineRef); inspect(c,'CANDIDATE',request.candidateRef);
  if (b && c) {
    if (b.id === c.id || b.ref === c.ref) reasons.add('DISTINCT_OBSERVATIONS_REQUIRED');
    if (b.provenance?.sourceRef === c.provenance?.sourceRef) reasons.add('PROVENANCE_TRANSPLANT_OR_OBSERVATION_ALIAS');
    const bc = contextForAssertion(b.context || {}), cc = contextForAssertion(c.context || {});
    if (!contextsComparable(bc,cc,true)) {
      for (const key of ['ownerId','projectId','workspaceId','design','stage','corner','mode','scenario'] as const) if (bc.values[key].value !== cc.values[key].value) reasons.add(`${key.toUpperCase()}_MISMATCH`);
    }
    if (b.target?.endpoint !== c.target?.endpoint || b.target?.endpointKind !== c.target?.endpointKind) reasons.add('ENDPOINT_CORRESPONDENCE_MISMATCH');
    if (b.target?.group !== c.target?.group) reasons.add('PATH_GROUP_MISMATCH');
    if (measurementKey(b) !== measurementKey(c) || b.measurement?.pathDelay !== c.measurement?.pathDelay) reasons.add('TIMING_SCOPE_OR_POPULATION_MISMATCH');
    if (b.queryPopulation?.kind !== c.queryPopulation?.kind) reasons.add('QUERY_POPULATION_MISMATCH');
    if (b.queryPopulation?.kind === 'STARTPOINT_TO_ENDPOINT' && c.queryPopulation?.kind === 'STARTPOINT_TO_ENDPOINT'
      && (b.queryPopulation.startpoint !== c.queryPopulation.startpoint || b.queryPopulation.startpointKind !== c.queryPopulation.startpointKind)) reasons.add('STARTPOINT_POPULATION_MISMATCH');
    for (const [field,reason] of [['libertySha256','LIBERTY_MISMATCH'],['sdcSha256','SDC_MISMATCH'],['rcSha256','RC_CONFIGURATION_MISMATCH'],['imageId','TOOL_IMAGE_MISMATCH'],['executableSha256','TOOL_EXECUTABLE_MISMATCH'],['recipeId','ANALYSIS_RECIPE_MISMATCH'],['parasiticMethod','PARASITIC_PREPARATION_MISMATCH']] as const) if (b.analysis?.[field] !== c.analysis?.[field]) reasons.add(reason);
    const launch = (o: TimingObservation) => [o.analysis?.launch?.threads,o.analysis?.launch?.noInit,o.analysis?.launch?.noSettings];
    const router = (o: TimingObservation) => { const r = o.analysis?.router; return [r?.adjustmentLayers,r?.adjustment,r?.signalLayers,r?.clockLayers,r?.congestionIterations,r?.allowCongestion]; };
    if (JSON.stringify(launch(b)) !== JSON.stringify(launch(c))) reasons.add('LAUNCH_SETTINGS_MISMATCH');
    if (JSON.stringify(router(b)) !== JSON.stringify(router(c))) reasons.add('ROUTER_SETTINGS_MISMATCH');
  }
  if (request.claim === 'SAME_EXACT_PATH_REPORTED_SLACK') reasons.add(b?.verification?.pathIdentity !== 'ORIGINAL_PATH_VERIFIED' || c?.verification?.pathIdentity !== 'ORIGINAL_PATH_VERIFIED' ? 'ORIGINAL_PATH_IDENTITY_UNPROVEN' : 'EXACT_PATH_COMPARISON_POLICY_UNSUPPORTED');
  const normalize = (o?: TimingObservation) => o?.measurement && typeof o.measurement.value === 'number' && Number.isFinite(o.measurement.value) && ['ns','ps','us'].includes(o.measurement.unit)
    ? normalizeEngineeringQuantity(o.measurement.value,'ns',o.measurement.unit) : null;
  const bn = normalize(b), cn = normalize(c);
  if (b && !bn) reasons.add('BASELINE_CANONICAL_SLACK_UNAVAILABLE');
  if (c && !cn) reasons.add('CANDIDATE_CANONICAL_SLACK_UNAVAILABLE');
  // Only after every claim prerequisite succeeds may arithmetic occur.
  let deltaSlackNs: number | undefined;
  if (reasons.size === 0 && bn && cn) {
    const delta = cn.value - bn.value;
    if (!Number.isFinite(delta)) reasons.add('DELTA_NONFINITE');
    else deltaSlackNs = canonicalNumber(delta);
  }
  return { id: entityId(TIMING_COMPARISON_POLICY,'1',request.claim,b?.id || request.baselineRef,c?.id || request.candidateRef,measurementKey(b),measurementKey(c)),
    policy: TIMING_COMPARISON_POLICY, version: 1, claim: request.claim, baselineRef: request.baselineRef, candidateRef: request.candidateRef,
    decision: reasons.size ? 'NOT_COMPARABLE' : 'COMPARABLE', reasons: [...reasons].sort(),
    ...(b ? { baseline: structuredClone(b) } : {}), ...(c ? { candidate: structuredClone(c) } : {}),
    ...(bn ? { baselineSlackNs: bn.value } : {}), ...(cn ? { candidateSlackNs: cn.value } : {}),
    ...(deltaSlackNs !== undefined ? { deltaSlackNs, unit: 'ns' as const } : {}),
    ...(b && c && digest(b.provenance?.reportSha256) && digest(c.provenance?.reportSha256) ? { reportEvidence: { baselineSha256: b.provenance.reportSha256, candidateSha256: c.provenance.reportSha256, byteEquivalent: b.provenance.reportSha256 === c.provenance.reportSha256 } } : {}),
    limitations: [...new Set([...LIMITATIONS,...(Array.isArray(b?.limitations) ? b.limitations.filter(present) : []),...(Array.isArray(c?.limitations) ? c.limitations.filter(present) : [])])].sort(), causation: 'unverified' };
}
