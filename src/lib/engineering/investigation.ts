import { contextForAssertion } from '../contextPolicy';
import { buildTwin, deriveDecisions } from './evidence';
import { derivePathHypotheses, type HypothesisAssessment, type HypothesisCategory, type HypothesisFinding, type HypothesisInput } from './hypotheses';
import { entityId, type DiagnosticMetric, type EvidenceDecision, type RunContext, type TwinMetric } from './model';

export const INVESTIGATION_POLICY = 'PATH_INVESTIGATION_PREVIEW_V1' as const;
export interface InvestigationSubject {
  context: RunContext; contextKey: string; reportId: string; timingPathId: string; pathEntityId: string;
  startpoint: string; endpoint: string; group: string; timingScope: 'setup';
}
export interface ObservedInvestigationProblem {
  kind: 'DERIVED_RESULT'; condition: 'REPORTED_SETUP_SLACK_BELOW_ZERO';
  measurement: { metric: 'reported_path_slack'; value: number; unit: 'ns'; scope: 'setup' };
  factEvidenceId: string; conditionEvidenceId: string;
}
export type InvestigationPredicate = 'MATCHED_SELECTED_NET_ROUTE_AND_DELAY_BURDEN_PRESENT'|'MATCHED_SELECTED_NET_ROUTE_AND_DELAY_BURDEN_ABSENT'
  |'COMPATIBLE_DRIVER_LIMIT_AND_FANOUT_REFERENCE_CONDITIONS_PRESENT'|'COMPATIBLE_DRIVER_LIMIT_AND_FANOUT_REFERENCE_CONDITIONS_ABSENT'
  |'COMPATIBLE_SELECTED_PATH_CLOCK_REFERENCE_ANOMALY_PRESENT'|'COMPATIBLE_SELECTED_PATH_CLOCK_REFERENCE_ANOMALY_ABSENT';
export interface InvestigationDiscriminator {
  kind: 'CONDITIONAL_RESULT_CRITERIA'; binding: 'SAME_COMPLETE_CONTEXT_AND_SELECTED_IDENTITY';
  requiredEvidence: string[];
  strengthen: { predicate: InvestigationPredicate; description: string };
  weaken: { predicate: InvestigationPredicate; description: string };
  otherwise: { predicate: 'MISSING_PARTIAL_CONFLICTING_STALE_OR_INCOMPATIBLE'; description: string };
  evaluatesFutureResults: false; changesHypothesisAutomatically: false; causation: 'unverified';
}
/** Reuses the existing decision vocabulary, but deliberately cannot satisfy
 * EvidenceDecision/WorkflowAction: no action/approved state/tool command exists. */
export interface InvestigationPreview extends Pick<EvidenceDecision,'evidenceIds'|'prerequisites'|'rationale'|'expectedImpact'> {
  schemaVersion: 1; policy: typeof INVESTIGATION_POLICY; id: string; kind: 'RECOMMENDATION';
  subject: InvestigationSubject; observedProblem: ObservedInvestigationProblem;
  hypothesisId: string; hypothesisCategory: HypothesisCategory; hypothesisState: HypothesisFinding['state'];
  confidence: HypothesisFinding['confidence']; confidenceCeiling: HypothesisFinding['confidenceCeiling'];
  supportingEvidence: string[]; contradictingEvidence: string[]; missingEvidence: string[];
  diagnosticEvidenceIds: string[]; unknownDiagnosticIds: string[];
  investigation: HypothesisFinding['suggestedInvestigation'] & { requestedEvidence: string[]; description: string };
  expectedDiscriminator: InvestigationDiscriminator; limitations: string[];
  actionClass: 'READ_ONLY_DIAGNOSTIC'; executionState: 'PREVIEW_ONLY'; executable: false;
  priority: { order: number; basis: 'BOUND_RELATIONSHIP_CANDIDATE'|'MISSING_CLASSIFICATION_EVIDENCE'; tieBreak: HypothesisCategory };
  originatingRunDecisionIds: string[]; forbiddenClaims: string[]; causation: 'unverified';
}
export interface InvestigationPlan {
  schemaVersion: 1; policy: typeof INVESTIGATION_POLICY; id: string;
  state: 'PREVIEW_AVAILABLE'|'NO_OBSERVED_PROBLEM'|'BLOCKED_EVIDENCE';
  selection: HypothesisInput['selection']; subject: InvestigationSubject|null;
  observedProblem: ObservedInvestigationProblem|null; previews: InvestigationPreview[];
  /** Existing evidence/hypotheses retained even when a preview is blocked. */
  assessment: HypothesisAssessment|null; conflictingEvidence: TwinMetric[];
  runDecisionReferences: Array<{ id: string; scope: 'RUN'; evidenceIds: string[] }>;
  reasons: string[]; limitations: string[]; causation: 'unverified';
}
/** Identifier-only saved selection; neither indices nor caller facts are authority. */
export interface SavedInvestigationSelection {
  captureId: string; manifestSha256: string; reportId: string; timingPathId: string;
}
export interface SavedInvestigationBinding extends SavedInvestigationSelection {
  timingArtifactSha256: string; historicalReportId: string; historicalTimingPathId: string;
  sourceLineStart: number; sourceLineEnd: number;
}
export interface SavedInvestigationResult {
  schemaVersion: 1; status: 'RESOLVED'|'REJECTED'|'UNSUPPORTED'; code: string;
  binding?: SavedInvestigationBinding; preview?: InvestigationPlan;
}
const sorted = (values: string[]) => [...new Set(values)].sort();
const LIMITATIONS = ['DECISION_PREVIEW_IS_NOT_EXECUTION_AUTHORITY','CONDITIONAL_CRITERIA_ARE_NOT_OBSERVED_RESULTS',
  'NO_VERIFIED_ROOT_CAUSE','NO_CAUSAL_IMPROVEMENT_OR_ECO_IMPACT','CAPTURE_IS_NOT_LIVE_STATE'];
