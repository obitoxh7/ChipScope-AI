export type Role = 'user' | 'model';

export interface Message {
  role: Role;
  parts: { text: string }[];
}

export interface ChatHistory {
  messages: Message[];
}

export interface FileContext {
  fileName: string;
  content: string;
  type?: ReportType;
}

export type ReportType =
  | "timing"
  | "setup"
  | "hold"
  | "congestion"
  | "drc"
  | "ir"
  | "power"
  | "cts"
  | "qor"
  | "clock"
  | "noise"
  | "crosstalk"
  | "area"
  | "utilization"
  | "constraint"
  | "lvs"
  | "antenna"
  | "routing"
  | "log"
  | "unknown";

export interface ParsedReport {
  id: string;
  fileName: string;
  type: ReportType;
  content: string;
  designName?: string;
  corner?: string;
  mode?: string;
  runId?: string;
  stage?: string;
  timestamp?: string;
  tool?: string;
  toolVersion?: string;
  scenario?: string;
  parserVersion?: string;
  evidenceSchemaVersion?: 1;
  metricPolicyVersion?: 1;
  /** Server-issued ingestion identity; raw content is never part of this envelope. */
  ingestionIdentity?: ReportIngestionIdentity;
  /** Read-only source provenance; never an execution/approval grant. */
  captureProvenance?: ImportedCaptureProvenance;
  /** One-based source lines of native Startpoint headers in original order.
   * Retains native path labels without storing raw report text. */
  nativePathSourceLines?: number[];
  spatialEvidence?: { kind: 'placement'; evidence: import('./lib/spatialEvidence').DefPlacementEvidence }
    | { kind: 'congestion'; evidence: import('./lib/spatialEvidence').CongestionHotspotEvidence };
  /** Accepted artifact aliases, retained as provenance rather than duplicate
   * engineering reports. Raw report text is never included. */
  uploadProvenance?: { fileName: string; receivedAt: string }[];
  status?: "parsed" | "partial" | "unsupported" | "rejected";
  warnings?: string[];
  metricIssues?: MetricIssue[];
  observations?: MetricObservation[];
  metrics: Partial<DesignMetrics>;
}

export interface ImportedCaptureProvenance {
  manifestSha256: string;
  captureId: string;
  sourceContext: SpatialEvidenceContext;
  tool: { imageId: string; executableSha256: string; version: string };
  units: { time: 'ns'; distance: 'um'; defDbuPerMicron: number };
  artifacts: Record<'timing' | 'placement' | 'congestion', { file: string; sha256: string }>;
}

export interface ReportIngestionContext {
  projectId?: string; workspaceId?: string; design?: string; runId?: string;
  stage?: string; corner?: string; mode?: string; scenario?: string;
}
export interface ReportIngestionIdentity {
  schemaVersion: 1;
  artifactChecksum: string;
  engineeringIdentity: string;
  ownerId?: string;
  context: ReportIngestionContext;
  /** Canonical serialized owner/project/run context. Detects accidental or
   * malformed envelope edits at the Memory import boundary; it is not a
   * substitute for server authentication or a cryptographic signature. */
  contextIdentity: string;
  contextBinding?: string;
  /** Idempotent acceptance ID, not a claimed external EDA run. */
  eventId: string;
}

export interface DesignSession {
  id: string;
  reports: ParsedReport[];
  snapshot: DesignSnapshot | null;
  warnings: string[];
}

export interface CorrelationResult {
  sourceType: ReportType;
  targetType: ReportType;
  relationship: string;
  confidence: number;
  description: string;
}

export interface RootCause {
  id: string;
  title: string;
  confidence: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "VERIFIED";
  evidence: string[];
  relatedReports: ReportType[];
  impact: string;
  recoverySequence: string[];
  secondaryContributors: string[];
  engineeringNotes: string;
}

export interface DesignSnapshot {
  metrics: DesignMetrics;
  correlations: CorrelationResult[];
  rootCauses: RootCause[];
  confidenceScore: number;
  sessionSummary: string;
}

export interface TimingCluster {
  id: string;
  name?: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  pathCount: number;
  worstSlack: string;
  dominantViolation: string;
  affectedRegion: string;
  paths: string[];
}

