import type { ParsedReport, ReportType } from '../../types';
import { METRIC_DEFINITIONS, normalizeMetricValue, type MetricKey } from '../evidenceContract';
import { coveredDomains, resolveMetricEvidence } from '../metricResolution';
import { contextForReport, contextsComparable } from '../contextPolicy';
import {
  type DesignTwin, type EngineeringRun, type EvidenceDecision, type EvidenceGraph,
  type GraphNode, type MetricDelta, type MetricObservation, type RunContext,
  type TwinMetric, entityId,
} from './model';

/** Compatibility entry point; normalization remains owned by evidenceContract. */
export function normalizeMetric(metric: string, input: unknown): { value: number; unit: string } | null {
  const normalized = normalizeMetricValue(metric, input);
  return normalized ? { value: normalized.value, unit: normalized.unit } : null;
}

export function createRun(reports: ParsedReport[], context: RunContext, id: string, label: string, createdAt: string): EngineeringRun {
  if (!reports.length || reports.length > 100) throw new Error('A run requires 1–100 reports.');
  if (!id.trim() || !label.trim() || !Number.isFinite(Date.parse(createdAt))) throw new Error('Run identity, label and date are required.');
  for (const key of ['design', 'stage', 'corner', 'mode'] as const) if (!context[key]?.trim() || context[key].length > 200) throw new Error(`Specify the run ${key} (maximum 200 characters).`);
  const normalized = Object.fromEntries(Object.entries(context).map(([key, value]) => [key, value.trim()])) as RunContext;
  const ids = new Set<string>(), reportedRuns = new Set<string>(), sourceContexts = new Set<string>();
  for (const report of reports) {
    if (report.status === 'rejected') throw new Error(`Rejected report cannot enter engineering memory: ${report.fileName}`);
    if (ids.has(report.id)) throw new Error(`Duplicate report identity: ${report.fileName}`);
    ids.add(report.id);
    if (report.runId) reportedRuns.add(report.runId);
    const identity = report.ingestionIdentity;
    if (identity) sourceContexts.add(JSON.stringify([identity.ownerId || null, identity.context.projectId || null, identity.context.workspaceId || null, report.runId || identity.context.runId || null, report.scenario || identity.context.scenario || null]));
    for (const [field, key] of [['designName', 'design'], ['corner', 'corner'], ['mode', 'mode'], ['stage', 'stage'], ['scenario', 'scenario']] as const) {
      const value = report[field] || report.ingestionIdentity?.context[key];
      if (value && normalized[key] && !['unknown', 'n/a', 'not_available'].includes(value.toLowerCase()) && value !== normalized[key]) throw new Error(`${report.fileName}: reported ${field} "${value}" conflicts with run ${key} "${normalized[key]}".`);
    }
  }
  if (reportedRuns.size > 1) throw new Error('Reports from different source runs cannot be saved as one run.');
  if (sourceContexts.size > 1) throw new Error('Reports from different owner/project/run/scenario contexts cannot be saved as one run.');
  return { id, label: label.trim(), createdAt, context: normalized, contextOrigin: 'user_asserted', reports: structuredClone(reports).map(report => ({ ...report, content: '' })).sort((a, b) => a.id.localeCompare(b.id)) };
}

