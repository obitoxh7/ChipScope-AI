import type { ParsedReport } from '../types';
import type { SavedInvestigationResult, SavedInvestigationSelection } from './engineering/investigation';
import { contextForAssertion, contextForReport, contextsComparable } from './contextPolicy';
import type { importedSpatialEvidence } from './importedSpatialEvidence';
import { CAPTURE_GRAPH_POLICY, type CaptureEvidenceGraph } from './engineering/captureGraph';
import { entityId } from './engineering/model';
import { validatePhysicalSnapshot, type DefPhysicalSnapshot } from './defPhysicalSnapshot';
import { derivePlacementSpan } from './placementSpan';
import { physicalCoverage } from './physicalCoverage';
import { diagnosticTcl } from './diagnosticTcl';
import { profileCapture, capturedPathGroup, capturedAnalysisScope } from './captureProfiler';
import { deriveEcoCandidates } from './ecoCandidates';

export interface EvidenceEnrichment {
  view: NonNullable<ReturnType<typeof importedSpatialEvidence>>;
  reports: readonly ParsedReport[];
  graph: CaptureEvidenceGraph | null;
  physical: DefPhysicalSnapshot | null;
}

export interface EvidenceMarkdownInput {
  selection: SavedInvestigationSelection;
  result: SavedInvestigationResult;
  report: ParsedReport;
  exportedAt: string;
  enrichment?: EvidenceEnrichment;
}