const FORBIDDEN = ['VERIFIED_ROOT_CAUSE','CAUSAL_IMPROVEMENT','NUMERIC_ECO_IMPROVEMENT','SIGNOFF_CERTIFICATION',
  'DESIGN_MODIFICATION_AUTHORITY','EXECUTABLE_TCL','ECO_EXECUTION'];
const metrics: Record<HypothesisCategory,DiagnosticMetric[]> = {
  ROUTING_DETOUR_CONGESTION:['pin_step_delay','pin_cumulative_time','data_arrival','data_required'],
  DRIVER_SLEW_HIGH_FANOUT:['pin_slew','pin_fanout','pin_capacitance'],
  CLOCK_SKEW_ANOMALY:['clock_edge_time','clock_source_latency','clock_network_latency','clock_cumulative_time','clock_uncertainty_adjustment','clock_crpr_adjustment','explicit_clock_skew'],
};
const policy: Record<HypothesisCategory,{description:string;rationale:string;required:string[];strengthen:InvestigationDiscriminator['strengthen'];weaken:InvestigationDiscriminator['weaken']}> = {
  ROUTING_DETOUR_CONGESTION:{
    description:'Read selected-path/net route characteristics, classified incremental arc delays and local congestion with compatible route/reference evidence.',
    rationale:'Reported negative setup slack motivates investigation. Spatial co-location, when present in the supporting evidence, establishes a relationship; the routing mechanism still needs route and classified delay evidence.',
    required:['ROUTED_NET_DETOUR_REFERENCE','VALIDATED_DATA_CELL_NET_DELAY_DECOMPOSITION','SAME_CONTEXT_SELECTED_PATH_LOCAL_CONGESTION'],
    strengthen:{predicate:'MATCHED_SELECTED_NET_ROUTE_AND_DELAY_BURDEN_PRESENT',description:'Complete trusted selected-net route/reference and classified path-delay evidence establish the suspected routing burden under the same analysis context. The candidate gains evidential support; causation remains unverified.'},
    weaken:{predicate:'MATCHED_SELECTED_NET_ROUTE_AND_DELAY_BURDEN_ABSENT',description:'Complete compatible selected-net route/reference and classified delay evidence establish absence of the suspected routing burden. The candidate weakens; absence of a mechanism is not an ECO impact estimate.'},
  },
  DRIVER_SLEW_HIGH_FANOUT:{
    description:'Read and verify selected pin/data-driver role, measured transition, effective same-pin transition limit and independently applicable fanout reference.',
    rationale:'Pin slew, fanout and capacitance observations can guide collection of missing driver-role, constraint and reference evidence. An observation alone does not establish a transition violation or high-fanout condition.',
    required:['VALIDATED_DATA_DRIVER_ROLE','VALIDATED_PER_DRIVER_SLEW','COMPATIBLE_TRANSITION_LIMIT','VALIDATED_PATH_FANOUT','DEFENSIBLE_FANOUT_REFERENCE'],
    strengthen:{predicate:'COMPATIBLE_DRIVER_LIMIT_AND_FANOUT_REFERENCE_CONDITIONS_PRESENT',description:'Trusted same-pin data-driver evidence establishes transition beyond the applicable effective limit and, independently, a fanout condition beyond its applicable reference. These separate checks support further investigation of the candidate, without establishing a causal connection.'},
    weaken:{predicate:'COMPATIBLE_DRIVER_LIMIT_AND_FANOUT_REFERENCE_CONDITIONS_ABSENT',description:'Complete compatible driver checks establish transition within its effective limit and absence of the referenced fanout condition. The candidate weakens. Missing checks do not establish absence.'},
  },
  CLOCK_SKEW_ANOMALY:{
    description:'Read selected-path launch/capture clock roles and compatible arrivals/latencies, effective clock constraints/reference, and separately labelled uncertainty, CRPR and skew.',
    rationale:'Labelled clock observations motivate verification of complete clock-role and reference semantics. Source latency, network latency, cumulative time, uncertainty, CRPR and skew retain distinct meanings.',
    required:['VALIDATED_LAUNCH_CAPTURE_CLOCK_LATENCIES','COMPATIBLE_CLOCK_ROLE_SEMANTICS','DEFENSIBLE_CLOCK_SKEW_REFERENCE','SEPARATE_UNCERTAINTY_CRPR_SKEW_OBSERVATIONS'],
    strengthen:{predicate:'COMPATIBLE_SELECTED_PATH_CLOCK_REFERENCE_ANOMALY_PRESENT',description:'Complete trusted launch/capture quantities under compatible role/unit/context semantics meet an applicable selected-path clock anomaly reference condition. The candidate gains support without a CTS imbalance or causal claim.'},
    weaken:{predicate:'COMPATIBLE_SELECTED_PATH_CLOCK_REFERENCE_ANOMALY_ABSENT',description:'Complete compatible selected-path clock checks establish absence of the referenced anomaly condition. The candidate weakens; differing latency values alone do not decide this condition.'},
  },
};