/** Project every parser observation, regardless of its source report family. */
export function observations(run: EngineeringRun): MetricObservation[] {
  const result: MetricObservation[] = [];
  for (const report of run.reports) {
    if (report.observations?.length) {
      report.observations.forEach((item, index) => {
        const definition = METRIC_DEFINITIONS[item.metric as MetricKey];
        if (!definition) return;
        const valid = item.schemaVersion === 1 && item.quantity === definition.quantity && item.unit === definition.canonicalUnit && Number.isFinite(item.value);
        result.push({ id: entityId(run.id, report.id, 'observation', String(index)), runId: run.id, reportId: report.id, fileName: report.fileName,
          domain: report.type, metric: item.metric, quantity: definition.quantity, raw: `${item.original.value}${item.original.unit || ''}`,
          value: valid ? item.value : null, unit: valid ? item.unit : null, kind: item.kind === 'DERIVED_FACT' ? 'derived' : 'observed',
          evidenceState: !valid ? 'unknown' : item.measurement?.quality === 'partial' || report.metricIssues?.some(issue => issue.metric === item.metric && issue.state === 'rejected') ? 'partial' : 'observed', original: { value: item.original.value, unit: item.original.unit },
          measurement: item.measurement ? structuredClone(item.measurement) : undefined,
          provenance: { method: item.source.method, line: item.source.line, text: item.source.text, parserVersion: item.source.parserVersion },
          sourceContext: { design: report.designName || report.ingestionIdentity?.context.design, runId: report.runId || report.ingestionIdentity?.context.runId, stage: report.stage || report.ingestionIdentity?.context.stage, corner: report.corner || report.ingestionIdentity?.context.corner, mode: report.mode || report.ingestionIdentity?.context.mode, scenario: report.scenario || report.ingestionIdentity?.context.scenario } });
        result[result.length - 1].ingestionIdentity = report.ingestionIdentity ? structuredClone(report.ingestionIdentity) : undefined;
      });
      continue;
    }
    // Legacy scalars can be displayed as partial derived evidence only.
    for (const [metric, raw] of Object.entries(report.metrics)) {
      const definition = METRIC_DEFINITIONS[metric as MetricKey];
      const normalized = definition && typeof raw === 'string' ? normalizeMetricValue(metric, raw) : null;
      if (!definition || !normalized) continue;
      result.push({ id: entityId(run.id, report.id, 'legacy', metric), runId: run.id, reportId: report.id, fileName: report.fileName, domain: report.type, metric,
        quantity: definition.quantity, raw: raw as string, value: normalized.value, unit: normalized.unit, kind: 'derived', evidenceState: 'partial', original: { value: null, unit: null },
        provenance: { method: 'legacy-normalized-metric', line: null, text: null, parserVersion: null } });
    }
  }
  return result.sort((a, b) => a.id.localeCompare(b.id));
}

export function buildTwin(run: EngineeringRun, stale = false): DesignTwin {
  const projected = observations(run);
  const byRef = new Map<string, MetricObservation>();
  run.reports.forEach((report) => report.observations?.forEach((_item, index) => {
    const observation = projected.find(value => value.reportId === report.id && value.id === entityId(run.id, report.id, 'observation', String(index)));
    if (observation) byRef.set(`${report.id}:${index}`, observation);
  }));
  // A local Memory run ID is a container identity, never source evidence.
  const resolutionContext = { ...run.context };
  const metrics: TwinMetric[] = resolveMetricEvidence(run.reports, resolutionContext).map(resolution => {
    const evidence = resolution.evidence.map(ref => byRef.get(`${ref.reportId}:${ref.observationIndex}`)).filter((item): item is MetricObservation => !!item);
    const state: TwinMetric['state'] = resolution.state === 'known' ? (stale ? 'stale' : 'known') : resolution.state;
    return { domain: evidence[0]?.domain || 'unknown', metric: resolution.metric, measurementKey: resolution.measurementKey, state,
      value: state === 'known' || state === 'stale' || state === 'partial' ? resolution.value : null,
      unit: state === 'known' || state === 'stale' || state === 'partial' ? resolution.unit : null, evidence };
  }).filter(metric => metric.evidence.length > 0);
  const domains = coveredDomains(run.reports, resolutionContext);
  const missingDomains = [
    ...(!metrics.some(metric => metric.metric === 'wns' || metric.metric === 'tns') ? ['setup timing'] : []),
    ...(!metrics.some(metric => metric.metric === 'whs' || metric.metric === 'ths') ? ['hold timing'] : []),
    ...['congestion', 'ir', 'power', 'drc', 'cts'].filter(domain => !domains.has(domain)),
  ];
  const source = run.reports[0];
  const context = { ...run.context, runId: run.context.runId || source?.runId || source?.ingestionIdentity?.context.runId, scenario: run.context.scenario || source?.scenario || source?.ingestionIdentity?.context.scenario };
  return { runId: run.id, context, metrics, missingDomains, signoff: 'not_evaluated' };
}