export interface TimingPathElement {
  pin: string;
  type: string;
  incr: number;
  path: number;
  transition?: number;
  fanout?: number;
  capacitance?: number;
  coords?: { x: number; y: number };
}

/** Source context for a structural timing path. Values in a path remain
 * presentation fields; this provenance records how its slack was obtained. */
export interface TimingPathProvenance {
  parserVersion: string;
  sourceLineStart: number;
  sourceLineEnd: number;
  slackSourceLine: number | null;
  /** Bounded source excerpt, not a replacement for the uploaded artifact. */
  excerpt: string;
  timingScope: 'setup' | 'hold' | 'unknown';
  /** The closest declared unit at the slack location, when one exists. */
  timeUnitContext: 'ps' | 'ns' | 'us' | null;
  originalSlack?: { value: number; unit: string | null };
  canonicalSlack?: { value: number; unit: 'ns' };
}

export interface TimingPath {
  id?: string;
  slack: string | number;
  endpoint: string;
  startpoint?: string;
  depth: string | number;
  group: string;
  clockDomain?: string;
  pathType?: 'Setup' | 'Hold';
  launchClock?: string;
  captureClock?: string;
  arrivalTime?: number | string;
  requiredTime?: number | string;
  clockLatency?: number | string;
  clockUncertainty?: number | string;
  dataPathDelay?: number | string;
  clockSkew?: number | string;
  derate?: number | string;
  totalDelay?: number | string;
  reportSource?: string;
  action: string;
  status?: string;
  fanout?: number;
  cellDelay?: number;
  netDelay?: number;
  transition?: number;
  capacitance?: number;
  criticality?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  relatedPaths?: string[];
  clusterId?: string;
  violatingHotspots?: string[];
  pathElements?: TimingPathElement[];
  provenance?: TimingPathProvenance;
}

export interface HotspotCoordinate {
  id: string;
  type: string;
  bbox?: [number, number, number, number];
  point?: [number, number];
  layer?: string;
  intensity?: number;
  description?: string;
  severity?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  relatedNodes?: string[];
  relatedClusters?: string[];
  contributingViolations?: string[];
  source?: "REAL_COORDINATE" | "PARSED_COORDINATE" | "CORRELATED" | "INFERRED_FALLBACK" | "NO_LAYOUT_MATCH" | "REAL_COORDINATE_MATCH";
  stability?: "LOCKED" | "UNSTABLE" | "VERIFIED" | "UNAVAILABLE";
  confidence?: "LOW" | "MEDIUM" | "HIGH" | "VERIFIED";
  coordinate_status?: "AVAILABLE" | "UNAVAILABLE";
  confidenceScore?: number;
  violationCategory?: string;
  rootCause?: string;
  correlatedMetrics?: string[];
  recommendedEco?: string;
}

/**
 * Narrow, source-bearing physical evidence used by the spatial correlation
 * path.  These records are deliberately separate from the legacy UI
 * coordinate annotations above: an annotation without an explicit unit and
 * source line is not geometric engineering evidence.
 */
export interface SpatialEvidenceContext extends ReportIngestionContext {
  ownerId?: string;
}

export interface SpatialEvidenceProvenance {
  fileName: string;
  line: number;
  excerpt: string;
  method: 'def-components-v1' | 'congestion-bbox-v1' | 'openroad-congestion-tr-v1';
}

export interface InstancePlacement {
  instanceName: string;
  locationDbu: readonly [number, number];
  locationMicrons: readonly [number, number];
  unitsPerMicron: number;
  provenance: SpatialEvidenceProvenance;
}

export interface CongestionHotspot {
  id: string;
  /** [minX, minY, maxX, maxY], explicitly measured in microns. */
  bboxMicrons: readonly [number, number, number, number];
  provenance: SpatialEvidenceProvenance;
}

export type SpatialEvidenceState = 'observed' | 'partial' | 'unsupported' | 'rejected';

export interface TimingSpatialCorrelationFinding {
  state: 'SUPPORTED' | 'INSUFFICIENT_EVIDENCE' | 'BLOCKED_CONTEXT';
  relationship: 'Timing path spatially overlaps a congestion hotspot.' | null;
  timingPathId: string | null;
  matchingInstances: string[];
  hotspotIds: string[];
  reasons: string[];
  identityResolutions?: Array<import('./lib/physicalIdentity').PhysicalIdentityResolution & {
    timingPins: string[];
    placementSource: SpatialEvidenceProvenance | null;
  }>;
}

