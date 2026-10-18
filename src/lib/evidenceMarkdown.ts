import type { ParsedReport } from '../types';
import type { SavedInvestigationResult, SavedInvestigationSelection } from './engineering/investigation';
import { contextForAssertion, contextForReport, contextsComparable } from './contextPolicy';

export interface EvidenceMarkdownInput {
  selection: SavedInvestigationSelection;
  result: SavedInvestigationResult;
  report: ParsedReport;
  exportedAt: string;
}

// Text only: do not allow source identifiers to introduce Markdown or HTML.
export const markdownText = (value: unknown): string => String(value ?? 'Unavailable')
  .replace(/[\x00-\x1f\x7f]/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/[\\`*_{}\[\]()#+.!|~-]/g, '\\$&');
const safeFile = (name: string) => {
  if (!name || /[\\/\x00-\x1f]/.test(name)) throw Error('Export refused: unsafe source filename.');
  return markdownText(name);
};

/** A report of an already resolved authenticated response. No request, tool
 * execution, raw source body or client-authored verdict enters this formatter. */
export function evidenceMarkdown(input: EvidenceMarkdownInput): string {
  const { selection:s, result:r, report, exportedAt } = input;
  const b=r.binding, p=r.preview, capture=report.captureProvenance;
  const paths=report.metrics.timing_paths || [], selected=paths.filter(path=>path.id===s.timingPathId);
  const execution=contextForReport(report), historical=capture && contextForAssertion(capture.sourceContext);
  if (!Number.isFinite(Date.parse(exportedAt)) || r.schemaVersion!==1 || r.status!=='RESOLVED' || !b || !p || !capture
    || report.id!==s.reportId || selected.length!==1 || !execution.complete || !historical?.complete
    || capture.captureId!==s.captureId || capture.manifestSha256!==s.manifestSha256
    || Object.entries(s).some(([k,v])=>b[k as keyof SavedInvestigationSelection]!==v)
    || p.selection.reportId!==b.historicalReportId || p.selection.timingPathId!==b.historicalTimingPathId
    || p.causation!=='unverified' || r.code!==p.state
    || !['PREVIEW_AVAILABLE','BLOCKED_EVIDENCE','NO_OBSERVED_PROBLEM'].includes(p.state)
    || p.previews.some(v=>v.executable!==false || v.expectedImpact!==null || v.causation!=='unverified')
    || capture.artifacts.timing.sha256!==b.timingArtifactSha256
    || report.ingestionIdentity?.artifactChecksum!==b.timingArtifactSha256
    || (p.subject && !contextsComparable(historical,contextForAssertion(p.subject.context)))
    || (p.assessment?.diagnostics && !contextsComparable(historical,contextForAssertion(p.assessment.diagnostics.context)))) {
    throw Error('Export refused: current authenticated capture/path binding is unavailable or mismatched.');
  }
  const path=selected[0], source=path.provenance;
  if (!source || source.sourceLineStart!==b.sourceLineStart || source.sourceLineEnd!==b.sourceLineEnd
    || (p.subject && (p.subject.startpoint!==path.startpoint || p.subject.endpoint!==path.endpoint))) {
    throw Error('Export refused: selected source path changed.');
  }
  const fact=p.assessment?.evidence.find(e=>e.kind==='FACT' && e.measurement?.metric==='reported_path_slack');
  if (fact?.measurement && fact.measurement.value!==source.canonicalSlack?.value) throw Error('Export refused: slack evidence mismatch.');
  const row=(label:string,value:unknown)=>`- ${label}: ${markdownText(value)}`;
  const lines=['# Engineering evidence audit','',
    'Historical capture evidence. Geometric association is non-causal. No native execution or validated ECO outcome.', '',
    '## Context', '', ...(['design','runId','stage','corner','mode','scenario'] as const).map(k=>row(k,capture.sourceContext[k])),
    row('Capture ID',s.captureId),row('Manifest SHA-256',s.manifestSha256),
    row('Capture time','Unavailable in saved capture representation'),row('Export time',exportedAt),
    row('Parser version',report.parserVersion),row('Investigation policy',p.policy),row('Hypothesis policy',p.assessment?.policy),
    '', '## Sources', '', ...Object.entries(capture.artifacts).map(([role,a])=>`- ${markdownText(role)}: ${safeFile(a.file)}; SHA-256 ${markdownText(a.sha256)}`),
    '', '## Selected path', '', row('Imported report ID',s.reportId),row('Imported path ID',s.timingPathId),row('Imported array index (zero-based)',paths.indexOf(path)),
    row('Native path index (zero-based)',report.nativePathSourceLines?.includes(source.sourceLineStart) ? report.nativePathSourceLines.indexOf(source.sourceLineStart) : null),
    row('Historical report ID',b.historicalReportId),row('Historical path ID',b.historicalTimingPathId),
    row('Startpoint',path.startpoint),row('Endpoint',path.endpoint),row('Timing type',path.pathType),row('Path group',path.group),
    row('Reported slack',source.canonicalSlack ? `${source.canonicalSlack.value} ${source.canonicalSlack.unit}` : null),
    `- Timing source: ${safeFile(report.fileName)}; lines ${b.sourceLineStart}–${b.sourceLineEnd}`,
    '', '## Investigation result', '',row('State',p.state),row('Reasons',p.reasons.length?p.reasons.join(', '):'None recorded'),
    '', '## Facts and deterministic relationships', ''];
  for(const e of p.assessment?.evidence || []) {
    lines.push(`- ${markdownText(e.kind)}: ${markdownText(e.statement)}`);
    if(e.measurement)lines.push(`  - Measurement: ${markdownText(e.measurement.value)} ${markdownText(e.measurement.unit)}`);
    if(e.geometry)lines.push(`  - Geometry (microns): ${markdownText(JSON.stringify(e.geometry))}`);
    lines.push(`  - Evidence ID: ${markdownText(e.id)}`);
    for(const ref of e.provenance)lines.push(`  - Source: ${safeFile(ref.fileName)}; lines ${ref.lineStart}–${ref.lineEnd}; ${markdownText(ref.method)}`);
    if(e.sourceEvidenceIds.length)lines.push(`  - Supporting evidence: ${markdownText(e.sourceEvidenceIds.join(', '))}`);
  }
  lines.push('', '## Unverified hypotheses', '');
  if(!p.previews.length)lines.push('No investigation hypotheses available for this result.');
  for(const h of p.previews)lines.push(`- ${markdownText(h.hypothesisCategory)}: ${markdownText(h.hypothesisState)} / ${markdownText(h.confidence)}`,
    `  - Missing evidence: ${markdownText(h.missingEvidence.length?h.missingEvidence.join(', '):'None recorded')}`,
    `  - Rationale: ${markdownText(h.rationale)}`,'  - Expected numeric improvement: Unavailable; non-executable preview.');
  lines.push('', '## Uncertainty and limitations', '',...p.limitations.map(v=>`- ${markdownText(v)}`),
    '- Placement origins and reported pin order are not physical pin positions, routed wires or classified cell/net delays.',
    '- Persisted or exported investigations are historical records, not autonomous learning or validated engineering outcomes.','');
  return lines.join('\n');
}
