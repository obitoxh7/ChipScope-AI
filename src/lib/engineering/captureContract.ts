import type { DiagnosticPathEvidence, RunContext } from './model';

export const CAPTURE_CONTRACT = 'DIAGNOSTIC_CAPTURE_V1' as const;
export const CAPTURE_KINDS = ['TIMING_CHECK_IDENTITY','ORDERED_PATH_OBSERVATIONS','TIMING_SUMMARY','UNIT_EVIDENCE','CLOCK_OBSERVATIONS','ACTIVE_ARC_DELAY','ROUTING_REFERENCE'] as const;
export type CaptureKind = typeof CAPTURE_KINDS[number];
export type CaptureCompleteness = 'CAPTURED'|'PARTIAL'|'UNAVAILABLE'|'UNSUPPORTED'|'FAILED'|'AMBIGUOUS';
export type CaptureClaim = 'ENDPOINT_IDENTITY'|'ORDERED_PATH_IDENTITY'|'ACTIVE_ARC_IDENTITY'|'TIMING_VALUE_COMPARISON'|'ROUTING_MECHANISM';
export interface CaptureStateIdentity {
  schemaVersion: 1;
  origin: 'HISTORICAL_CAPTURE'|'AUTHORITATIVE_CAPTURE'|'MANAGED_LIVE_CAPTURE'|'REOPENED_DIAGNOSTIC'|'PARTIAL_RECONSTRUCTION'|'UNVERIFIED';
  context: RunContext;
  registrationSha256: string;
  captureId: string|null;
  tool: { imageId: string|null; executableSha256: string|null; reportedVersion: string|null };
  inputs: { loadedDatabaseSha256: string|null; exportedSnapshotSha256: string|null; libertySha256: string|null; sdcSha256: string|null; rcSha256: string|null };
  analysis: { recordedTimingLabel: string|null; runtimeInventorySha256: string|null; parasiticArtifactSha256: string|null };
  routing: { recordedRoutingLabel: string|null; segmentsSha256: string|null; referenceSha256: string|null };
  preparation: { scriptSha256: string|null; recipeVersion: string|null };
  event: { capturedAt: string|null; sequence: number|null; executedPlanVersion: number|null };
  freshness: 'CAPTURED_SNAPSHOT'|'STALE'|'UNKNOWN';
}
export interface CaptureObservationPlan {
  kind: CaptureKind; purpose: string; required: boolean;
  capability: 'OPENSTA_EXPANDED_SETUP_V1'|'OPENSTA_UNIT_DECLARATIONS_V1'|null;
  templateVersion: 1|null; parserVersion: string|null;
  scope: 'REPORTED_SETUP_PATH'; requiredState: 'BOUND_CAPTURE_EVENT';
  grammar: string|null; unitSemantics: 'BOUND_FIXED_TEXT_UNITS'|'NOT_NUMERIC'|'UNVALIDATED';
  capabilityStatus: 'VALIDATED_REPORT_SYNTAX'|'REQUIRES_NATIVE_VALIDATION';
  failureBehavior: 'WITHHOLD_DEPENDENT_CLAIMS'; requiredProvenance: readonly string[];
}
function freeze<T>(v:T):T { if(v && typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v; }
const provenance=['RAW_BYTES_SHA256','COMPLETE_CONTEXT','TOOL_BINDING','CAPTURE_ORIGIN','TARGET','TEMPLATE_VERSION','PARSER_VERSION','UNIT_SOURCE','CHANNEL_DIAGNOSTICS'];
const observation=(kind:CaptureKind,purpose:string,required:boolean,capability:CaptureObservationPlan['capability'],grammar:string|null,parserVersion:string|null,unitSemantics:CaptureObservationPlan['unitSemantics']):CaptureObservationPlan=>({
  kind,purpose,required,capability,templateVersion:capability ? 1 : null,parserVersion,scope:'REPORTED_SETUP_PATH',requiredState:'BOUND_CAPTURE_EVENT',grammar,unitSemantics,
  capabilityStatus:capability ? 'VALIDATED_REPORT_SYNTAX':'REQUIRES_NATIVE_VALIDATION',failureBehavior:'WITHHOLD_DEPENDENT_CLAIMS',requiredProvenance:provenance,
});
/** Code-owned requirements, not an execution API. Historical packages were not
 * produced by this new plan. Unsupported capabilities deliberately have no Tcl. */
export const DIAGNOSTIC_CAPTURE_PLAN = freeze({schemaVersion:1 as const,planVersion:1 as const,id:CAPTURE_CONTRACT,
  requiredContext:['ownerId','projectId','workspaceId','design','runId','stage','corner','mode','scenario'],
  execution:'REQUIRES_EXISTING_AUTHORIZATION' as const,executable:false as const,mutationClassification:'READ_ONLY_OBSERVATIONS' as const,
  templates:{
    OPENSTA_UNIT_DECLARATIONS_V1:{version:1,command:'report_units'},
    OPENSTA_EXPANDED_SETUP_V1:{version:1,command:'report_checks -path_delay max -group_path_count 100 -endpoint_path_count 1 -fields {slew cap input net fanout} -format full_clock_expanded -digits 4 -no_line_splits'},
  },
  observations:[
    observation('TIMING_CHECK_IDENTITY','Preserve native check headers and selected identity.',true,'OPENSTA_EXPANDED_SETUP_V1','opensta-expanded-fixed-text','2.2.0','NOT_NUMERIC'),
    observation('ORDERED_PATH_OBSERVATIONS','Preserve reported pin/edge order and native point quantities; missing coordinates/topology remain missing.',false,'OPENSTA_EXPANDED_SETUP_V1','opensta-expanded-fixed-text','opensta-fixed-path-diagnostics-v1','BOUND_FIXED_TEXT_UNITS'),
    observation('TIMING_SUMMARY','Preserve separately labelled selected arrival, required and slack.',true,'OPENSTA_EXPANDED_SETUP_V1','opensta-expanded-fixed-text','opensta-fixed-path-diagnostics-v1','BOUND_FIXED_TEXT_UNITS'),
    observation('UNIT_EVIDENCE','Preserve report-encoding-specific unit provenance; report_units cannot establish JSON encoding.',true,'OPENSTA_UNIT_DECLARATIONS_V1','opensta-unit-declarations','opensta-fixed-path-diagnostics-v1','BOUND_FIXED_TEXT_UNITS'),
    observation('CLOCK_OBSERVATIONS','Keep latency, uncertainty, CRPR, skew and reference semantics separate.',false,'OPENSTA_EXPANDED_SETUP_V1','opensta-expanded-fixed-text','opensta-fixed-path-diagnostics-v1','BOUND_FIXED_TEXT_UNITS'),
    observation('ACTIVE_ARC_DELAY','Require native selected arc/condition/sense and classified incremental delay; ordered pins cannot supply it.',false,null,null,null,'UNVALIDATED'),
    observation('ROUTING_REFERENCE','Require native selected-net route geometry/length and an applicable reference; coordinates cannot supply it.',false,null,null,null,'UNVALIDATED'),
  ],
});
export interface CaptureRawArtifact {
  id: string; role: 'TIMING_REPORT'|'NATIVE_REPORT'|'UNIT_LOG'|'RECIPE'|'REGISTRATION'|'STDOUT'|'STDERR';
  fileName: string; sha256: string; byteLength: number;
  stateIdentity: string; contextKey: string;
  capability: string|null; templateVersion: number|null; parserVersion: string|null;
  grammar: string; status: 'VERIFIED'|'MISSING'|'CHANGED'|'AMBIGUOUS';
}
export interface CaptureEntry {
  kind: CaptureKind; required: boolean; status: CaptureCompleteness;
  artifactIds: string[]; measurementIds: string[]; reasons: string[];
  capability: CaptureObservationPlan['capability']|'OPENSTA_TARGETED_EXPANDED_CAPTURE_V1'; templateVersion: 1|null; parserVersion: string|null;
}
export interface DiagnosticCaptureBundle {
  schemaVersion: 1; policy: typeof CAPTURE_CONTRACT; id: string; stateIdentity: string;
  plan: typeof DIAGNOSTIC_CAPTURE_PLAN; state: CaptureStateIdentity;
  target: {reportId:string;pathId:string;startpoint:string;endpoint:string;group:string;timingScope:'setup'};
  artifacts: CaptureRawArtifact[]; completeness: CaptureEntry[];
  observations: {diagnostics:DiagnosticPathEvidence|null;orderedPins:Array<{pin:string;edge:'rise'|'fall'}>;slack:{value:number;unit:'ns'}|null};
  channels: {warnings:string[];errors:string[];coverage:'REGISTERED_TEXT_ARTIFACTS_ONLY'|'SEPARATE_NATIVE_CHANNELS';stderr:'UNAVAILABLE'|'CAPTURED'};
  collection?: CaptureExecutionReceipt;
  dependentClaimsWithheld: CaptureClaim[]; limitations: string[];
  execution: 'ASSESSMENT_ONLY'|'COLLECTED_READ_ONLY'; executable: false; causation: 'unverified';
}
/** Audit metadata alone is never a registration or execution capability. */
export interface CaptureExecutionReceipt {
  schemaVersion:1; id:string; actionId:string; approval:{approvedBy:string;approvedAt:string};
  planId:typeof CAPTURE_CONTRACT; planVersion:1; capability:'OPENSTA_TARGETED_EXPANDED_CAPTURE_V1'; capabilityVersion:1;
  bindingDigest:string; commandSha256:string; stateIdentity:string; parserEnvelopeVersion:1;
  worker:{processNonce:string;generation:number;stateEpoch:number;preparationReceiptSha256:string};
  startedAt:string;finishedAt:string;sequence:number;exitCode:0;
  stdoutSha256:string;stderrSha256:string; artifactHashes:Record<string,string>;
  origin:CaptureStateIdentity['origin'];context:RunContext;
}
export interface CaptureCompatibility {
  claim: CaptureClaim; status:'COMPATIBLE'|'INCOMPATIBLE'|'UNAVAILABLE'; reasons:string[];
  /** Compatibility of this specific claim never authenticates serialized data. */
  causation:'unverified';
}
export interface CaptureGapAvailability {
  previewId:string;hypothesisId:string;gapCode:string;kind:CaptureKind|null;
  captureStatus:CaptureCompleteness;
  disposition:'NEVER_CAPTURED'|'UNSUPPORTED_BY_VALIDATED_CAPABILITY'|'INCOMPLETE_CAPTURE'|'REQUIRES_CAPABILITY_VALIDATION';
  collection:'CAPTURE_WHILE_AUTHORITATIVE_STATE_EXISTS'|'UNVALIDATED_CAPABILITY_REQUIRED';
  approvedDiagnosticAvailable:false; executable:false;
}