export function compareRuns(before: EngineeringRun, after: EngineeringRun): MetricDelta[] {
  if (before.id === after.id) throw new Error('Select two distinct runs.');
  for (const key of ['design', 'corner', 'mode', 'stage', 'scenario', 'ownerId', 'projectId', 'workspaceId'] as const) if ((before.context[key] || null) !== (after.context[key] || null)) throw new Error(`Cannot compare runs with different ${key}.`);
  const sourceContexts = (run: EngineeringRun) => run.reports.map(report => contextForReport(report));
  const leftContexts = sourceContexts(before), rightContexts = sourceContexts(after);
  const sourcesComparable = leftContexts.length > 0 && rightContexts.length > 0
    && leftContexts.every(context => context.complete) && rightContexts.every(context => context.complete)
    && leftContexts.every(context => contextsComparable(leftContexts[0], context))
    && rightContexts.every(context => contextsComparable(rightContexts[0], context))
    && contextsComparable(leftContexts[0], rightContexts[0], true);
  const left = buildTwin(before).metrics, right = buildTwin(after).metrics;
  const keys = [...new Set([...left, ...right].map(metric => metric.measurementKey))].sort();
  return keys.map(measurementKey => {
    const prior = left.find(item => item.measurementKey === measurementKey), next = right.find(item => item.measurementKey === measurementKey), item = prior || next!;
    const comparable = sourcesComparable && ['known', 'stale'].includes(prior?.state || '') && ['known', 'stale'].includes(next?.state || '') && prior?.unit === next?.unit;
    const delta = comparable ? next!.value! - prior!.value! : null;
    const definition: import('../evidenceContract').MetricDefinition | undefined = METRIC_DEFINITIONS[item.metric as MetricKey];
    const higherBetter = definition?.higherBetter;
    const trend = delta === null ? 'unknown' : delta === 0 ? 'unchanged' : higherBetter === undefined ? 'changed' : (delta > 0) === higherBetter ? 'improved' : 'regressed';
    return { domain: item.domain, metric: item.metric, measurementKey, before: prior?.value ?? null, after: next?.value ?? null, delta, unit: comparable ? prior!.unit : null, trend };
  });
}

export function buildGraph(run: EngineeringRun): EvidenceGraph {
  const nodes = new Map<string, GraphNode>(), edges: EvidenceGraph['edges'] = [];
  const add = (type: GraphNode['type'], id: string, label: string, properties: GraphNode['properties'] = {}, kind: GraphNode['kind'] = 'observed') => {
    const existing = nodes.get(id);
    if (!existing) nodes.set(id, { id, type, label, runId: run.id, properties, kind });
    else if (type === 'cell') {
      const pins = [...new Set([...(Array.isArray(existing.properties.reportedPins) ? existing.properties.reportedPins : []), ...(Array.isArray(properties.reportedPins) ? properties.reportedPins : [])])].sort();
      const types = [...new Set([...(Array.isArray(existing.properties.reportedTypes) ? existing.properties.reportedTypes : []), ...(Array.isArray(properties.reportedTypes) ? properties.reportedTypes : []), String(properties.reportedType || '')].filter(Boolean))].sort();
      existing.properties = { ...existing.properties, reportedPins: pins, reportedType: types.join('|'), reportedTypes: types };
    }
    return id;
  };
  const edge = (from: string, to: string, relation: string, kind: GraphNode['kind'] = 'observed') => edges.push({ from, to, relation, kind });
  const runNode = add('run', entityId(run.id), run.label, { ...run.context, contextOrigin: run.contextOrigin });
  for (const report of [...run.reports].sort((a, b) => a.id.localeCompare(b.id))) {
    const reportNode = add('report', entityId(run.id, report.id), report.fileName, { domain: report.type, design: report.designName || report.ingestionIdentity?.context.design || null, sourceRunId: report.runId || report.ingestionIdentity?.context.runId || null, stage: report.stage || report.ingestionIdentity?.context.stage || null, corner: report.corner || report.ingestionIdentity?.context.corner || null, mode: report.mode || report.ingestionIdentity?.context.mode || null, scenario: report.scenario || report.ingestionIdentity?.context.scenario || null, parserVersion: report.parserVersion || null, status: report.status || 'unknown', ingestionIdentity: report.ingestionIdentity ? JSON.stringify(report.ingestionIdentity) : null }); edge(reportNode, runNode, 'OBSERVED_IN');
    for (const [index, path] of (report.metrics.timing_paths || []).entries()) {
      const canonical = path.provenance?.canonicalSlack;
      const pathNode = add('path', entityId(run.id, report.id, 'path', String(index)), `${path.startpoint || '?'} → ${path.endpoint}`, { slack: canonical ? `${canonical.value}ns` : String(path.slack), canonicalSlackValue: canonical?.value ?? null, canonicalSlackUnit: canonical?.unit ?? null, originalSlackValue: path.provenance?.originalSlack?.value ?? null, originalUnit: path.provenance?.originalSlack?.unit || null, sourceLine: path.provenance?.slackSourceLine || null, sourceLineStart: path.provenance?.sourceLineStart || null, sourceLineEnd: path.provenance?.sourceLineEnd || null, timingScope: path.provenance?.timingScope || 'unknown', group: path.group, pathType: path.pathType || 'unknown' }); edge(pathNode, reportNode, 'EXTRACTED_FROM');
      for (const element of path.pathElements || []) { const label = element.pin.includes('/') ? element.pin.slice(0, element.pin.lastIndexOf('/')) : element.pin; edge(pathNode, add('cell', entityId(run.id, 'cell', label, element.pin), label, { reportedPins: [element.pin], reportedType: element.type, reportedTypes: [element.type] }, 'derived'), 'CONTAINS', 'derived'); }
    }
  }
  for (const metric of projectedMetricNodes(run, add)) edge(metric.id, entityId(run.id, metric.reportId), 'EXTRACTED_FROM');
  const unique = new Map(edges.map(item => [JSON.stringify(item), item]));
  return { nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)), edges: [...unique.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) };
}
function projectedMetricNodes(run: EngineeringRun, add: (type: GraphNode['type'], id: string, label: string, properties?: GraphNode['properties'], kind?: GraphNode['kind']) => string) {
  return observations(run).map(metric => ({ id: add('metric', metric.id, `${metric.metric}: ${metric.raw}`, { value: metric.value, unit: metric.unit, originalUnit: metric.original.unit, quantity: metric.quantity, countBasis: metric.measurement?.countBasis || null, statistic: metric.measurement?.statistic || null, timingScope: metric.measurement?.timingScope || null, evidenceState: metric.evidenceState, domain: metric.domain, sourceLine: metric.provenance.line, extractionMethod: metric.provenance.method, parserVersion: metric.provenance.parserVersion, engineeringIdentity: metric.ingestionIdentity?.engineeringIdentity || null, contextIdentity: metric.ingestionIdentity?.contextIdentity || null, sourceRunId: metric.sourceContext?.runId || null, scenario: metric.sourceContext?.scenario || metric.ingestionIdentity?.context.scenario || null }, metric.kind), reportId: metric.reportId }));
}

