import type { ParsedReport, ReportIngestionIdentity, ReportType, MeasurementQualifiers } from '../../types';
import type { MetricQuantity } from '../evidenceContract';

export const REPRESENTATION_VERSION = 1 as const;
export const MAX_RUNS = 30;
export const MAX_STORE_BYTES = 4 * 1024 * 1024;
export const MEMORY_KEY = 'chipscope.evidence.v1';

export type EvidenceKind = 'observed' | 'derived' | 'correlation' | 'prediction' | 'ai_interpretation' | 'verified_result';
export type EvidenceState = 'known' | 'partial' | 'unknown' | 'conflicting' | 'unsupported' | 'rejected' | 'stale' | 'inferred' | 'predicted';
export interface RunContext {
  design: string;
  runId?: string;
  stage: string;
  corner: string;
  mode: string;
  scenario?: string;
  ownerId?: string;
  projectId?: string;
  workspaceId?: string;
}
export interface EngineeringRun {
  id: string;
  label: string;
  createdAt: string;
  context: RunContext;
  /** User confirms these reports are from one tool run; metadata is checked too. */
  contextOrigin: 'user_asserted';
  reports: ParsedReport[];
}
export interface MetricObservation {
  id: string;
  runId: string;
  reportId: string;
  fileName: string;
  domain: ReportType;
  metric: string;
  quantity: MetricQuantity;
  raw: string;
  value: number | null;
  unit: string | null;
  kind: 'observed' | 'derived';
  evidenceState: 'observed' | 'partial' | 'unknown' | 'conflicting' | 'unsupported';
  original: { value: number | null; unit: string | null };
  measurement?: MeasurementQualifiers;
  provenance: { method: string; line: number | null; text: string | null; parserVersion: string | null };
  ingestionIdentity?: ReportIngestionIdentity;
  /** Source metadata as parsed or supplied in the canonical envelope. */
  sourceContext?: { design?: string; runId?: string; stage?: string; corner?: string; mode?: string; scenario?: string };
}
export interface TwinMetric {
  domain: ReportType;
  metric: string;
  measurementKey: string;
  state: EvidenceState;
  value: number | null;
  unit: string | null;
  evidence: MetricObservation[];
}
export interface DesignTwin {
  runId: string;
  context: RunContext;
  metrics: TwinMetric[];
  missingDomains: string[];
  signoff: 'not_evaluated';
}
export interface GraphNode {
  id: string;
  type: 'run' | 'report' | 'metric' | 'path' | 'cell' | 'net' | 'clock' | 'region' | 'layer' | 'violation' | 'action' | 'outcome'
    | 'capture' | 'stage' | 'occurrence' | 'instance' | 'placement' | 'hotspot';
  label: string;
  runId: string;
  kind: EvidenceKind;
  properties: Record<string, string | number | string[] | null>;
  sources?: GraphSource[];
}
export interface GraphSource { reportId: string; fileName: string; artifactSha256: string; lineStart: number | null; lineEnd: number | null }
export interface GraphEdge {
  from: string; to: string; relation: string; kind: EvidenceKind;
  sources?: GraphSource[];
  derivation?: { method: string; version: number };
  causation?: 'unverified';
}
export interface EvidenceGraph { nodes: GraphNode[]; edges: GraphEdge[] }
export interface EvidenceDecision {
  id: string;
  title: string;
  kind: 'derived';
  evidenceIds: string[];
  prerequisites: string[];
  action: string;
  expectedImpact: null;
  rationale: string;
}
export type WorkflowState = 'proposed' | 'approved' | 'blocked' | 'executed' | 'validated' | 'failed';
export interface ExecutionReceipt {
  adapter: string;
  executionId: string;
  finishedAt: string;
  exitCode: number;
  artifactRefs: string[];
}
export interface WorkflowAction {
  id: string;
  runId: string;
  decisionId: string;
  title: string;
  state: WorkflowState;
  evidenceIds: string[];
  reason?: string;
  receipt?: ExecutionReceipt;
}
export interface MetricDelta {
  domain: ReportType;
  metric: string;
  measurementKey: string;
  before: number | null;
  after: number | null;
  delta: number | null;
  unit: string | null;
  trend: 'improved' | 'regressed' | 'unchanged' | 'unknown' | 'changed';
}
export interface ValidatedOutcome {
  id: string;
  actionId: string;
  beforeRunId: string;
  afterRunId: string;
  validation: 'observed_delta_after_execution';
  deltas: MetricDelta[];
  /** Temporal evidence is not proof of causal attribution. */
  causation: 'unverified';
}
export interface EngineeringMemory {
  schemaVersion: typeof REPRESENTATION_VERSION;
  runs: EngineeringRun[];
  actions: WorkflowAction[];
  outcomes: ValidatedOutcome[];
}
export const emptyMemory = (): EngineeringMemory => ({ schemaVersion: 1, runs: [], actions: [], outcomes: [] });

