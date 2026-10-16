import type { HotspotCoordinate, ParsedReport, TimingPath, TimingSpatialCorrelationFinding } from '../types';
import { contextForAssertion, contextForReport, contextsComparable } from './contextPolicy';
import { createPhysicalIdentityResolver } from './physicalIdentity';
import { correlateTimingPlacementCongestionBatch, timingPathInstanceNames } from './spatialEvidence';

/** Read-only projection of server-ingested evidence. This creates no execution
 * authority and never fills missing source fields with synthetic facts. */
export function importedSpatialEvidence(reports: ParsedReport[]) {
  const registered = reports.filter(r => r.captureProvenance);
  if (!registered.length) return null;
  if (registered.length !== reports.length) throw new Error('Mixed registered and unbound report contexts; upload separate report sets.');
  const capture = registered[0].captureProvenance!;
  const execution = contextForReport(registered[0]);
  const sourceContext = contextForAssertion(capture.sourceContext);
  if (!execution.complete || !sourceContext.complete) throw new Error('Incomplete imported capture context.');
  for (const report of registered) {
    const provenance = report.captureProvenance!;
    if (provenance.manifestSha256 !== capture.manifestSha256 || provenance.captureId !== capture.captureId
      || !contextsComparable(execution, contextForReport(report))
      || !contextsComparable(sourceContext, contextForAssertion(provenance.sourceContext))) throw new Error('Mixed capture/design/run contexts are refused.');
    const artifact = Object.values(capture.artifacts).find(a => a.file === report.fileName);
    if (!artifact || report.ingestionIdentity?.artifactChecksum !== artifact.sha256) throw new Error('Imported capture artifact binding is missing or changed.');
    if (report.spatialEvidence && !contextsComparable(sourceContext, report.spatialEvidence.evidence.context)) throw new Error('Spatial source context mismatch.');
  }
  const paths = registered.flatMap(r => r.metrics.timing_paths || []);
  const placement = registered.find(r => r.spatialEvidence?.kind === 'placement')?.spatialEvidence;
  const congestion = registered.find(r => r.spatialEvidence?.kind === 'congestion')?.spatialEvidence;
  const nativeIndices = new Map<string, number>();
  for (const report of registered) {
    const starts = report.content ? report.content.split(/\r?\n/).flatMap((line, i) => /^Startpoint:/.test(line) ? [i + 1] : []) : report.nativePathSourceLines || [];
    if (starts.some((line, i) => !Number.isSafeInteger(line) || line < 1 || (i > 0 && line <= starts[i - 1]))) throw new Error('Invalid native source-path order.');
    for (const path of report.metrics.timing_paths || []) {
      const index = starts.indexOf(path.provenance?.sourceLineStart ?? -1);
      if (index >= 0 && path.id) nativeIndices.set(path.id, index);
    }
  }
  const coordinates: HotspotCoordinate[] = [];
  const findings: TimingSpatialCorrelationFinding[] = [];
  let comparisonPathId: string | null = null;
  const resolutions = [] as ReturnType<ReturnType<typeof createPhysicalIdentityResolver>>[];
  if (placement?.kind === 'placement' && placement.evidence.state === 'observed') {
    const evidence = placement.evidence;
    const resolve = createPhysicalIdentityResolver([...evidence.placements.map(p => p.instanceName), ...(evidence.unplacedInstanceNames || [])]);
    const byName = new Map(evidence.placements.map(p => [p.instanceName, p]));
    for (const name of [...new Set(paths.flatMap(timingPathInstanceNames))].sort()) {
      const resolution = resolve(name); resolutions.push(resolution);
      const physical = resolution.physicalName ? byName.get(resolution.physicalName) : undefined;
      if (physical) coordinates.push({ id: physical.instanceName, type: 'PLACEMENT', point: [...physical.locationMicrons], source: 'REAL_COORDINATE',
        description: `${name}: ${physical.provenance.fileName} line ${physical.provenance.line}; DEF DBU/${physical.unitsPerMicron} = microns` });
    }
    if (congestion?.kind === 'congestion' && congestion.evidence.state === 'observed') {
      for (const finding of correlateTimingPlacementCongestionBatch(paths.map(path => ({ path, context: capture.sourceContext })), evidence, congestion.evidence)) {
        if (finding.state === 'SUPPORTED') findings.push(finding);
        else if (!comparisonPathId && finding.state === 'INSUFFICIENT_EVIDENCE'
          && finding.identityResolutions?.length && finding.identityResolutions.every(r => r.placementSource)
          && finding.reasons.includes('Observed timing-path placements do not fall inside an observed congestion hotspot bbox.')) comparisonPathId = finding.timingPathId;
      }
    }
  }
  if (congestion?.kind === 'congestion' && congestion.evidence.state === 'observed') {
    for (const hotspot of congestion.evidence.hotspots) coordinates.push({ id: hotspot.id, type: 'CONGESTION', bbox: [...hotspot.bboxMicrons],
      source: 'REAL_COORDINATE', description: `${hotspot.provenance.fileName} line ${hotspot.provenance.line}: ${hotspot.provenance.excerpt}`,
      relatedNodes: findings.filter(f => f.hotspotIds.includes(hotspot.id)).flatMap(f => f.timingPathId ? [f.timingPathId] : []) });
  }
  return { capture, paths, nativeIndices, resolutions, findings, coordinates, comparisonPathId,
    placedInstances: placement?.kind === 'placement' ? placement.evidence.placements.length : 0,
    hotspots: congestion?.kind === 'congestion' ? congestion.evidence.hotspots : [],
    complete: !!paths.length && placement?.kind === 'placement' && congestion?.kind === 'congestion' };
}
