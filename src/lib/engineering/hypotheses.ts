import type { ParsedReport, SpatialEvidenceProvenance, TimingPath } from '../../types';
import { contextForAssertion, contextForReport, contextsComparable } from '../contextPolicy';
import { normalizeEngineeringQuantity } from '../evidenceContract';
import { correlateTimingPlacementCongestion, type CongestionHotspotEvidence, type DefPlacementEvidence } from '../correlation';
import { buildGraph, buildTwin } from './evidence';
import { entityId, type EngineeringRun, type DiagnosticMeasurement, type DiagnosticPathEvidence } from './model';
import { validatePathDiagnostics } from '../openstaDiagnostics';

export const HYPOTHESIS_POLICY = 'PATH_HYPOTHESES_V1' as const;
export const HYPOTHESIS_CATEGORIES = ['ROUTING_DETOUR_CONGESTION','DRIVER_SLEW_HIGH_FANOUT','CLOCK_SKEW_ANOMALY'] as const;
export type HypothesisCategory = typeof HYPOTHESIS_CATEGORIES[number];
export interface HypothesisEvidence {
  id: string;
  kind: 'FACT' | 'DERIVED_RESULT' | 'RELATIONSHIP';
  statement: string;
  contextKey: string;
  relatedEntities: string[];
  sourceEvidenceIds: string[];
  provenance: Array<{ fileName: string; lineStart: number; lineEnd: number; method: string }>;
  measurement?: { metric: 'reported_path_slack'; value: number; unit: 'ns'; scope: 'setup' };
  diagnosticMeasurement?: DiagnosticMeasurement;
  geometry?: { pointMicrons: readonly [number,number] } | { bboxMicrons: readonly [number,number,number,number] };
}
export interface HypothesisFinding {
  schemaVersion: 1;
  policy: typeof HYPOTHESIS_POLICY;
  id: string;
  kind: 'HYPOTHESIS';
  category: HypothesisCategory;
  state: 'SUPPORTED_CANDIDATE' | 'INCONCLUSIVE' | 'UNSUPPORTED';
  confidence: 'NONE' | 'LOW';
  confidenceCeiling: 'NONE' | 'LOW';
  triggerMetrics: Array<{ evidenceId: string; metric: 'reported_path_slack'; value: number; unit: 'ns' }>;
  supportingEvidence: string[];
  contradictingEvidence: string[];
  missingEvidence: string[];
  relatedEntities: string[];
  suggestedInvestigation: { kind: 'RECOMMENDATION'; risk: 'read_only'; intent: 'REVIEW_ROUTE_AND_DELAY_EVIDENCE' | 'REVIEW_DRIVER_MEASUREMENTS_AND_LIMITS' | 'REVIEW_CLOCK_ROLES_AND_REFERENCE'; executable: false; prerequisites: string[] };
  limitations: string[];
  causation: 'unverified';
  /** Observations available for investigation, not mechanism support. */
  diagnosticEvidenceIds?: string[];
}
export interface HypothesisInput {
  /** Internal evidence model, never a public metadata/import API. */
  run: EngineeringRun;
  selection: { reportId: string; timingPathId: string };
  freshness: 'CAPTURED_SNAPSHOT' | 'STALE' | 'UNKNOWN';
  placement?: DefPlacementEvidence;
  congestion?: CongestionHotspotEvidence;
  diagnostics?: DiagnosticPathEvidence;
}
export interface HypothesisAssessment {
  schemaVersion: 1;
  policy: typeof HYPOTHESIS_POLICY;
  contextKey: string;
  selection: HypothesisInput['selection'];
  evidence: HypothesisEvidence[];
  findings: HypothesisFinding[];
  reasons: string[];
  limitations: string[];
  causation: 'unverified';
  diagnostics?: DiagnosticPathEvidence;
}
const sorted = (values: string[]) => [...new Set(values)].sort();
const present = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && !/[\x00-\x1f\x7f]/.test(s);
const sourceText = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s);
const sourceValid = (p: SpatialEvidenceProvenance | undefined) => !!p && present(p.fileName) && sourceText(p.excerpt) && Number.isSafeInteger(p.line) && p.line > 0;
const pathKey = (p: TimingPath) => JSON.stringify([p.startpoint,p.endpoint,p.group,p.pathType,p.provenance?.sourceLineStart,p.provenance?.sourceLineEnd]);
const limitations = ['HYPOTHESIS_IS_NOT_VERIFIED_CAUSE','COLOCATION_IS_NOT_ROUTING_DETOUR','CAPTURE_EVIDENCE_IS_NOT_LIVE_STATE','NO_ECO_IMPACT_OR_SIGNOFF_JUDGMENT','PATH_MEMBERSHIP_MAY_INCLUDE_CLOCK_TREE'];

