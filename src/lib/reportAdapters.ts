import type { DesignMetrics, MetricObservation, ParsedReport, ReportType, TimingPath } from '../types';
import { openRoadSections } from './openroadSections';
import { EVIDENCE_SCHEMA_VERSION, METRIC_DEFINITIONS, METRIC_POLICY_VERSION, NUMBER_TOKEN, type MetricKey, formatCanonicalQuantity, normalizeEngineeringQuantity, normalizeMetricValue } from './evidenceContract';

export const PARSER_VERSION = '2.2.0';
export const MAX_REPORT_BYTES = 10 * 1024 * 1024;
const number = NUMBER_TOKEN;
export const stableId = (text: string): string => {
  // Stable identity only, never used as a security checksum.
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ text.charCodeAt(i); }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
};

export function normalizeQuantity(raw: unknown, unit: 'ns' | 'mV' | '%' | 'count' | 'mW' | 'um2', defaultUnit = unit): string {
  const normalized = normalizeEngineeringQuantity(raw, unit, defaultUnit);
  if (!normalized || (unit === 'count' && !Number.isSafeInteger(normalized.value))) return 'N/A';
  return formatCanonicalQuantity(normalized.value, normalized.unit);
  const m = String(raw).trim().match(new RegExp(`^(${number})\\s*([a-zA-Z%µμ²0-9]*)$`));
  if (!m) return 'N/A';
  const value = Number(m[1]);
  const source = (m[2] || defaultUnit).toLowerCase().replace(/[µμ]/g, 'u').replace('²', '2');
  const scales: Record<string, Record<string, number>> = {
    ns: { ns: 1, ps: .001, us: 1000 }, mV: { mv: 1, v: 1000, uv: .001 },
    '%': { '%': 1 }, count: { count: 1 }, mW: { mw: 1, w: 1000, uw: .001, nw: .000001 }, um2: { um2: 1, mm2: 1e6 },
  };
  const factor = scales[unit][source];
  if (factor === undefined || !Number.isFinite(value)) return 'N/A';
  const result = value * factor;
  if (!Number.isFinite(result) || (unit !== 'ns' && result < 0) || (unit === '%' && result > 100) || (unit === 'count' && (!Number.isSafeInteger(result) || result > 1e12))) return 'N/A';
  const printable = Number(result.toPrecision(12));
  return unit === 'count' ? String(printable) : `${unit === 'ns' && Math.abs(printable) >= .001 ? printable.toFixed(Math.max(3, (String(printable).split('.')[1] || '').length)) : printable}${unit}`;
}

