import type { CorrelationResult, DesignMetrics, DesignSnapshot, MetricSource, ParsedReport, RootCause } from '../types';
import { METRIC_DEFINITIONS, formatCanonicalQuantity, type MetricKey } from './evidenceContract';
import { resolveMetricEvidence, type MetricResolution } from './metricResolution';

// Spatial correlation has a deliberately narrower contract than scalar report
// reconciliation. Re-export it from the established correlation boundary so
// consumers cannot confuse generic UI coordinates with physical evidence.
export { correlateTimingPlacementCongestion } from './spatialEvidence';
export type { CongestionHotspotEvidence, DefPlacementEvidence, TimingSpatialEvidence } from './spatialEvidence';

function empty(): DesignMetrics {
  return { wns: 'N/A', tns: 'N/A', whs: 'N/A', ths: 'N/A', violating_paths: 'N/A', setup_violations: 'N/A', hold_violations: 'N/A', congestion: 'N/A', routing_overflow: 'N/A', congestion_percent: 'N/A', ir_drop: 'N/A', drc_count: 'N/A', health_score: 0, timing_paths: [], timing_clusters: [], coordinates: [], hotspots: 0, confidence: 'MINIMAL', confidence_score: 0, confidence_explanations: [], parser_logs: [], metric_sources: {}, metric_resolutions: [] };
}
function source(resolution: MetricResolution, reports: ParsedReport[]): MetricSource {
  const first = resolution.evidence[0];
  const report = reports.find(item => item.id === first?.reportId);
  return { fileName: report?.fileName || 'Unavailable', reportType: report?.type || 'unknown', reportId: report?.id, evidenceIds: resolution.evidence.map(item => item.id), contextKey: resolution.contextKey,
    aggregation: resolution.operation === 'direct' ? 'DIRECT' : resolution.operation === 'corroborated' ? 'CORROBORATED' : 'UNRESOLVED' };
}
function rootCause(type: string, metric: string, value: string, report: ParsedReport): RootCause {
  return { id: `observed-${report.id}-${metric}`, title: `Observed ${type} condition`, confidence: 'LOW', evidence: [`Observed ${metric} = ${value} in ${report.fileName}.`, 'This is a deterministic threshold alert, not a verified causal diagnosis.'], relatedReports: [report.type], impact: 'Requires engineering review before any signoff conclusion.', recoverySequence: ['Inspect the source report evidence.', 'Run the appropriate authorized EDA validation before acting.'], secondaryContributors: [], engineeringNotes: 'No causal attribution or ECO outcome is implied.' };
}

/** Uses the same exact-or-conflict resolver as the Digital Twin. */
export function correlateReports(reports: ParsedReport[]): DesignSnapshot {
  const usable = reports.filter(report => report.status !== 'rejected');
  const metrics = empty(), resolutions = resolveMetricEvidence(usable), causes: RootCause[] = [];
  const resolvedContexts = new Set(resolutions.map(item => item.contextKey));
  const incompleteContext = resolutions.some(item => !item.contextComplete);
  const untrustedMixedDomains = usable.length > 1 && usable.some(report => !report.ingestionIdentity) && new Set(usable.map(report => report.type)).size > 1;
  const crossContext = resolvedContexts.size > 1 || untrustedMixedDomains;
  if (crossContext) metrics.parser_logs!.push(`Excluded automatic aggregation: ${resolvedContexts.size} complete/unknown report contexts require explicit selection.`);
  const byMetric = new Map<string, MetricResolution[]>();
  for (const resolution of resolutions) byMetric.set(resolution.metric, [...(byMetric.get(resolution.metric) || []), resolution]);
  for (const [metric, values] of byMetric) {
    const property = metric as keyof DesignMetrics;
    const compatible = !crossContext && values.length === 1 ? values[0] : undefined;
    if (!compatible) {
      metrics.parser_logs!.push(`Excluded automatic aggregation for ${metric}: ${values.length} measurement contexts require explicit selection.`);
      continue;
    }
    metrics.metric_resolutions!.push({ metric, state: compatible.state, value: compatible.value, unit: compatible.unit, contextKey: compatible.contextKey, evidenceIds: compatible.evidence.map(item => item.id), reasons: compatible.reasons });
    metrics.metric_sources![metric] = source(compatible, usable);
    if (compatible.state === 'known' && compatible.value !== null && compatible.unit) (metrics as unknown as Record<string, unknown>)[property] = formatCanonicalQuantity(compatible.value, compatible.unit);
    else if (compatible.state === 'conflicting') metrics.parser_logs!.push(`Conflicting ${metric} evidence; no dashboard scalar was selected.`);
  }
  const pathPopulation = resolutions.find(resolution => resolution.metric === 'setup_violations' && resolution.state === 'known' && resolution.value !== null && resolution.unit === 'count'
    && resolution.evidence.some(ref => usable.find(report => report.id === ref.reportId)?.observations?.[ref.observationIndex]?.measurement?.countBasis === 'paths'));
  if (!crossContext && pathPopulation) metrics.violating_paths = formatCanonicalQuantity(pathPopulation.value!, 'count');
  for (const report of usable) { metrics.timing_paths!.push(...(report.metrics.timing_paths || [])); metrics.coordinates!.push(...(report.metrics.coordinates || [])); metrics.parser_logs!.push(...(report.warnings || [])); }
  metrics.timing_paths = metrics.timing_paths!.slice(0, 1000); metrics.coordinates = metrics.coordinates!.slice(0, 1000);
  const eligible = (metric: MetricKey) => crossContext ? undefined : resolutions.find(item => item.metric === metric && item.state === 'known' && item.value !== null && item.evidence.length > 0);
  const alert = (metric: MetricKey, type: string, test: (value: number) => boolean, label: string = metric) => {
    const value = eligible(metric); if (!value || !test(value.value!)) return;
    const report = usable.find(item => item.id === value.evidence[0].reportId); if (report) causes.push(rootCause(type, label, formatCanonicalQuantity(value.value!, value.unit!), report));
  };
  alert('wns', 'timing', value => value < 0, 'WNS'); alert('congestion', 'congestion', value => value > 0, 'maximum overflow'); alert('ir_drop', 'IR-drop', value => value > 0, 'IR drop'); alert('drc_count', 'DRC', value => value > 0, 'DRC count');
  const wns = eligible('wns'), ir = eligible('ir_drop');
  const correlations: CorrelationResult[] = wns && ir && wns.value! < 0 && ir.value! > 0 ? [{ sourceType: 'ir', targetType: 'setup', relationship: 'IR drop and timing co-observed', confidence: 25, description: 'Both facts were observed in one resolved measurement context. This is co-occurrence, not proof that IR drop caused timing degradation.' }] : [];
  const resolvedCount = resolutions.filter(item => item.state === 'known' || item.state === 'partial').length;
  metrics.confidence_score = usable.length ? Math.min(70, resolvedCount * 12) : 0; metrics.confidence = resolvedCount ? 'LOW' : 'MINIMAL';
  metrics.confidence_explanations = ['Only canonical, context-scoped report evidence is reconciled. This is not signoff confidence.', ...metrics.parser_logs!];
  return { metrics, correlations, rootCauses: causes.sort((a, b) => a.id.localeCompare(b.id)), confidenceScore: metrics.confidence_score, sessionSummary: usable.length ? `Reconciled ${usable.length} accepted report(s); ${resolvedCount} metric measurement(s) have evidence.` : 'No accepted reports available for reconciliation.' };
}