// Text only: do not allow source identifiers to introduce Markdown or HTML.
export const markdownText = (value: unknown): string => String(value ?? 'Unavailable')
  .replace(/[\x00-\x1f\x7f]/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/[\\`*_{}\[\]()#+.!|~-]/g, '\\$&');
export const safeFile = (name: string) => {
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
  if(input.enrichment){
    const {view,reports,graph,physical}=input.enrichment;
    if(view.capture.captureId!==s.captureId||view.capture.manifestSha256!==s.manifestSha256||!view.paths.includes(path)
      ||!reports.includes(report)||reports.some(r=>JSON.stringify(r.captureProvenance)!==JSON.stringify(capture)))throw Error('Export refused: stale enrichment capture/path.');
    const snapshot=physical?validatePhysicalSnapshot(physical,reports):null,span=derivePlacementSpan(view,path);
    if(graph){
      const expected=entityId(CAPTURE_GRAPH_POLICY,s.captureId,s.manifestSha256,report.ingestionIdentity!.engineeringIdentity);
      const node=graph.nodes.find(n=>n.id===graph.pathNodes[s.timingPathId]);
      if(graph.policy!==CAPTURE_GRAPH_POLICY||graph.captureKey!==expected||node?.type!=='path'||node.properties.timingPathId!==s.timingPathId
        ||!node.sources?.some(ref=>ref.reportId===report.id&&ref.artifactSha256===b.timingArtifactSha256&&ref.lineStart===b.sourceLineStart&&ref.lineEnd===b.sourceLineEnd))throw Error('Export refused: graph binding mismatch.');
      const edges=graph.edges.filter(e=>e.from===node.id||e.to===node.id);
      lines.push('', '## Selected-path Evidence Graph', '',row('Policy',graph.policy),row('Direct relationships',edges.length),
        'Bounded direct neighborhood only. Relationships describe reported order or geometric association; causation is unverified.');
      for(const edge of edges.slice(0,100)){
        lines.push(`- ${markdownText(edge.kind)}: ${markdownText(edge.relation)}; method ${markdownText(edge.derivation?.method||'source observation')}`);
        for(const ref of edge.sources||[])lines.push(`  - Source: ${safeFile(ref.fileName)}; SHA-256 ${markdownText(ref.artifactSha256)}; lines ${ref.lineStart??'unavailable'}–${ref.lineEnd??'unavailable'}`);
      }
      if(edges.length>100)lines.push('Additional direct relationships omitted at the 100-edge export bound.');
      const profile=profileCapture(reports,view,graph),candidates=deriveEcoCandidates(reports,view,graph,path,snapshot);
      const selectedGroup=profile.groups.find(g=>g.name===capturedPathGroup(path)&&g.scope===capturedAnalysisScope(path));
      lines.push('', '## Capture Bottleneck and QoR Summary', '',row('Policy',profile.policy),row('Capture coverage',profile.state),row('Captured paths',profile.totalCapturedPaths),row('Supported canonical slack paths',profile.supportedSlackPaths),row('Negative-slack captured paths',profile.negativeSlackPaths),row('Missing slack',profile.missingSlackPaths),row('Unclassified paths',profile.unclassifiedPaths),
        'Captured-subset quantities are not authoritative full-design WNS/TNS. Groups and check scopes are kept separate.');
      for(const g of profile.groups)lines.push(`- ${markdownText(g.name??'UNCLASSIFIED')} / ${markdownText(g.scope)}: ${g.paths} paths; ${g.negativeSlackPaths} negative; ${markdownText(g.state)}; Minimum Observed Captured Slack ${markdownText(g.minimumObservedCapturedSlackNs?.toFixed(4))} ns; Captured-Subset Negative-Slack Sum ${markdownText(g.capturedSubsetNegativeSlackSumNs?.toFixed(4))} ns.`);
      lines.push('', '### Instance associations in the selected source group', '', 'Frequency of association with failing captured paths, not electrical causality. Repeated visits within a path count once.');
      for(const r of profile.instances.filter(r=>r.groupKey===selectedGroup?.key).slice(0,10))lines.push(`- ${markdownText(r.instanceName)}: ${r.distinctNegativePaths} distinct negative paths; worst ${markdownText(r.worstCapturedSlackNs.toFixed(4))} ns; associated-path negative sum ${markdownText(r.capturedPathNegativeSlackSumNs.toFixed(4))} ns; DEF lines ${r.sources.map(s=>s.lineStart).join(', ')}.`);
      lines.push('', '## ECO Investigation Candidates', '',row('Policy',candidates.policy),row('Selected path coverage',candidates.state),row('Selected imported path ID',candidates.timingPathId),row('Library-verified replacement candidates','UNAVAILABLE'),row('Expected improvement','UNVERIFIED / unavailable'),row('Executable',false));
      for(const v of candidates.variants.slice(0,20))lines.push(`- Observed instance ${markdownText(v.instanceName)}: DEF master ${markdownText(v.defMaster)}; ${markdownText(v.masterConsistency)}; ${markdownText(v.state)}; family ${markdownText(v.naming.family)}, variant token ${markdownText(v.naming.variant)} (${markdownText(v.naming.state)}); origin (${v.pointMicrons.join(', ')}) microns; DEF lines ${v.sources.map(s=>s.lineStart).join(', ')}; ${v.occurrenceIds.length} visits; origin-overlap regions ${markdownText(v.hotspotIds.join(', ')||'None observed')}. No replacement or electrical drive ranking inferred.`);
      if(candidates.variants.length>20)lines.push('Additional instance observations omitted at the 20-instance export bound.');
      lines.push('', '### Longest supported reported origin hops', '');
      for(const h of candidates.longHops){lines.push(`- ${markdownText(h.fromInstance)} → ${markdownText(h.toInstance)}: ${markdownText(h.distanceMicrons.toFixed(3))} microns Manhattan span; ${h.pathCoverage}; adjacent unresolved gap ${h.adjacentUnresolvedGap?'YES':'none in adjacent reported hops'}.`,
        `  - Source origins: (${h.fromPointMicrons.join(', ')}) → (${h.toPointMicrons.join(', ')}) microns.`,
        `  - Ordered occurrences: ${markdownText(h.fromOccurrenceId)} → ${markdownText(h.toOccurrenceId)}; stage ordinals ${h.fromStageOrdinal} → ${h.toStageOrdinal}; individual timing source lines UNAVAILABLE.`);
        for(const ref of [...h.fromSources,...h.toSources])lines.push(`  - Source: ${safeFile(ref.fileName)}; line ${ref.lineStart}; SHA-256 ${markdownText(ref.artifactSha256)}`);
      }
      if(!candidates.longHops.length)lines.push('UNAVAILABLE: no supported consecutive origin pair.');
      lines.push(...candidates.limitations.map(v=>`- ${markdownText(v)}`));
    }else lines.push('', '## Selected-path Evidence Graph', '', 'UNAVAILABLE: no compatible graph projection loaded.');
    lines.push('', '## Bounded Physical-Design Evidence Snapshot', '');
    for(const row of physicalCoverage(view,snapshot,span))lines.push(`- ${markdownText(row.domain)}: ${markdownText(row.state)}; ${row.count??'unavailable'}; ${markdownText(row.evidence)}. ${markdownText(row.detail)}`);
    if(snapshot?.geometry.die)lines.push(row('Observed DIEAREA (DBU)',snapshot.geometry.die.bboxDbu.join(', ')),row('DIEAREA (microns)',snapshot.geometry.die.bboxMicrons.join(', ')),row('DEF units per micron',snapshot.geometry.dbuPerMicron),row('Units source line',snapshot.geometry.unitsLine),row('DIEAREA source line',snapshot.geometry.die.sourceLine));
    lines.push('', '### Derived Instance-Origin Manhattan Placement Span', '',row('Policy',span.policy),row('Reported origin-visit coverage',span.state),row('Supported hops',span.supportedHops),row('Unavailable hops',span.unavailableHops),row('Supported-hop sum (microns)',span.totalSupportedMicrons?.toFixed(3)),row('Maximum supported hop (microns)',span.maxSupportedMicrons?.toFixed(3)),...span.limitations.map(v=>`- ${markdownText(v)}`));
    lines.push('', '### Source-backed masters along reported instance visits', '');
    const names=new Set(span.hops.flatMap(h=>[h.from,h.to]));
    const cells=snapshot?.cellMasters?.instances.filter(c=>names.has(c.instanceName))||[];
    if(!cells.length)lines.push('UNAVAILABLE: no compatible master associations loaded for these visits.');
    for(const cell of cells.slice(0,100))lines.push(`- ${markdownText(cell.instanceName)}: ${markdownText(cell.masterName)}; origin (${cell.locationDbu.join(', ')}) DBU; orientation ${markdownText(cell.orientationToken)} (${markdownText(cell.orientationState)}); source line ${cell.sourceLine}; naming ${markdownText(cell.naming.state)}, family ${markdownText(cell.naming.family)}, variant ${markdownText(cell.naming.variant)}. Electrical drive unavailable; dimensions and footprints not included in this export.`);
    if(cells.length>100)lines.push('Additional master associations omitted at the 100-instance export bound.');
  }
  lines.push('', '## Controlled actions', '',row('Diagnostic TCL',diagnosticTcl.state),markdownText(diagnosticTcl.reason));
  lines.push('', '## Uncertainty and limitations', '',...p.limitations.map(v=>`- ${markdownText(v)}`),
    '- Placement origins and reported pin order are not physical pin positions, routed wires or classified cell/net delays.',
    '- Persisted or exported investigations are historical records, not autonomous learning or validated engineering outcomes.','');
  return lines.join('\n');
}