/** Deterministic policy over repository-resolved evidence. The trusted server
 * resolves references, reads checksum-bound bytes and invokes existing parsers.
 * Verification labels, parser presentation diagnoses and optional path summary
 * totals are deliberately not authority for mechanisms in this policy. */
export function derivePathHypotheses(input: HypothesisInput): HypothesisAssessment {
  const { run, selection, placement, congestion } = input;
  const context = contextForAssertion(run.context), reasons: string[] = [], evidence: HypothesisEvidence[] = [];
  if (!context.complete) reasons.push('INCOMPLETE_CONTEXT');
  if (input.freshness !== 'CAPTURED_SNAPSHOT') reasons.push(input.freshness === 'STALE' ? 'STALE_EVIDENCE' : 'FRESHNESS_UNESTABLISHED');
  const reports = run.reports.filter(r => r.id === selection.reportId);
  if (reports.length !== 1) reasons.push('REPORT_REFERENCE_MISSING_OR_AMBIGUOUS');
  for (const report of run.reports) if (!contextsComparable(context,contextForReport(report,run.context))) reasons.push('MIXED_REPORT_CONTEXT');
  const report: ParsedReport | undefined = reports.length === 1 ? reports[0] : undefined;
  if (!report || !['parsed','partial'].includes(report.status || '') || !present(report.parserVersion)) reasons.push('PARSER_EVIDENCE_UNAVAILABLE');
  const paths = report?.metrics.timing_paths || [], selected = paths.filter(p => p.id === selection.timingPathId);
  const path = selected.length === 1 ? selected[0] : undefined;
  if (!path || paths.filter(p => pathKey(p) === pathKey(path)).length !== 1) reasons.push('PATH_REFERENCE_MISSING_OR_AMBIGUOUS');
  const p = path?.provenance;
  if (!p || p.parserVersion !== report?.parserVersion || !sourceText(p.excerpt)
    || ![p.sourceLineStart,p.sourceLineEnd,p.slackSourceLine].every(v => Number.isSafeInteger(v) && (v as number) > 0)
    || p.sourceLineEnd < p.sourceLineStart || p.slackSourceLine! < p.sourceLineStart || p.slackSourceLine! > p.sourceLineEnd
    || path?.reportSource !== report?.fileName) reasons.push('TIMING_PROVENANCE_UNAVAILABLE');
  if (!path || path.pathType !== 'Setup' || p?.timingScope !== 'setup' || !present(path.startpoint) || !present(path.endpoint) || !present(path.group)) reasons.push('SETUP_PATH_IDENTITY_UNPROVEN');
  if (!path?.pathElements?.length || !path.pathElements.every(e=>present(e.pin) && Number.isFinite(e.incr) && Number.isFinite(e.path))) reasons.push('PATH_ELEMENTS_UNAVAILABLE_OR_INVALID');
  const original = p?.originalSlack;
  const normalized = original && Number.isFinite(original.value) && (original.unit === null || ['ns','ps','us'].includes(original.unit))
    ? normalizeEngineeringQuantity(original.value,'ns',original.unit || p?.timeUnitContext || 'ns') : null;
  const displayed = path ? normalizeEngineeringQuantity(path.slack,'ns','ns') : null;
  const canonical = p?.canonicalSlack;
  if (!normalized || !displayed || !canonical || canonical.unit !== 'ns' || !Number.isFinite(canonical.value)
    || normalized.value !== canonical.value || displayed.value !== canonical.value) reasons.push('SLACK_MISSING_UNSUPPORTED_OR_CONFLICTING');
  if (canonical && path?.status && path.status !== (canonical.value < 0 ? 'VIOLATED' : 'MET')) reasons.push('SLACK_STATUS_CONFLICT');
  const twin = buildTwin(run,input.freshness === 'STALE');
  if (twin.metrics.some(m => m.state === 'conflicting' && m.evidence.some(e => e.measurement?.timingScope === 'setup'))) reasons.push('CONFLICTING_SETUP_EVIDENCE');
  const timingUsable = reasons.length === 0 && !!path && !!report && !!p && !!canonical;
  const pathEntity = report && path ? entityId(run.id,report.id,'path',String(paths.indexOf(path))) : entityId(run.id,selection.reportId,selection.timingPathId);
  // Reuse existing graph identity/lineage, rather than constructing another graph.
  if (timingUsable && !buildGraph(run).nodes.some(n => n.id === pathEntity && n.type === 'path')) reasons.push('PATH_LINEAGE_UNAVAILABLE');
  let slackId: string | undefined, negativeId: string | undefined, relationshipId: string | undefined;
  if (timingUsable && reasons.length === 0) {
    slackId = entityId(pathEntity,'reported_setup_slack',String(p!.slackSourceLine));
    const provenance = [{fileName:report!.fileName,lineStart:p!.sourceLineStart,lineEnd:p!.sourceLineEnd,method:p!.parserVersion}];
    evidence.push({id:slackId,kind:'FACT',statement:'The selected capture reports setup slack.',contextKey:context.key,relatedEntities:[pathEntity],sourceEvidenceIds:[],provenance,
      measurement:{metric:'reported_path_slack',value:canonical!.value,unit:'ns',scope:'setup'}});
    if (canonical!.value < 0) {
      negativeId = entityId(slackId,'negative');
      evidence.push({id:negativeId,kind:'DERIVED_RESULT',statement:'The canonical reported setup slack is below zero.',contextKey:context.key,relatedEntities:[pathEntity],sourceEvidenceIds:[slackId],provenance});
    }
  }
  const spatialReasons: string[] = [];
  if (!placement || placement.state !== 'observed' || !placement.placements.length) spatialReasons.push('PLACEMENT_UNAVAILABLE_OR_PARTIAL');
  if (!congestion || congestion.state !== 'observed' || !congestion.hotspots.length) spatialReasons.push('HOTSPOT_GEOMETRY_UNAVAILABLE_OR_PARTIAL');
  if (placement && !contextsComparable(context,placement.context) || congestion && !contextsComparable(context,congestion.context)) spatialReasons.push('SPATIAL_CONTEXT_MISMATCH');
  if (placement && (!Number.isSafeInteger(placement.unitsPerMicron) || placement.unitsPerMicron! <= 0 || !placement.placements.every(x => sourceValid(x.provenance) && x.provenance.method === 'def-components-v1'
    && x.unitsPerMicron === placement.unitsPerMicron && x.locationDbu.length === 2 && x.locationDbu.every(Number.isSafeInteger)
    && x.locationMicrons.length === 2 && x.locationMicrons.every(Number.isFinite) && x.locationMicrons.every((v,i) => v === x.locationDbu[i]/x.unitsPerMicron)))) spatialReasons.push('PLACEMENT_UNITS_OR_PROVENANCE_INVALID');
  if (congestion && (!congestion.hotspots.every(h => sourceValid(h.provenance) && ['congestion-bbox-v1','openroad-congestion-tr-v1'].includes(h.provenance.method)
    && h.bboxMicrons.length === 4 && h.bboxMicrons.every(Number.isFinite) && h.bboxMicrons[0] <= h.bboxMicrons[2] && h.bboxMicrons[1] <= h.bboxMicrons[3])
    || new Set(congestion.hotspots.map(h=>h.id)).size !== congestion.hotspots.length)) spatialReasons.push('HOTSPOT_UNITS_OR_PROVENANCE_INVALID');
  if (timingUsable && reasons.length === 0 && !spatialReasons.length) {
    const relationship = correlateTimingPlacementCongestion({path:path!,context:run.context},placement!,congestion!);
    if (relationship.state === 'SUPPORTED' && relationship.timingPathId === path!.id) {
      const sources: HypothesisEvidence[] = [];
      for (const name of relationship.matchingInstances) {
        const resolution = relationship.identityResolutions!.find(r=>r.staName === name)!;
        const x = placement!.placements.find(x=>x.instanceName === resolution.physicalName)!;
        sources.push({id:entityId(context.key,'placement',x.provenance.fileName,String(x.provenance.line),x.instanceName),kind:'FACT',statement:'A reported path instance has observed DEF placement.',contextKey:context.key,
          relatedEntities:[pathEntity,x.instanceName],sourceEvidenceIds:[],geometry:{pointMicrons:[...x.locationMicrons]},provenance:[{fileName:x.provenance.fileName,lineStart:x.provenance.line,lineEnd:x.provenance.line,method:x.provenance.method}]});
      }
      for (const id of relationship.hotspotIds) {
        const h = congestion!.hotspots.find(h=>h.id===id)!;
        sources.push({id:entityId(context.key,'hotspot',h.provenance.fileName,String(h.provenance.line),h.id),kind:'FACT',statement:'A congestion marker has an observed micron bounding box.',contextKey:context.key,
          relatedEntities:[h.id],sourceEvidenceIds:[],geometry:{bboxMicrons:[...h.bboxMicrons]},provenance:[{fileName:h.provenance.fileName,lineStart:h.provenance.line,lineEnd:h.provenance.line,method:h.provenance.method}]});
      }
      evidence.push(...sources);
      relationshipId = entityId(pathEntity,'spatial_colocation',...sources.map(s=>s.id).sort());
      evidence.push({id:relationshipId,kind:'RELATIONSHIP',statement:relationship.relationship!,contextKey:context.key,
        relatedEntities:sorted([pathEntity,...relationship.matchingInstances,...relationship.hotspotIds]),sourceEvidenceIds:sorted(sources.map(s=>s.id)),provenance:sources.flatMap(s=>s.provenance)});
    } else spatialReasons.push('PATH_SPATIAL_ASSOCIATION_UNPROVEN');
  }
  const routingSupport = negativeId && relationshipId ? [slackId!,negativeId,relationshipId] : [];
  const routingMissing = sorted(['VALIDATED_DATA_CELL_NET_DELAY_DECOMPOSITION','ROUTED_NET_DETOUR_REFERENCE',...reasons,...spatialReasons,
    ...(!negativeId ? ['NEGATIVE_SETUP_CONDITION_UNPROVEN'] : []),...(!relationshipId ? ['PATH_SPATIAL_ASSOCIATION_UNPROVEN'] : [])]);
  const categoryMissing: Record<HypothesisCategory,string[]> = {
    ROUTING_DETOUR_CONGESTION:routingMissing,
    DRIVER_SLEW_HIGH_FANOUT:['VALIDATED_PER_DRIVER_SLEW','COMPATIBLE_TRANSITION_LIMIT','VALIDATED_PATH_FANOUT','DEFENSIBLE_FANOUT_REFERENCE'],
    CLOCK_SKEW_ANOMALY:['VALIDATED_LAUNCH_CAPTURE_CLOCK_LATENCIES','COMPATIBLE_CLOCK_ROLE_SEMANTICS','DEFENSIBLE_CLOCK_SKEW_REFERENCE'],
  };
  const intents: Record<HypothesisCategory,HypothesisFinding['suggestedInvestigation']['intent']> = {
    ROUTING_DETOUR_CONGESTION:'REVIEW_ROUTE_AND_DELAY_EVIDENCE',DRIVER_SLEW_HIGH_FANOUT:'REVIEW_DRIVER_MEASUREMENTS_AND_LIMITS',CLOCK_SKEW_ANOMALY:'REVIEW_CLOCK_ROLES_AND_REFERENCE',
  };
  const findings = HYPOTHESIS_CATEGORIES.map(category => {
    const routing = category === 'ROUTING_DETOUR_CONGESTION', supportedRelationship = routing && routingSupport.length > 0;
    return {schemaVersion:1 as const,policy:HYPOTHESIS_POLICY,id:entityId(HYPOTHESIS_POLICY,'1',context.key,pathEntity,category),kind:'HYPOTHESIS' as const,category,
      state:supportedRelationship ? 'INCONCLUSIVE' as const : 'UNSUPPORTED' as const,confidence:supportedRelationship ? 'LOW' as const : 'NONE' as const,confidenceCeiling:supportedRelationship ? 'LOW' as const : 'NONE' as const,
      triggerMetrics:routing && slackId ? [{evidenceId:slackId,metric:'reported_path_slack' as const,value:canonical!.value,unit:'ns' as const}] : [],
      supportingEvidence:routing ? sorted(routingSupport) : [],contradictingEvidence:routing && slackId && !negativeId ? [slackId] : [],missingEvidence:sorted([...categoryMissing[category],...(!routing ? reasons : [])]),
      relatedEntities:sorted([pathEntity,...(supportedRelationship ? evidence.find(e=>e.id===relationshipId)!.relatedEntities : [])]),
      suggestedInvestigation:{kind:'RECOMMENDATION' as const,risk:'read_only' as const,intent:intents[category],executable:false as const,prerequisites:sorted(categoryMissing[category])},
      limitations:[...limitations],causation:'unverified' as const};
  }).sort((a,b)=>a.category.localeCompare(b.category));
  let acceptedDiagnostics: DiagnosticPathEvidence | undefined;
  if (input.diagnostics) {
    const diagnosticReasons = timingUsable && reasons.length === 0 && path && report
      ? validatePathDiagnostics(input.diagnostics,{path,reportId:report.id,context:run.context}) : ['DIAGNOSTIC_TIMING_BINDING_UNPROVEN'];
    reasons.push(...diagnosticReasons);
    if (!diagnosticReasons.length) {
      acceptedDiagnostics = structuredClone(input.diagnostics);
      for (const m of input.diagnostics.measurements.filter(m=>m.state === 'observed')) {
        const sources = [m.provenance.source,m.provenance.heading,m.provenance.unitSource,m.provenance.netSource,m.provenance.clockSource].filter(x=>!!x);
        evidence.push({id:m.id,kind:'FACT',statement:`The selected capture reports ${m.metric}.`,contextKey:context.key,
          relatedEntities:sorted([pathEntity,...[m.association.pin,m.association.net,m.association.clock].filter((s): s is string=>!!s)]),sourceEvidenceIds:[],
          provenance:sources.map(s=>({fileName:s.fileName,lineStart:s.line,lineEnd:s.line,method:m.provenance.method})),diagnosticMeasurement:structuredClone(m)});
      }
      for (const f of findings) {
        const metrics = f.category === 'ROUTING_DETOUR_CONGESTION' ? ['pin_step_delay','pin_cumulative_time','data_arrival','data_required']
          : f.category === 'DRIVER_SLEW_HIGH_FANOUT' ? ['pin_slew','pin_fanout','pin_capacitance']
          : ['clock_edge_time','clock_source_latency','clock_network_latency','clock_cumulative_time','clock_uncertainty_adjustment','clock_crpr_adjustment','explicit_clock_skew'];
        (f as HypothesisFinding).diagnosticEvidenceIds = evidence.filter(e=>e.diagnosticMeasurement && metrics.includes(e.diagnosticMeasurement.metric)).map(e=>e.id).sort();
      }
    }
  }
  return {schemaVersion:1,policy:HYPOTHESIS_POLICY,contextKey:context.key,selection:{...selection},evidence:evidence.sort((a,b)=>a.id.localeCompare(b.id)),findings,
    ...(acceptedDiagnostics ? {diagnostics:acceptedDiagnostics} : {}),
    reasons:sorted([...reasons,...spatialReasons]),limitations:[...limitations,...(report?.status === 'partial' ? ['REPORT_GLOBAL_EVIDENCE_PARTIAL'] : [])],causation:'unverified'};
}