/** Internal deterministic wrapper over the existing hypothesis investigation
 * intents. Never accepts assessments, findings, LLM prose or authority flags.
 * Server authority still comes exclusively from checksum-resolved references. */
export function deriveInvestigationPlan(input: HypothesisInput): InvestigationPlan {
  const selection = {...input.selection}, context = contextForAssertion(input.run.context);
  const plan: InvestigationPlan = {schemaVersion:1,policy:INVESTIGATION_POLICY,
    id:entityId(INVESTIGATION_POLICY,'1',context.key,input.run.id,selection.reportId,selection.timingPathId),selection,
    state:'BLOCKED_EVIDENCE',subject:null,observedProblem:null,previews:[],assessment:null,conflictingEvidence:[],runDecisionReferences:[],
    reasons:[],limitations:[...LIMITATIONS],causation:'unverified'};
  try {
    if (Object.keys(input).some(k=>!['run','selection','freshness','placement','congestion','diagnostics'].includes(k))) {
      plan.reasons.push('CALLER_METADATA_REFUSED'); return plan;
    }
    const assessment = derivePathHypotheses(input), twin = buildTwin(input.run,input.freshness === 'STALE');
    plan.assessment = structuredClone(assessment);
    plan.conflictingEvidence = structuredClone(twin.metrics.filter(m=>m.state === 'conflicting'));
    // Scope is explicit: run-level source decisions cannot become path causes
    // or provide workflow authorization for these distinct preview IDs.
    const decisions = deriveDecisions(twin);
    plan.runDecisionReferences = decisions.map(d=>({id:d.id,scope:'RUN' as const,evidenceIds:sorted(d.evidenceIds)})).sort((a,b)=>a.id<b.id ? -1 : a.id>b.id ? 1 : 0);
    plan.limitations = sorted([...plan.limitations,...assessment.limitations,...assessment.diagnostics?.limitations || []]);
    plan.reasons = [...assessment.reasons];
    if (plan.reasons.length || input.freshness !== 'CAPTURED_SNAPSHOT' || !context.complete) return plan;
    const evidence = new Map(assessment.evidence.map(e=>[e.id,e]));
    if (evidence.size !== assessment.evidence.length || assessment.evidence.some(e=>e.sourceEvidenceIds.some(id=>!evidence.has(id)))
      || assessment.findings.some(f=>[...f.supportingEvidence,...f.contradictingEvidence,...f.diagnosticEvidenceIds || []].some(id=>!evidence.has(id)))) {
      plan.reasons.push('INVESTIGATION_LINEAGE_UNAVAILABLE');return plan;
    }
    const slack = assessment.evidence.find(e=>e.kind === 'FACT' && e.measurement?.metric === 'reported_path_slack');
    if (!slack || !slack.measurement || !Number.isFinite(slack.measurement.value) || slack.measurement.unit !== 'ns') {
      plan.reasons.push('OBSERVED_PROBLEM_UNAVAILABLE');return plan;
    }
    if (slack.measurement.value >= 0) {plan.state = 'NO_OBSERVED_PROBLEM';return plan;}
    const negative = assessment.evidence.find(e=>e.kind === 'DERIVED_RESULT' && e.sourceEvidenceIds.includes(slack.id));
    const report = input.run.reports.find(r=>r.id === selection.reportId), path = report?.metrics.timing_paths?.find(p=>p.id === selection.timingPathId);
    if (!negative || !path?.startpoint || path.pathType !== 'Setup') {plan.reasons.push('OBSERVED_PROBLEM_IDENTITY_UNAVAILABLE');return plan;}
    plan.subject = {context:structuredClone(input.run.context),contextKey:context.key,...selection,pathEntityId:slack.relatedEntities[0],
      startpoint:path.startpoint,endpoint:path.endpoint,group:path.group,timingScope:'setup'};
    plan.observedProblem = {kind:'DERIVED_RESULT',condition:'REPORTED_SETUP_SLACK_BELOW_ZERO',measurement:{...slack.measurement},factEvidenceId:slack.id,conditionEvidenceId:negative.id};
    for (const f of assessment.findings) {
      const rule = policy[f.category];
      const boundRelationship = f.state === 'INCONCLUSIVE' && f.supportingEvidence.some(id=>evidence.get(id)?.kind === 'RELATIONSHIP');
      const requested = sorted([...rule.required,...f.missingEvidence]);
      plan.previews.push({schemaVersion:1,policy:INVESTIGATION_POLICY,id:entityId(INVESTIGATION_POLICY,'1',f.id,'preview'),kind:'RECOMMENDATION',
        subject:structuredClone(plan.subject),observedProblem:structuredClone(plan.observedProblem),hypothesisId:f.id,hypothesisCategory:f.category,hypothesisState:f.state,
        confidence:f.confidence,confidenceCeiling:f.confidenceCeiling,supportingEvidence:[...f.supportingEvidence],contradictingEvidence:[...f.contradictingEvidence],missingEvidence:[...f.missingEvidence],
        diagnosticEvidenceIds:[...f.diagnosticEvidenceIds || []],unknownDiagnosticIds:sorted(assessment.diagnostics?.measurements.filter(m=>m.state==='unknown' && metrics[f.category].includes(m.metric)).map(m=>m.id) || []),
        evidenceIds:sorted([slack.id,negative.id,...f.supportingEvidence,...f.contradictingEvidence,...f.diagnosticEvidenceIds || []]),
        investigation:{...structuredClone(f.suggestedInvestigation),requestedEvidence:requested,description:rule.description},
        rationale:boundRelationship ? 'Reported negative setup slack and proven selected-path spatial overlap motivate read-only route/delay inspection. Co-location alone does not establish routing detour or cause.' : rule.rationale,
        prerequisites:sorted(['TRUSTED_READ_ONLY_EVIDENCE','SAME_COMPLETE_CONTEXT_AND_SELECTED_IDENTITY',...f.suggestedInvestigation.prerequisites]),
        expectedDiscriminator:{kind:'CONDITIONAL_RESULT_CRITERIA',binding:'SAME_COMPLETE_CONTEXT_AND_SELECTED_IDENTITY',requiredEvidence:requested,
          strengthen:{...rule.strengthen},weaken:{...rule.weaken},otherwise:{predicate:'MISSING_PARTIAL_CONFLICTING_STALE_OR_INCOMPATIBLE',description:'Unavailable, partial, conflicting, stale, ambiguous or incompatible results cannot decide the candidate; it remains unresolved and its current state/confidence is retained.'},
          evaluatesFutureResults:false,changesHypothesisAutomatically:false,causation:'unverified'},
        limitations:sorted([...plan.limitations,...f.limitations]),actionClass:'READ_ONLY_DIAGNOSTIC',executionState:'PREVIEW_ONLY',executable:false,expectedImpact:null,
        priority:{order:0,basis:boundRelationship ? 'BOUND_RELATIONSHIP_CANDIDATE' : 'MISSING_CLASSIFICATION_EVIDENCE',tieBreak:f.category},
        originatingRunDecisionIds:sorted(plan.runDecisionReferences.map(d=>d.id)),forbiddenClaims:[...FORBIDDEN],causation:'unverified'});
    }
    plan.previews.sort((a,b)=>{
      const first = a.priority.basis === 'BOUND_RELATIONSHIP_CANDIDATE', second = b.priority.basis === 'BOUND_RELATIONSHIP_CANDIDATE';
      return first !== second ? first ? -1 : 1 : a.hypothesisCategory < b.hypothesisCategory ? -1 : a.hypothesisCategory > b.hypothesisCategory ? 1 : 0;
    });
    plan.previews.forEach((p,i)=>{p.priority.order=i+1;});plan.state='PREVIEW_AVAILABLE';
    return plan;
  } catch {
    plan.state='BLOCKED_EVIDENCE';plan.previews=[];plan.subject=null;plan.observedProblem=null;
    plan.reasons=sorted([...plan.reasons,'INVESTIGATION_INPUT_INVALID']);return plan;
  }
}