interface Field { metric: MetricKey; label: string; unit: Parameters<typeof normalizeQuantity>[1]; statistic?: import('./evidenceContract').MetricStatistic; countBasis?: 'paths' | 'endpoints' }
export interface ReportAdapter { type: ReportType; detect: RegExp; fields: Field[] }
const timing: Field[] = [
  { metric: 'wns', label: '(?:WNS(?:\\s+max)?|worst negative slack|worst slack|setup slack)', unit: 'ns' },
  { metric: 'tns', label: '(?:TNS(?:\\s+max)?|total negative slack)', unit: 'ns' },
  { metric: 'setup_violations', label: '(?:violating paths|violated paths|total num of violations)', unit: 'count', countBasis: 'paths' },
  { metric: 'setup_violations', label: '(?:number of violating endpoints|violating endpoints)', unit: 'count', countBasis: 'endpoints' },
  { metric: 'transition_violations', label: '(?:max transition violations|transition violations)', unit: 'count' },
  { metric: 'cap_violations', label: '(?:max capacitance violations|capacitance violations)', unit: 'count' },
  { metric: 'max_fanout', label: 'max fanout', unit: 'count' },
];
const clocks: Field[] = [
  { metric: 'clock_skew', label: '(?:max clock skew|clock skew|maximum skew)', unit: 'ns' },
  { metric: 'clock_latency', label: 'max clock latency', unit: 'ns', statistic: 'maximum' },
  { metric: 'clock_latency', label: 'clock latency', unit: 'ns', statistic: 'reported' },
  { metric: 'buffer_count', label: '(?:clock buffers|buffer count)', unit: 'count' },
];
const area: Field[] = [
  { metric: 'core_area', label: 'core area', unit: 'um2' }, { metric: 'cell_area', label: '(?:cell area|total cell area)', unit: 'um2' },
  { metric: 'utilization', label: '(?:utilization|cell utilization)', unit: '%' },
  { metric: 'placement_density', label: 'density', unit: '%' },
  { metric: 'cell_count', label: '(?:cell count|number of cells)', unit: 'count' },
  { metric: 'macro_count', label: '(?:macro count|number of macros)', unit: 'count' },
];
export const REPORT_ADAPTERS: readonly ReportAdapter[] = [
  { type: 'drc', detect: /\b(?:drc|rulecheck|calibre drc)\b/i, fields: [{ metric: 'drc_count', label: '(?:total num of drc errors|total drc violations|drc violations|drc errors)', unit: 'count' }] },
  { type: 'ir', detect: /\b(?:ir(?: drop)?|voltage drop|voltus|redhawk)\b/i, fields: [{ metric: 'ir_drop', label: '(?:(?:worst|max|maximum|peak) (?:ir drop|voltage drop)|ir drop)', unit: 'mV' }] },
  { type: 'congestion', detect: /\b(?:congestion|overflow)\b/i, fields: [{ metric: 'congestion', label: '(?:total overflow \\(max\\)|max overflow)', unit: '%' }, { metric: 'routing_overflow', label: 'total overflow \\(average\\)', unit: '%' }, { metric: 'congestion_percent', label: '(?:routing congestion|congestion)', unit: '%' }] },
  { type: 'cts', detect: /\b(?:cts|clock tree|clock report)\b/i, fields: clocks },
  { type: 'power', detect: /\b(?:power|leakage)\b/i, fields: [{ metric: 'total_power', label: 'total power', unit: 'mW' }, { metric: 'dynamic_power', label: 'dynamic power', unit: 'mW' }, { metric: 'leakage_power', label: '(?:leakage power|cell leakage power)', unit: 'mW' }] },
  { type: 'area', detect: /\b(?:area|utilization|synthesis|placement|density)\b/i, fields: area },
  { type: 'hold', detect: /\bhold\b|path type\s*:\s*min\b/i, fields: timing.map(f => ({ ...f, metric: f.metric === 'wns' ? 'whs' : f.metric === 'tns' ? 'ths' : f.metric === 'setup_violations' ? 'hold_violations' : f.metric, label: f.metric === 'wns' ? '(?:WHS|worst hold slack|hold slack|WNS)' : f.metric === 'tns' ? '(?:THS|total hold slack|TNS)' : f.label })) },
  { type: 'timing', detect: /\b(?:timing|sta|startpoint|endpoint)\b/i, fields: [] },
  { type: 'setup', detect: /\b(?:timing|setup|sta|wns|tns|startpoint)\b/i, fields: [...timing, ...clocks] },
  { type: 'qor', detect: /\b(?:qor|quality of results|full signoff validation)\b/i, fields: [...timing, ...area, ...clocks] },
  { type: 'constraint', detect: /\bconstraints?\b/i, fields: timing.filter(f => /violations|fanout/.test(f.metric)) },
  { type: 'lvs', detect: /\blvs\b/i, fields: [] }, { type: 'antenna', detect: /\bantenna\b/i, fields: [] },
  { type: 'crosstalk', detect: /\b(?:noise|crosstalk|signal integrity)\b/i, fields: [] },
  { type: 'routing', detect: /\brouting\b/i, fields: [] }, { type: 'log', detect: /\b(?:tool log|error|warning)\b/i, fields: [] },
];

export type TimingSemantics = 'setup' | 'hold' | 'ambiguous' | 'none';

/** ORFS 6_finish.rpt is a command transcript, not an arbitrary mixed report:
 * its primary `report_checks -path_delay max` section is explicit setup
 * evidence, while min/unconstrained sections remain separate evidence
 * boundaries. Keeping blank lines preserves raw source-line provenance. */