export function queryGraph(graph: EvidenceGraph, query: { type?: GraphNode['type']; text?: string; relatedTo?: string; relation?: string }): EvidenceGraph {
  let nodes = graph.nodes.filter(node => (!query.type || node.type === query.type) && (!query.text || `${node.label} ${JSON.stringify(node.properties)}`.toLowerCase().includes(query.text.toLowerCase())));
  if (query.relatedTo) { const ids = new Set(graph.edges.filter(edge => (!query.relation || edge.relation === query.relation) && (edge.from === query.relatedTo || edge.to === query.relatedTo)).flatMap(edge => [edge.from, edge.to])); nodes = nodes.filter(node => ids.has(node.id)); }
  const ids = new Set(nodes.map(node => node.id)); return { nodes, edges: graph.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to) && (!query.relation || edge.relation === query.relation)) };
}

export function deriveDecisions(twin: DesignTwin): EvidenceDecision[] {
  return twin.metrics.flatMap(metric => {
    const conflict = metric.state === 'conflicting';
    const negative = ['wns', 'whs', 'tns', 'ths'].includes(metric.metric) && metric.value !== null && metric.value < 0;
    const count = ['drc_count', 'setup_violations', 'hold_violations', 'transition_violations', 'cap_violations'].includes(metric.metric) && metric.value !== null && metric.value > 0;
    if (!conflict && (!['known', 'stale'].includes(metric.state) || (!negative && !count))) return [];
    return [{ id: entityId(twin.runId, metric.domain, metric.metric, 'decision'), title: conflict ? `Resolve conflicting ${metric.metric} evidence` : `Investigate ${metric.metric} violation`, kind: 'derived' as const,
      evidenceIds: metric.evidence.map(item => item.id), prerequisites: conflict ? ['Confirm report scope, freshness, and tool settings'] : ['Inspect full path or violation details', 'Authorized EDA adapter and design database', 'Before/after validation reports'],
      action: conflict ? 'Review source reports and separate incompatible scopes.' : 'Review the reported violation and validate any repair with authorized tooling.', expectedImpact: null,
      rationale: conflict ? 'Different values exist within one measurement context; no value was selected.' : `${metric.metric} = ${metric.value} ${metric.unit}. Cause and repair impact require additional evidence.` }];
  });
}