export interface DesignMetrics {
  wns: string;
  tns: string;
  whs?: string;
  ths?: string;
  congestion: string;
  ir_drop: string;
  drc_count: string;
  violating_paths: string;
  setup_violations?: string;
  hold_violations?: string;
  placement_density?: string;
  congestion_percent?: string;
  health_score: number;
  max_fanout?: string;
  utilization?: string;
  core_area?: string;
  cell_area?: string;
  leakage_power?: string;
  dynamic_power?: string;
  total_power?: string;
  clock_skew?: string;
  clock_latency?: string;
  drc_categories?: Record<string, number>;
  routing_overflow?: string;
  cts_statistics?: Record<string, string>;
  qor_metrics?: Record<string, string>;
  cell_count?: string;
  buffer_count?: string;
  macro_count?: string;
  worst_slack?: string;
  transition_violations?: string;
  cap_violations?: string;
  timing_paths?: TimingPath[];
  timing_clusters?: TimingCluster[];
  hotspots?: number;
  coordinates?: HotspotCoordinate[];
  confidence?: 'COMPLETE' | 'VERIFIED' | 'HIGH' | 'MEDIUM' | 'LOW' | 'MINIMAL';
  confidence_score?: number;
  confidence_explanations?: string[];
  parser_logs?: string[];
  /** The report that supplied each aggregate dashboard metric. */
  metric_sources?: Partial<Record<string, MetricSource>>;
  metric_resolutions?: MetricResolutionSummary[];
}

export interface MetricSource {
  fileName: string;
  reportType: ReportType;
  aggregation: "DIRECT" | "CORROBORATED" | "UNRESOLVED";
  reportId?: string;
  evidenceIds?: string[];
  contextKey?: string;
}

export interface MeasurementQualifiers {
  policyVersion: 1;
  timingScope: import('./lib/evidenceContract').TimingScope;
  statistic: import('./lib/evidenceContract').MetricStatistic;
  countBasis?: 'paths' | 'endpoints' | 'pins' | 'nets' | 'markers' | 'cells' | 'macros' | 'clock_buffers' | 'loads' | 'unspecified';
  unitBasis: 'explicit' | 'declared' | 'documented_convention' | 'missing';
  declaredUnit: string | null;
  quality: 'complete' | 'partial';
  reasons: string[];
}

export interface MetricIssue {
  metric: string;
  line: number;
  text: string;
  reason: string;
  state: 'unsupported' | 'rejected';
}

export interface MetricResolutionSummary {
  metric: string;
  state: 'known' | 'partial' | 'unknown' | 'conflicting' | 'unsupported' | 'rejected';
  value: number | null;
  unit: string | null;
  contextKey: string;
  evidenceIds: string[];
  reasons: string[];
}

export interface MetricObservation {
  schemaVersion: 1;
  metric: string;
  /** Quantity distinguishes, for example, routing overflow percent from utilization percent. */
  quantity: import('./lib/evidenceContract').MetricQuantity;
  value: number;
  unit: string;
  original: { value: number; unit: string | null };
  state: 'observed';
  kind: "OBSERVED_FACT" | "DERIVED_FACT";
  measurement?: MeasurementQualifiers;
  source: { fileName: string; line: number; text: string; domain: ReportType; method: string; parserVersion: string };
}

export interface SignoffCheckpoint {
  timestamp: string;
  wns: string;
  tns: string;
  drc: string;
  congestion: string;
  irDrop: string;
}

