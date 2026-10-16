import type { MetricObservation, ParsedReport } from '../types';
import { METRIC_DEFINITIONS, qualifiedMeasurementKey, type CanonicalUnit, type MetricKey, isMetricKey, validateCanonicalMetric } from './evidenceContract';
import { contextForReport, type ContextAssertion } from './contextPolicy';

export type ResolutionState = 'known' | 'partial' | 'unknown' | 'conflicting' | 'unsupported' | 'rejected';
export interface EvidenceReference { id: string; reportId: string; reportIndex: number; observationIndex: number; }
export interface MetricResolution {
  metric: MetricKey;
  measurementKey: string;
  contextKey: string;
  state: ResolutionState;
  value: number | null;
  unit: CanonicalUnit | null;
  operation: 'direct' | 'corroborated' | 'unresolved';
  evidence: EvidenceReference[];
  reasons: string[];
  contextComplete: boolean;
}
export type ResolutionContext = ContextAssertion;
type Group = { metric: MetricKey; measurementKey: string; contextKey: string; complete: boolean; engineeringComplete: boolean; refs: EvidenceReference[]; observations: MetricObservation[]; reasons: Set<string>; issueStates: Set<'unsupported' | 'rejected'> };

/** Missing identity remains visible but never grants automatic equivalence. */
export function resolveMetricEvidence(reports: ParsedReport[], assertedContext?: ResolutionContext): MetricResolution[] {
  const groups = new Map<string, Group>();
  const getGroup = (report: ParsedReport, reportIndex: number, metric: MetricKey, measurementKey: string) => {
    const context = contextForReport(report, assertedContext);
    // Missing identity never permits corroboration, but values sharing the
    // same explicitly parsed engineering context still need one conflict set.
    // Otherwise conflicting local reports would be hidden as unrelated facts.
    const locality = context.engineeringComplete ? '' : `${report.ingestionIdentity?.eventId || report.id}:${reportIndex}`;
    const key = `${context.key}\u001f${locality}\u001f${measurementKey}`;
    let group = groups.get(key);
    if (!group) { group = { metric, measurementKey, contextKey: context.key, complete: context.complete, engineeringComplete: context.engineeringComplete, refs: [], observations: [], reasons: new Set(), issueStates: new Set() }; groups.set(key, group); }
    if (!context.complete) group.reasons.add('Measurement context is incomplete; automatic reduction is unavailable.');
    return group;
  };
  reports.forEach((report, reportIndex) => {
    for (const [issueIndex, issue] of (report.metricIssues || []).entries()) {
      if (!isMetricKey(issue.metric)) continue;
      const definition = METRIC_DEFINITIONS[issue.metric];
      const group = getGroup(report, reportIndex, issue.metric, qualifiedMeasurementKey(issue.metric, definition.canonicalUnit, { timingScope: definition.timingScope, statistic: definition.statistic }, report.type));
      group.refs.push({ id: JSON.stringify([report.ingestionIdentity?.eventId || report.id, 'issue', issueIndex]), reportId: report.id, reportIndex, observationIndex: -1 });
      group.issueStates.add(issue.state);
      group.reasons.add(issue.state === 'unsupported' ? 'An unsupported extraction exists in this measurement context.' : 'A rejected extraction exists in this measurement context.');
    }
    for (const [observationIndex, observation] of (report.observations || []).entries()) {
      if (!isMetricKey(observation.metric)) continue;
      const definition = METRIC_DEFINITIONS[observation.metric];
      const group = getGroup(report, reportIndex, observation.metric, qualifiedMeasurementKey(observation.metric, definition.canonicalUnit, observation.measurement, report.type));
      group.refs.push({ id: JSON.stringify([report.ingestionIdentity?.eventId || report.id, 'observation', observationIndex]), reportId: report.id, reportIndex, observationIndex });
      const valid = report.status !== 'rejected' && observation.state === 'observed' && (observation.kind === 'OBSERVED_FACT' || observation.kind === 'DERIVED_FACT')
        && validateCanonicalMetric(observation.metric, observation.value, observation.unit) && observation.quantity === definition.quantity;
      if (valid) group.observations.push(observation);
      else { group.issueStates.add('rejected'); group.reasons.add('Canonical observation violates the metric registry or source status.'); }
      if (observation.measurement?.quality === 'partial') observation.measurement.reasons.forEach(reason => group.reasons.add(reason));
    }
  });
  return [...groups.values()].map((group): MetricResolution => {
    const evidence = [...group.refs].sort((a, b) => a.id.localeCompare(b.id));
    const reasons = [...group.reasons].sort();
    if (!group.observations.length) {
      const state: ResolutionState = group.issueStates.has('rejected') ? 'rejected' : group.issueStates.has('unsupported') ? 'unsupported' : 'unknown';
      return { metric: group.metric, measurementKey: group.measurementKey, contextKey: group.contextKey, contextComplete: group.complete, state, value: null, unit: null, operation: 'unresolved' as const, evidence, reasons };
    }
    const values = new Set(group.observations.map(item => item.value));
    if (values.size > 1) return { metric: group.metric, measurementKey: group.measurementKey, contextKey: group.contextKey, contextComplete: group.complete, state: 'conflicting' as const, value: null, unit: null, operation: 'unresolved' as const, evidence, reasons: [...reasons, 'Same qualified measurement has conflicting canonical values.'] };
    const hasIssue = group.issueStates.size > 0;
    // A single local observation may be known directly. Missing tenant scope
    // only prevents automatic multi-report corroboration/reduction.
    const partial = (!group.complete && (!group.engineeringComplete || group.observations.length > 1)) || hasIssue || group.observations.some(item => item.measurement?.quality === 'partial');
    return { metric: group.metric, measurementKey: group.measurementKey, contextKey: group.contextKey, contextComplete: group.complete,
      state: partial ? 'partial' as const : 'known' as const, value: group.observations[0].value, unit: METRIC_DEFINITIONS[group.metric].canonicalUnit,
      operation: group.complete && group.observations.length > 1 && !hasIssue ? 'corroborated' as const : 'direct' as const, evidence, reasons };
  }).sort((a, b) => a.measurementKey.localeCompare(b.measurementKey) || a.contextKey.localeCompare(b.contextKey));
}

export function coveredDomains(reports: ParsedReport[], assertedContext?: ResolutionContext): Set<string> {
  const domains = new Set<string>();
  for (const resolution of resolveMetricEvidence(reports, assertedContext)) if (resolution.state === 'known' || resolution.state === 'partial' || resolution.state === 'conflicting') domains.add(METRIC_DEFINITIONS[resolution.metric].domain);
  return domains;
}
