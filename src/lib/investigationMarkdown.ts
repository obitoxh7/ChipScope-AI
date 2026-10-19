import type { InvestigationRecord } from './engineering/investigationMemory';
import { markdownText as text, safeFile } from './evidenceMarkdown';
import { contextForAssertion, contextsComparable } from './contextPolicy';
import { diagnosticTcl } from './diagnosticTcl';

/** Export only the authenticated historical record; never backfill live state
 * or serialize its private diagnostic source blocks. */
export function investigationMarkdown(record:InvestigationRecord,exportedAt:string):string{
  const {selection:s,result:r,capture:c,path,algorithms}=record,b=r.binding,p=r.preview;
  const historical=contextForAssertion(c.sourceContext);
  if(record.schemaVersion!==1||!record.id||!Number.isFinite(Date.parse(record.createdAt))||!Number.isFinite(Date.parse(exportedAt))
    ||record.validatedOutcome!==null||r.status!=='RESOLVED'||!b||!p||r.code!==p.state||p.causation!=='unverified'
    ||c.captureId!==s.captureId||c.manifestSha256!==s.manifestSha256||c.artifacts.timing.sha256!==b.timingArtifactSha256
    ||Object.entries(s).some(([k,v])=>b[k as keyof typeof s]!==v)||path.sourceLineStart!==b.sourceLineStart||path.sourceLineEnd!==b.sourceLineEnd
    ||p.selection.reportId!==b.historicalReportId||p.selection.timingPathId!==b.historicalTimingPathId
    ||algorithms.investigation!==p.policy||algorithms.hypotheses!==(p.assessment?.policy||'unknown')
    ||!historical.complete||(p.subject&&(!contextsComparable(historical,contextForAssertion(p.subject.context))||p.subject.startpoint!==path.startpoint||p.subject.endpoint!==path.endpoint))
    ||(p.assessment?.diagnostics&&!contextsComparable(historical,contextForAssertion(p.assessment.diagnostics.context)))
    ||p.previews.some(h=>h.executable!==false||h.expectedImpact!==null||h.causation!=='unverified')
    ||p.assessment?.evidence.some(e=>e.measurement?.metric==='reported_path_slack'&&e.measurement.value!==path.slackNs))throw Error('Export refused: historical investigation binding mismatch.');
  const row=(label:string,value:unknown)=>`- ${label}: ${text(value)}`;
  const lines=['# Historical engineering investigation','',
    'Authenticated saved evidence. Current graph and physical state are not backfilled. No validated ECO outcome.', '',
    row('Record ID',record.id),row('Saved at',record.createdAt),row('Exported at',exportedAt),row('Capture ID',s.captureId),row('Manifest SHA-256',s.manifestSha256),
    ...(['design','runId','stage','corner','mode','scenario'] as const).map(k=>row(k,c.sourceContext[k])),
    row('Parser policy',algorithms.parser),row('Investigation policy',algorithms.investigation),row('Hypotheses policy',algorithms.hypotheses),row('Graph policy at save',algorithms.graph),
    '', '## Source provenance','',...Object.entries(c.artifacts).map(([role,a])=>`- ${text(role)}: ${safeFile(a.file)}; SHA-256 ${text(a.sha256)}`),
    '', '## Selected source path','',row('Imported report ID',s.reportId),row('Imported path ID',s.timingPathId),row('Historical report ID',b.historicalReportId),row('Historical path ID',b.historicalTimingPathId),
    row('Native/imported array index','Unavailable in this historical record; retained source lines identify the path'),row('Source lines',`${path.sourceLineStart}–${path.sourceLineEnd}`),
    row('Startpoint',path.startpoint),row('Endpoint',path.endpoint),row('Timing scope',path.timingScope),row('Reported slack (ns)',path.slackNs),
    '', '## Investigation result','',row('State',p.state),row('Reasons',p.reasons.join(', ')||'None recorded'),
    '', '## Facts and deterministic relationships',''];
  for(const e of p.assessment?.evidence||[]){
    lines.push(`- ${text(e.kind)}: ${text(e.statement)}`);
    if(e.measurement)lines.push(`  - Measurement: ${text(e.measurement.value)} ${text(e.measurement.unit)}`);
    if(e.geometry)lines.push(`  - Geometry (microns): ${text(JSON.stringify(e.geometry))}`);
    for(const ref of e.provenance)lines.push(`  - Source: ${safeFile(ref.fileName)}; lines ${ref.lineStart}–${ref.lineEnd}; ${text(ref.method)}`);
  }
  lines.push('', '## Unverified hypotheses','');
  if(!p.previews.length)lines.push('No investigation hypotheses available for this result.');
  for(const h of p.previews)lines.push(`- ${text(h.hypothesisCategory)}: ${text(h.hypothesisState)} / ${text(h.confidence)}`,`  - Missing evidence: ${text(h.missingEvidence.join(', ')||'None recorded')}`,`  - Rationale: ${text(h.rationale)}`);
  lines.push('', '## Limitations','',...p.limitations.map(v=>`- ${text(v)}`),row('Diagnostic TCL',diagnosticTcl.state),
    'Physical enrichment and native array indexes are unavailable in this stored schema. Reopen the matching capture to inspect current projections.',
    'No raw reports, private diagnostic source blocks, local paths, integrity keys or credentials are included.','');
  return lines.join('\n');
}
