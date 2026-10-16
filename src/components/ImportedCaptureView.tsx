import React, { useEffect, useMemo, useState } from 'react';
import type { ParsedReport } from '../types';
import { importedSpatialEvidence } from '../lib/importedSpatialEvidence';
import { TimingPathExplorer } from './TimingPathExplorer';
import { PhysicalExplorer } from './PhysicalExplorer';
import { HistoricalInvestigationPreview } from './HistoricalInvestigationPreview';

export function ImportedCaptureView({ reports }: { reports: ParsedReport[] }) {
  const result = useMemo(() => {
    try { return { view: importedSpatialEvidence(reports), error: '' }; }
    catch (error) { return { view: null, error: (error as Error).message }; }
  }, [reports]);
  const [selected, setSelected] = useState<string | null>(null);
  const [hotspots, setHotspots] = useState<string[]>([]);
  const view = result.view;
  useEffect(() => {
    setSelected(view?.findings[0]?.timingPathId || view?.paths[0]?.id || null);
    setHotspots(view?.findings[0]?.hotspotIds || []);
  }, [view]);
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!view) return null;
  const context = view.capture.sourceContext;
  const resolved = view.resolutions.filter(r => r.state === 'EXACT' || r.state === 'NORMALIZED');
  const selectPath = (id: string) => { setSelected(id); setHotspots(view.findings.find(f => f.timingPathId === id)?.hotspotIds || []); };
  const selectedPaths = view.paths.filter(p=>p.id===selected);
  const selectedReports = reports.filter(r=>r.metrics.timing_paths?.some(p=>p.id===selected));
  const selection = selectedPaths.length===1 && selectedReports.length===1 && selected
    ? {captureId:view.capture.captureId,manifestSha256:view.capture.manifestSha256,reportId:selectedReports[0].id,timingPathId:selected} : null;
  return <section aria-label="Imported capture evidence" data-testid="imported-capture" className="min-w-0 space-y-4 rounded-xl border border-cyan-500/30 p-3 sm:p-5 [overflow-wrap:anywhere]">
    <h2 className="text-xl font-semibold">Imported capture: {context.design}</h2>
    <p>{context.runId} · {context.stage} · {context.corner} · {context.mode} · {context.scenario}</p>
    <p>{reports.length} verified source files · {view.paths.length} timing paths · {view.hotspots.length} congestion markers · {resolved.length} resolved timing instances of {view.resolutions.length} · {view.placedInstances} placed DEF instances</p>
    <p>OpenROAD/OpenSTA · recorded tool version: {view.capture.tool.version}. Time: {view.capture.units.time}; spatial coordinates: {view.capture.units.distance}.</p>
    <p>Report-wide WNS/TNS are unknown unless explicitly reported. Missing path fields remain unavailable. Original capture provenance is separate from the authenticated ingestion owner/workspace.</p>
    {!view.complete && <p role="status">Select the matching timing report, placement DEF and congestion report together in one upload to complete the spatial view. Each upload replaces the displayed selection. If all three are already saved, use Report Explorer → Load saved capture. Missing files are not evidence of zero congestion or missing physical instances.</p>}
    <details><summary>Capture and source provenance</summary>
      <p>Manifest SHA-256: {view.capture.manifestSha256}</p>
      <p>Historical owner: {context.ownerId}; historical workspace: {context.workspaceId}</p>
      <p>Tool image: {view.capture.tool.imageId}; executable SHA-256: {view.capture.tool.executableSha256}</p>
      {reports.map(r => <p key={r.id}>{r.fileName} · SHA-256 {r.ingestionIdentity?.artifactChecksum} · report {r.id} · {r.status}</p>)}
    </details>
    <div data-testid="capture-overlaps">
      <h3 className="font-semibold">Geometric hotspot overlap ({view.findings.length})</h3>
      <p>Geometric co-location only; timing causality and routing detour are unproved. No repair or native execution is requested.</p>
      {view.findings.map(f => {
        const path = view.paths.find(p => p.id === f.timingPathId)!;
        const native = path.id ? view.nativeIndices.get(path.id) : undefined;
        return <div key={path.id} className="border border-white/20 rounded p-3">
          <button onClick={() => selectPath(path.id!)}>Select {native === undefined ? 'source path' : `native path ${native} (zero-based)`}</button>
          <p>{path.id} · slack {path.slack} · {path.startpoint} → {path.endpoint} · {path.group} · {path.pathType}</p>
          <p>Timing {path.reportSource}: lines {path.provenance?.sourceLineStart}–{path.provenance?.sourceLineEnd}; slack line {path.provenance?.slackSourceLine}.</p>
          <p>Instances: {f.matchingInstances.join(', ')}; hotspots: {f.hotspotIds.join(', ')}.</p>
          {f.identityResolutions?.filter(r => f.matchingInstances.includes(r.staName)).map(r => <p key={r.staName}>{r.staName}: {r.state}; DEF {r.placementSource?.fileName} line {r.placementSource?.line}</p>)}
        </div>;
      })}
    </div>
    <div className="h-[520px]"><TimingPathExplorer paths={view.paths} selectedPathId={selected} onSelectPath={selectPath} filter="" /></div>
    {selection && <HistoricalInvestigationPreview key={JSON.stringify([selection,view.complete])} selection={selection} available={view.complete} nativeIndex={view.nativeIndices.get(selection.timingPathId)} />}
    <h3 className="font-semibold">Source-backed placement and congestion (microns)</h3>
    <div><PhysicalExplorer coordinates={view.coordinates} selectedPathId={selected} selectedHotspotIds={hotspots}
      onSelectHotspot={id => { setHotspots([id]); setSelected(view.findings.find(f => f.hotspotIds.includes(id))?.timingPathId || null); }} onAction={() => {}} readOnly /></div>
    <details><summary>Resolved instance identities and source lines ({resolved.length})</summary>
      <p>{view.resolutions.filter(r => r.state === 'EXACT').length} exact; {view.resolutions.filter(r => r.state === 'NORMALIZED').length} normalized; {view.resolutions.filter(r => r.state === 'UNRESOLVED' || r.state === 'AMBIGUOUS').length} unresolved or ambiguous.</p>
      <ul className="max-h-72 overflow-y-auto custom-scrollbar">{view.resolutions.map(r => <li key={r.staName}>{r.staName} → {r.physicalName || 'Unavailable'} ({r.state})</li>)}</ul>
    </details>
  </section>;
}