export type SectionIntent = 'observed' | 'proposed' | 'recommendation' | 'analysis' | 'suggestion' | 'interpretation' | 'narrative' | 'report';
/** A heading classifier, not a metric-specific blacklist. */
export function classifySectionHeading(line: string): SectionIntent {
  const text = line.trim().replace(/^(?:(?:#|;|\*|\/\/)+\s*)+/, '').trim().replace(/:$/, '').trim().toLowerCase();
  if (/^report(?:\s+type)?\s*(?::|=|\b)/.test(text)) return 'report';
  if (/^(?:proposed?|proposal|candidate)(?:\s+(?:changes?|actions?))?$/.test(text)) return 'proposed';
  if(/^recommendations?$/.test(text)) return 'recommendation';
  if (/^(?:analysis|assessment|diagnosis)$/.test(text)) return 'analysis';
  if (/^suggestions?$/.test(text)) return 'suggestion';
  if (/^(?:interpretation|ai\s+interpretation|commentary)$/.test(text)) return 'interpretation';
  return 'narrative';
}

/**
 * Parser evidence ends before prose that may describe proposed rather than
 * observed values. This is deliberately shared by timing classification and
 * path extraction so a recommendation cannot change a report's scope.
 */
export function observedReportContent(content: string): string {
  const markers = [...content.matchAll(/^.*$/gm)].map(match => ({ text: match[0], index: match.index || 0 }));
  let sawReport = false;
  for (const marker of markers) {
    const intent = classifySectionHeading(marker.text);
    const reportHeading = intent === 'report' && /\breport\s*(?:type)?\s*[:=]/i.test(marker.text);
    // The first report heading may follow banners/preambles. Only a second
    // heading is a competing report boundary.
    if (reportHeading) { if (sawReport) return content.slice(0, marker.index); sawReport = true; }
    else if (intent !== 'narrative') return content.slice(0, marker.index);
  }
  return content;
}

/** Content wins over a filename; ambiguous setup/hold evidence is never guessed. */
export function timingSemantics(content: string): TimingSemantics {
  const observed = observedReportContent(content);
  const explicit = observed.match(/^\s*(?:[#*]\s*)?Report\s*(?:Type)?\s*[:=]\s*(.+)$/im)?.[1]?.toLowerCase() || '';
  const explicitHold = /\bhold\b/.test(explicit);
  const explicitSetup = /\bsetup\b/.test(explicit);
  const pathScopes = [...observed.matchAll(/^[ \t]*(?:Path|Delay)[ \t]+Type[ \t]*:[ \t]*(.*)$/gim)].map(m => m[1].trim().toLowerCase());
  if (pathScopes.some(scope => !['max', 'min', 'setup', 'hold'].includes(scope))) return 'ambiguous';
  const holdPath = /path\s*type\s*:\s*(?:min|hold)\b/i.test(observed);
  const setupPath = /path\s*type\s*:\s*(?:max|setup)\b/i.test(observed);
  const holdSummary = /\b(?:WHS|THS|worst hold slack|total hold slack)\b/i.test(observed);
  const setupSummary = /\b(?:WNS|TNS|worst negative slack|total negative slack)\b/i.test(observed);
  if (holdPath && setupPath || explicitHold && setupPath || explicitSetup && holdPath) return 'ambiguous';
  if (explicitHold && setupSummary || explicitSetup && holdSummary) return 'ambiguous';
  if (explicitHold) return 'hold';
  if (explicitSetup) return 'setup';
  // A concrete min/max path declaration is more specific than a generic
  // summary label, which some tools reuse for hold reports.
  if (holdPath) return 'hold';
  if (setupPath) return 'setup';
  if (holdSummary && setupSummary) return 'ambiguous';
  if (holdSummary) return 'hold';
  if (setupSummary) return 'setup';
  return 'none';
}

export function reportDomain(content: string, fileName: string): ReportType {
  const explicit = content.match(/^\s*(?:[#*]\s*)?Report\s*(?:Type)?\s*[:=]\s*(.+)$/im)?.[1];
  const explicitGenericTiming = !!explicit && /^\s*(?:timing|sta)\b/i.test(explicit) && !/\b(?:setup|hold)\b/i.test(explicit);
  const explicitAdapter = explicit && REPORT_ADAPTERS.find(a => a.detect.test(explicit));
  // A declared non-timing domain outranks keywords in arbitrary report text.
  if (explicitAdapter && !explicitGenericTiming && explicitAdapter.type !== 'setup' && explicitAdapter.type !== 'hold' && explicitAdapter.type !== 'timing') return explicitAdapter.type;
  const transcript = openRoadSections(observedReportContent(content));
  if (transcript) return transcript.type;
  const semantic = timingSemantics(content);
  if (semantic === 'setup' || semantic === 'hold') return semantic;
  // A generic timing heading does not establish setup or hold semantics.
  if (semantic === 'ambiguous') return 'timing';
  // Content evidence outranks filename.  A filename is only a final dialect
  // hint; it must not manufacture a different engineering fact.
  const contentAdapter = REPORT_ADAPTERS.find(a => a.type !== 'setup' && a.type !== 'hold' && a.fields.some(field => new RegExp(`(?:^|\\n)\\s*(?:[#*]\\s*)?${field.label}\\s*(?:[:=]|\\s)`, 'im').test(content)));
  if (contentAdapter) return contentAdapter.type;
  const header = content.split(/\r?\n/).slice(0, 12).join('\n');
  const headerAdapter = REPORT_ADAPTERS.find(a => a.type !== 'setup' && a.type !== 'hold' && a.detect.test(header));
  if (headerAdapter) return headerAdapter.type;
  const hint = fileName.replace(/[_\-.]/g, ' ');
  return REPORT_ADAPTERS.find(a => a.type !== 'setup' && a.type !== 'hold' && a.detect.test(hint))?.type || 'unknown';
}

type TimingExtractor = (content: string, logs: string[], fileName: string, defaultTimeUnit?: 'ps' | 'ns' | 'us') => { timing_paths?: TimingPath[] };
export function parseEvidenceReport(content: string, fileName: string, extractPaths: TimingExtractor): ParsedReport {
  const metrics: DesignMetrics = { wns: 'N/A', tns: 'N/A', whs: 'N/A', ths: 'N/A', violating_paths: 'N/A', congestion: 'N/A', ir_drop: 'N/A', drc_count: 'N/A', health_score: 0, timing_paths: [], coordinates: [], confidence: 'MINIMAL', confidence_score: 0 };
  const report: ParsedReport = { id: '', fileName, content, type: 'unknown', metrics, status: 'unsupported', parserVersion: PARSER_VERSION, evidenceSchemaVersion: EVIDENCE_SCHEMA_VERSION, metricPolicyVersion: METRIC_POLICY_VERSION, observations: [], warnings: [], metricIssues: [] };
  if (typeof content !== 'string' || !content.trim() || new TextEncoder().encode(content).length > MAX_REPORT_BYTES || /[\x00-\x08\x0e-\x1f]/.test(content)) {
    report.content = typeof content === 'string' && content.length <= MAX_REPORT_BYTES ? content : '';
    report.id = `rejected-${stableId(fileName)}`; report.status = 'rejected'; report.warnings.push('Empty, binary, or oversized report (10 MiB maximum).'); return report;
  }
  // Parser identity is content-derived only. The filename remains bounded
  // source provenance and a weak dialect hint, never engineering semantics.
  report.id = `report-${stableId(content)}`;
  // Every scanner below consumes exactly the observed portion.  Proposed
  // sections are not a special-case of summary parsing: they are outside the
  // report evidence boundary altogether.
  const observed = observedReportContent(content);
  const lines = observed.split(/\r?\n/);
  const transcript = openRoadSections(observed);
  if (lines.some(line => line.length > 32768)) { report.status = 'rejected'; report.warnings.push('Line exceeds 32 KiB limit.'); return report; }
  const metadata: [keyof ParsedReport, string][] = [['designName', 'Design'], ['runId', 'Run(?: ID)?'], ['corner', 'Corner'], ['mode', 'Mode'], ['scenario', 'Scenario'], ['stage', 'Stage'], ['tool', 'Tool'], ['toolVersion', 'Tool Version'], ['timestamp', 'Timestamp']];
  for (const [key, label] of metadata) {
    const values = [...observed.matchAll(new RegExp(`^[ \\t]*(?:[#*][ \\t]*)?${label}[ \\t]*[:=][ \\t]*([^\\r\\n]+)$`, 'gim'))].map(m => m[1].trim());
    if (new Set(values).size > 1) { report.status = 'rejected'; report.warnings.push(`Multiple ${label} identities in one file; upload separate report/run boundaries.`); return report; }
    if (values[0]) Object.assign(report, { [key]: values[0] });
  }
  const headings = [...content.matchAll(/^\s*(?:[#;*]\s*)?Report\s*(?:Type)?\s*[:=]\s*(.+)$/gim)].map(m => m[1].trim().toLowerCase());
  if (headings.length > 1) { report.status = 'rejected'; report.warnings.push('Multiple report boundaries in one file. Split into separate inputs.'); return report; }
  report.type = reportDomain(content, fileName);
  if (!transcript && report.type === 'timing' && timingSemantics(content) === 'ambiguous') {
    report.status = 'partial';
    report.warnings.push('Conflicting setup and hold timing semantics; split the report into separate inputs. No timing metrics were inferred.');
    return report;
  }
  const adapter = REPORT_ADAPTERS.find(a => a.type === report.type);
  if (!adapter) { report.warnings.push('Unrecognized report dialect; no metrics inferred.'); return report; }
  const hasTimeUnitDeclaration = /^\s*(?:time unit|time units|units)\s*[:=]\s*(?:ps|ns|us)\s*$/im.test(observed);
  if (['setup','hold','qor','cts'].includes(report.type) && !hasTimeUnitDeclaration) report.warnings.push('Unitless timing fields interpreted as ns under summary-text-v2 convention.');
  let activeTimeUnit: 'ps' | 'ns' | 'us' | null = 'ns';
  let timeUnitWasDeclared = false;
  const observations = report.observations;
  if (transcript) report.warnings.push(...transcript.warnings);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (transcript) {
      if (!transcript.summaries.has(i)) continue;
      const unit = transcript.units.get(i);
      activeTimeUnit = unit === undefined ? 'ns' : unit;
      timeUnitWasDeclared = unit !== null && unit !== undefined;
    }
    const anyTimeUnitDeclaration = line.match(/^\s*(?:time unit|time units|units)\s*[:=]\s*([^\s]+)\s*$/i)?.[1];
    if (anyTimeUnitDeclaration) {
      const unitDeclaration = /^(ps|ns|us)$/i.test(anyTimeUnitDeclaration) ? anyTimeUnitDeclaration.toLowerCase() as 'ps' | 'ns' | 'us' : undefined;
      activeTimeUnit = unitDeclaration || null;
      timeUnitWasDeclared = !!unitDeclaration;
      if (!unitDeclaration) report.warnings.push(`Unsupported timing unit declaration at line ${i + 1}.`);
      continue;
    }
    for (const registered of adapter.fields) {
      if (transcript && transcript.summaries.get(i) !== registered.metric) continue;
      const field = transcript ? { ...registered, label: `${registered.metric === 'wns' || registered.metric === 'whs' ? 'wns' : 'tns'}\\s+${report.type === 'setup' ? 'max' : 'min'}` } : registered;
      const rx = new RegExp(`^[ \\t]*(?:[#*][ \\t]*)?${field.label}[ \\t]*(?:[:=][ \\t]*|[ \\t]+)(${number})[ \\t]*(ns|ps|us|mV|uV|µV|μV|V|%|mW|uW|nW|W|um2|um²|mm2)?[ \\t]*(?:\\((?:VIOLATED|MET)\\))?[ \\t]*$`, 'i');
      const match = line.match(rx);
      if (!match) {
        // A labelled but malformed value is evidence of a failed extraction,
        // not absence of evidence.  It must prevent a duplicate valid value
        // from being promoted silently.
        if (transcript || new RegExp(`^[ \\t]*(?:[#*][ \\t]*)?${field.label}[ \\t]*(?:[:=]|[ \\t])`, 'i').test(line)) {
          report.metricIssues!.push({ metric: field.metric, line: i + 1, text: line.trim().slice(0, 1000), reason: 'Malformed or unsupported metric token.', state: 'rejected' });
          report.warnings.push(`Invalid ${field.metric} at line ${i + 1}.`);
        }
        continue;
      }
      const unitBasis = match[2] ? 'explicit' : field.unit === 'ns' && timeUnitWasDeclared ? 'declared' : field.unit === 'ns' ? 'documented_convention' : 'missing';
      if (field.unit === 'ns' && !activeTimeUnit && (transcript || !match[2])) {
        report.metricIssues!.push({ metric: field.metric, line: i + 1, text: line.trim().slice(0, 1000), reason: 'Unsupported timing unit declaration.', state: 'unsupported' });
        report.warnings.push(`Unsupported unit for ${field.metric} at line ${i + 1}.`);
        continue;
      }
      if (field.unit !== 'count' && field.unit !== 'ns' && !match[2]) {
        report.metricIssues!.push({ metric: field.metric, line: i + 1, text: line.trim().slice(0, 1000), reason: 'Physical quantity requires an explicit supported unit.', state: 'unsupported' });
        continue;
      }
      if (field.unit === '%' && !match[2]) {
        report.metricIssues!.push({ metric: field.metric, line: i + 1, text: line.trim().slice(0, 1000), reason: 'Percentage requires an explicit percent sign; ratio conversion is unsupported.', state: 'unsupported' });
        continue;
      }
      const normalized = normalizeMetricValue(field.metric, match[1] + (match[2] || ''), field.unit === 'ns' ? activeTimeUnit || 'ns' : field.unit);
      if (!normalized) { report.metricIssues!.push({ metric: field.metric, line: i + 1, text: line.trim().slice(0, 1000), reason: 'Malformed, incompatible, or out-of-range metric value.', state: 'rejected' }); report.warnings.push(`Invalid ${field.metric} at line ${i + 1}.`); continue; }
      const value = formatCanonicalQuantity(normalized.value, normalized.unit);
      const previous = metrics[field.metric];
      if (typeof previous === 'string' && previous !== 'N/A' && previous !== value) report.warnings.push(`Conflicting ${field.metric} observations; displayed summary is unknown.`);
      const definition = METRIC_DEFINITIONS[field.metric];
      if (!definition) { report.warnings.push(`Unsupported metric contract for ${field.metric} at line ${i + 1}.`); continue; }
      observations.push({ schemaVersion: EVIDENCE_SCHEMA_VERSION, metric: field.metric, quantity: definition.quantity,
        value: normalized.value, unit: normalized.unit, original: { value: normalized.originalValue, unit: normalized.originalUnit }, state: 'observed', kind: 'OBSERVED_FACT',
        measurement: { policyVersion: METRIC_POLICY_VERSION, timingScope: definition.timingScope, statistic: definition.statistic,
          ...(field.metric === 'setup_violations' || field.metric === 'hold_violations' ? { countBasis: field.countBasis || 'paths' } : {}),
          unitBasis, declaredUnit: field.unit === 'ns' ? (timeUnitWasDeclared ? activeTimeUnit : null) : match[2] ? match[2] : null,
          ...(field.statistic ? { statistic: field.statistic } : {}),
          quality: unitBasis === 'documented_convention' || field.metric === 'congestion_percent' ? 'partial' : 'complete', reasons: unitBasis === 'documented_convention' ? ['No declared timing unit; ns summary-text convention applied.'] : field.metric === 'congestion_percent' ? ['Congestion statistic is not specified by the source label.'] : [] },
        source: { fileName, line: i + 1, text: line.trim(), domain: report.type, method: 'summary-text-v2', parserVersion: PARSER_VERSION } });
      Object.assign(metrics, { [field.metric]: value });
      if ((field.metric === 'setup_violations' || field.metric === 'hold_violations') && field.countBasis === 'paths') metrics.violating_paths = value;
    }
  }
  for (const key of new Set(observations.map(o => o.metric))) {
    if (new Set(observations.filter(o => o.metric === key).map(o => o.value)).size > 1) {
      Object.assign(metrics, { [key]: 'N/A' });
      if (key === 'setup_violations' || key === 'hold_violations') {
        const hasPathPopulation = observations.some(observation => observation.metric === key && observation.measurement?.countBasis === 'paths');
        if (hasPathPopulation) metrics.violating_paths = 'N/A';
      }
    }
  }
  if (report.metricIssues!.length) report.status = 'partial';
  // Keep only coordinates literally present in report evidence. No coordinate is
  // inferred from a cell, net, recommendation, or aggregate metric.
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const bbox = line.match(new RegExp(`\\(\\s*(${number})\\s*,\\s*(${number})\\s*\\)\\s*-\\s*\\(\\s*(${number})\\s*,\\s*(${number})\\s*\\)`));
    const point = !bbox && line.match(new RegExp(`\\(\\s*(${number})\\s*,\\s*(${number})\\s*\\)`));
    if (!bbox && !point) continue;
    const values = (bbox || point)!.slice(1).map(Number);
    if (values.some(value => !Number.isFinite(value))) continue;
    metrics.coordinates!.push({
      id: `coordinate-${stableId(`${report.id}:${i + 1}:${line}`)}`,
      type: report.type,
      ...(bbox ? { bbox: values as [number, number, number, number] } : { point: values as [number, number] }),
      description: line.trim(), source: 'PARSED_COORDINATE', confidence: 'LOW', coordinate_status: 'AVAILABLE', stability: 'UNAVAILABLE',
    });
  }
  if (report.type === 'setup' || report.type === 'hold' || report.type === 'timing') {
    // parseTimingReport normalizes a path slack exactly once at the source
    // unit in force for that path. Do not normalize the display field again.
    const pathEvidence = transcript ? transcript.pathContent : observed;
    const paths = extractPaths(pathEvidence, [], fileName, 'ns').timing_paths || [];
    const reportScope = report.type === 'setup' || report.type === 'hold' ? report.type : 'unknown';
    metrics.timing_paths = paths.map((p, i) => {
      const sourceScope = p.provenance?.timingScope || (p.pathType === 'Setup' ? 'setup' : p.pathType === 'Hold' ? 'hold' : 'unknown');
      const timingScope = sourceScope === 'unknown' ? reportScope : sourceScope;
      const pathType = timingScope === 'setup' ? 'Setup' : timingScope === 'hold' ? 'Hold' : p.pathType;
      return { ...p, id: `${report.id}:path:${i + 1}`, clusterId: undefined, relatedPaths: [], reportSource: fileName,
        pathType, provenance: p.provenance ? { ...p.provenance, timingScope } : undefined,
        cellDelay: undefined, netDelay: undefined };
    });
    if (paths.length) report.warnings.push('Displayed paths may be truncated. Global WNS, TNS and violation totals require explicit summary fields.');
    if (report.type === 'timing' && timingSemantics(content) === 'none') report.warnings.push('Timing semantics are unspecified; structural paths are retained without setup/hold classification.');
  }
  metrics.parser_logs = [...report.warnings];
  metrics.confidence_explanations = ['Observed summary fields only; extraction coverage is not signoff confidence.', ...report.warnings];
  metrics.confidence_score = adapter.fields.length ? Math.round(new Set(observations.map(o => o.metric)).size / adapter.fields.length * 100) : 0;
  metrics.confidence = observations.length ? 'MEDIUM' : 'MINIMAL';
  report.status = observations.length || metrics.timing_paths.length ? (report.warnings.length ? 'partial' : 'parsed') : 'unsupported';
  if (report.status === 'unsupported') report.warnings.push('Recognized domain but no supported summary fields. Raw report retained; no values inferred.');
  return report;
}
export { parseOpenstaDiagnosticUnits, parseOpenstaPathDiagnostics, validatePathDiagnostics } from './openstaDiagnostics';