/** Collision-free tuple IDs; IDs encode evidence identity, not a security digest. */
export const entityId = (...parts: string[]) => JSON.stringify(parts);

/** Path diagnostics are individual reported observations, not summary metrics,
 * classified timing arcs, effective constraints or authentication receipts. */
export type DiagnosticMetric = 'pin_slew' | 'pin_fanout' | 'pin_capacitance' | 'pin_step_delay' | 'pin_cumulative_time'
  | 'clock_edge_time' | 'clock_source_latency' | 'clock_network_latency' | 'clock_cumulative_time'
  | 'clock_uncertainty_adjustment' | 'clock_crpr_adjustment' | 'explicit_clock_skew' | 'data_arrival' | 'data_required';
export interface DiagnosticSource {
  fileName: string; artifactSha256: string; line: number; text: string;
}
export interface DiagnosticUnitSource extends DiagnosticSource { unit: string; quantity: 'time' | 'capacitance' }
export interface DiagnosticMeasurement {
  schemaVersion: 1; id: string; metric: DiagnosticMetric;
  quantity: 'time' | 'count' | 'capacitance'; value: number | null; unit: 'ns' | 'count' | 'pF';
  original: { token: string | null; value: number | null; unit: string | null };
  state: 'observed' | 'unknown' | 'unsupported' | 'conflicting' | 'stale';
  context: RunContext; timingScope: 'setup' | 'hold';
  association: { pathId: string; region: 'arrival_side' | 'required_side'; pin?: string; net?: string; netPosition?: 'preceding' | 'following'; clock?: string; clockRole?: 'launch' | 'capture'; edge?: 'rise' | 'fall' };
  provenance: { source: DiagnosticSource; method: string; field: 'fanout' | 'capacitance' | 'slew' | 'incremental' | 'cumulative';
    heading: DiagnosticSource; netSource?: DiagnosticSource; clockSource?: DiagnosticSource; unitSource?: DiagnosticUnitSource };
}
export interface DiagnosticPathEvidence {
  schemaVersion: 1; policy: 'PATH_DIAGNOSTICS_V1'; method: string;
  context: RunContext; freshness: 'CAPTURED_SNAPSHOT' | 'STALE' | 'UNKNOWN';
  path: { reportId: string; pathId: string; startpoint: string; endpoint: string; group: string; timingScope: 'setup' | 'hold'; sourceLineStart: number; sourceLineEnd: number };
  artifact: { fileName: string; sha256: string };
  /** Bounded original bytes decoded as text; these do not authenticate themselves. */
  sourceBlock: string;
  unitSources: { time?: DiagnosticUnitSource; capacitance?: DiagnosticUnitSource };
  boundaries: { arrivalLine: number | null; requiredLine: number | null };
  state: 'observed' | 'partial' | 'conflicting' | 'unsupported' | 'stale';
  measurements: DiagnosticMeasurement[]; reasons: string[]; limitations: string[];
}