export interface CalibrationResult {
  score: number;
  confidence: number;
  closureProbability: number;
  readiness: 'EXCELLENT' | 'GOOD' | 'WARNING' | 'LOW' | 'CRITICAL';
  risks: {
    timing: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    routing: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    power: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  };
  messages: string[];
  detectedIssues?: string[];
  inferredRootCauses?: string[];
  optimizationSuggestions?: string[];
  closureDifficulty?: string;
  confidenceLevel?: 'COMPLETE' | 'VERIFIED' | 'HIGH' | 'MEDIUM' | 'LOW' | 'MINIMAL';
  rootCausePriority?: { issue: string; priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'; component: string }[];
  fixSequence?: { step: string; action: string; description: string }[];
  engineeringActions?: string[];
  risksDetail?: { name: string; level: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL'; details: string }[];
  ecoRecommendations?: {
    cellType: string;
    suggestedAction: string;
    logicGroup: string;
    rationale: string;
    currentWns: string;
    currentTns: string;
    irDrop: string;
    congestion: string;
    drc: string;
    clockDomain: string;
    technology: string;
    logicDepth: string;
    timingSeverity: string;
    expectedRuntime: string;
    powerCost: string;
    areaCost: string;
    expectedRecovery: string;
    riskLevel: string;
    rollbackDifficulty: string;
  }[];
  severities?: { metric: string; level: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL'; value: string }[];
  correlatedHotspots?: { region: string; issues: string[]; severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' }[];
  issuePropagation?: { source: string; target: string; mechanism: string }[];
  multiReportCorrelation?: string;
  crossDomainRootCause?: string;
  expectedEffort?: string;
  estimatedIterations?: number;
  predictiveAnalytics?: {
    timingDegradation: string;
    irDropEscalation: string;
    congestionGrowth: string;
    closureInstability: string;
  };
}

export type View = 'dashboard' | 'chat' | 'tcl-gen' | 'report-analyzer' | 'convergence' | 'notes' | 'settings' | 'diagnostics' | 'memory' | 'evidence';

export interface MemoryMetrics {
  wns: string;
  tns: string;
  violatingPaths: string;
  irDrop: string;
  congestion: string;
  drcCount: string;
}

export interface EngineeringMemoryEntry {
  id: string;
  timestamp: string;
  uploadedReports: string[];
  metrics: MemoryMetrics;
  executiveSummary: string;
  crossDomainCorrelation: string;
  rootCauseAnalysis: string;
  engineeringReasoning: string;
  recoveryRecommendations: string;
  generatedEcoTcl: string;
  confidenceScore: number;
  recommendedActionSequence: string[];
  signoffStatus: 'PASSED' | 'WARNING' | 'FAILED' | 'UNKNOWN';
}

export interface MetricTrend {
  metric: string;
  previous: string;
  current: string;
  trend: '↑ Improved' | '↓ Worse' | '→ No Change';
  percentage: number;
}

export interface EdaCommands {
  innovus?: string[];
  icc2?: string[];
  primetime?: string[];
  openroad?: string[];
}

export interface MetricPrediction {
  current: string;
  predicted: string;
  improvement: string;
  confidence: number;
}

export interface EngineeringDecision {
  priority: number;
  problem: string;
  rootCause: string;
  rootCauseConfidence: number;
  evidence: string[];
  affectedReports: string[];
  reasoning: string;
  recommendedFix: string;
  expectedImpact: 'Low' | 'Medium' | 'High' | 'Critical';
  
  dependencies: string[];
  affectedMetrics: string[];
  
  expectedWnsImprovement?: MetricPrediction;
  expectedTnsImprovement?: MetricPrediction;
  estimatedIrDropReduction?: string;
  estimatedCongestionChange?: string;
  estimatedDrcChange?: string;
  
  estimatedEngineeringEffort: string;
  estimatedRuntime: string;
  recommendationConfidence: number;

  riskLevel: 'Low' | 'Medium' | 'High';
  possibleSideEffects: string[];

  rollbackStrategy: string;
  recoveryProcedure: string;
  verificationCommands: string[];
  
  edaCommands: EdaCommands;

  nextAction: string;
  status: 'Pending' | 'In Progress' | 'Verified' | 'Blocked';
}

export interface DecisionTimelineTask {
  task: string;
  estimatedDuration: string;
  dependencies: string[];
  expectedOutput: string;
  verification: string;
}

export interface DecisionIntelligence {
  decisions: EngineeringDecision[];
  timeline: DecisionTimelineTask[];
  overallDecisionConfidence: number;
  evidenceConfidence: number;
  predictionConfidence: number;
  engineeringJustification: string;
  missingInformation: string[];
}
