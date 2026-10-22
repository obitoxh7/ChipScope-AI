import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ParsedReport } from '../types';
import { importedSpatialEvidence } from '../lib/importedSpatialEvidence';
import { TimingPathExplorer } from './TimingPathExplorer';
import { PhysicalExplorer } from './PhysicalExplorer';
import { derivePhysicalFootprints } from '../lib/physicalFootprints';
import { HistoricalInvestigationPreview } from './HistoricalInvestigationPreview';
import { comparisonPaths, placementSequence, DELAY_BREAKDOWN } from '../lib/capturePresentation';
import { buildCaptureGraph } from '../lib/engineering/captureGraph';
import { CaptureGraphExplorer } from './CaptureGraphExplorer';
import { apiFetch } from '../lib/apiClient';
import { validatePhysicalSnapshot, type DefPhysicalSnapshot } from '../lib/defPhysicalSnapshot';
import { placementOriginCoordinates } from '../lib/placementOrigins';
import { derivePlacementSpan } from '../lib/placementSpan';
import { physicalCoverage } from '../lib/physicalCoverage';
import { PhysicalCoverageMatrix } from './PhysicalCoverageMatrix';
import { profileCapture } from '../lib/captureProfiler';
import { CaptureProfiler } from './CaptureProfiler';
import { deriveEcoCandidates } from '../lib/ecoCandidates';
import { EcoCandidateProfiler } from './EcoCandidateProfiler';

export function ImportedCaptureView({ reports }: { reports: ParsedReport[] }) {
  const result = useMemo(() => {
    try { return { view: importedSpatialEvidence(reports), error: '' }; }
    catch (error) { return { view: null, error: (error as Error).message }; }
  }, [reports]);
  const [selected, setSelected] = useState<string | null>(null);
  const [hotspots, setHotspots] = useState<string[]>([]);
  const view = result.view;
  const [placementMode,setPlacementMode]=useState<'timing'|'all'>('timing');
  useEffect(()=>setPlacementMode('timing'),[view]);
  const renderedCoordinates=useMemo(()=>{
    if(!view||placementMode==='timing')return {coordinates:view?.coordinates||[],error:''};
    const placement=reports.find(r=>r.spatialEvidence?.kind==='placement')?.spatialEvidence;
    try{if(placement?.kind!=='placement')throw Error('Observed DEF placements unavailable.');return {coordinates:[...placementOriginCoordinates(placement.evidence),...view.coordinates.filter(c=>c.type!=='PLACEMENT')],error:''};}
    catch(e){return {coordinates:[],error:e instanceof Error?e.message:'Placement origins unavailable.'};}
  },[reports,view,placementMode]);
  const [loadedPhysical,setPhysical]=useState<DefPhysicalSnapshot|null>(null),[physicalError,setPhysicalError]=useState(''),[physicalLoading,setPhysicalLoading]=useState(false);
  const physical=loadedPhysical&&view&&loadedPhysical.binding.captureId===view.capture.captureId&&loadedPhysical.binding.manifestSha256===view.capture.manifestSha256
    &&reports.some(r=>r.id===loadedPhysical.binding.placementReportId&&r.ingestionIdentity?.contextIdentity===loadedPhysical.binding.contextIdentity)?loadedPhysical:null;
  const physicalRequest=useRef<AbortController|null>(null);
  const footprints=useMemo(()=>{try{return physical?derivePhysicalFootprints(physical,reports):undefined;}catch{return undefined;}},[physical,reports]);
  useEffect(()=>{physicalRequest.current?.abort();setPhysical(null);setPhysicalError('');setPhysicalLoading(false);return()=>physicalRequest.current?.abort();},[view]);
  const loadPhysical=async()=>{
    if(!view||physicalLoading)return;const controller=new AbortController();physicalRequest.current=controller;setPhysicalLoading(true);setPhysicalError('');
    try{const query=new URLSearchParams({captureId:view.capture.captureId,manifestSha256:view.capture.manifestSha256});const response=await apiFetch('/api/reports/physical-snapshot?'+query,{signal:controller.signal});
      if(!response.ok)throw Error('Verified physical snapshot unavailable.');const value=validatePhysicalSnapshot(await response.json(),reports);if(!controller.signal.aborted)setPhysical(value);
    }catch(e){if(!controller.signal.aborted){setPhysical(null);setPhysicalError(e instanceof Error?e.message:'Physical snapshot unavailable.');}}
    finally{if(!controller.signal.aborted)setPhysicalLoading(false);}
  };
  const graph=useMemo(()=>{
    try{return {value:view?buildCaptureGraph(reports,view):null,error:''};}
    catch(e){return {value:null,error:e instanceof Error?e.message:'Graph unavailable.'};}
  },[reports,view]);
  const sequence = useMemo(() => view ? placementSequence(view, view.paths.find(p => p.id === selected)) : null, [view, selected]);
  const spanProjection=useMemo(()=>{const path=view?.paths.find(p=>p.id===selected);try{return {value:view&&path?derivePlacementSpan(view,path):null,error:''};}catch(e){return {value:null,error:e instanceof Error?e.message:'Placement span unavailable.'};}},[view,selected]);
  const span=spanProjection.value;
  const profile=useMemo(()=>{try{return {value:view&&graph.value?profileCapture(reports,view,graph.value):null,error:''};}catch(e){return {value:null,error:e instanceof Error?e.message:'Capture profiler unavailable.'};}},[reports,view,graph.value]);
  const physicalRef=useRef<HTMLDivElement>(null);
  const candidates=useMemo(()=>{const path=view?.paths.find(p=>p.id===selected);try{return {value:view&&graph.value&&path?deriveEcoCandidates(reports,view,graph.value,path,physical):null,error:''};}catch(e){return {value:null,error:e instanceof Error?e.message:'Candidate evidence unavailable.'};}},[reports,view,graph.value,selected,physical]);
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
  const cases = comparisonPaths(view);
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
    {profile.error&&<p role="alert">{profile.error}</p>}
    {profile.value&&<CaptureProfiler profile={profile.value} onSelectPath={selectPath} onInspect={id=>{setHotspots([id]);physicalRef.current?.scrollIntoView({block:'center'});}} />}
    {cases.length > 0 && <section aria-label="Engineering comparison" className="space-y-2 rounded border border-white/20 p-3">
      <label htmlFor="capture-case">Compare source-backed cases</label>
      <select id="capture-case" data-testid="capture-case" className="block w-full min-w-0 rounded bg-slate-950 p-2" value={cases.some(p=>p.id===selected) ? selected! : ''} onChange={e=>{if(e.target.value)selectPath(e.target.value);}}>
        <option value="" disabled>Select a comparison case</option>
        {cases.map(p=><option key={p.id} value={p.id}>Native path {view.nativeIndices.get(p.id!)} (zero-based): {view.findings.some(f=>f.timingPathId===p.id) ? 'geometric overlap' : 'no observed bbox overlap'}; slack {p.slack}</option>)}
      </select>
      <p>Selection sends no investigation request. Request the authenticated preview below for its actual outcome and confidence. Geometric association does not establish causation.</p>
    </section>}
    {selectedPaths.map(p=><section key={p.id} data-testid="selected-path-evidence" className="space-y-1 rounded border border-white/20 p-3">
      <h3>Selected path: {p.id}</h3><p>{p.startpoint} → {p.endpoint}; slack {p.slack}; {p.group}; {p.pathType}</p>
      <p>{p.reportSource}: lines {p.provenance?.sourceLineStart}–{p.provenance?.sourceLineEnd}; slack line {p.provenance?.slackSourceLine}.</p>
      <p>Spatial relationship: {view.findings.find(f=>f.timingPathId===p.id)?.relationship || 'No verified hotspot association for this path.'}</p>
      <p>delay_breakdown_status: {DELAY_BREAKDOWN.delay_breakdown_status}. {DELAY_BREAKDOWN.reason}</p>
      <p data-testid="placement-sequence">Placement sequence: {sequence?.state}; {sequence?.segments.reduce((n,s)=>n+s.length,0)} reported instance visits; unresolved: {sequence?.missing.join(', ') || 'none among instance pins'}. Dashed lines illustrate reported pin order, including clock pins. They are not routed wires, active arcs, routing layers or distances. Ports have no inferred placement; gaps are not connected.</p>
    </section>)}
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
    {selection && <HistoricalInvestigationPreview key={JSON.stringify([selection,view.complete])} selection={selection} available={view.complete} nativeIndex={view.nativeIndices.get(selection.timingPathId)} report={selectedReports[0]} enrichment={{view,reports,graph:graph.value,physical}} />}
    {graph.error && <p role="alert">{graph.error}</p>}
    {candidates.error&&<p role="alert">{candidates.error}</p>}
    {candidates.value&&<EcoCandidateProfiler key={candidates.value.timingPathId} profile={candidates.value} onInspect={id=>{setHotspots([id]);physicalRef.current?.scrollIntoView({block:'center'});}} />}
    {graph.value && <CaptureGraphExplorer graph={graph.value} selectedPathId={selected} />}
    {spanProjection.error&&<p role="status">{spanProjection.error}</p>}
    {span&&<section data-testid="placement-span" className="space-y-2 rounded border border-white/20 p-3">
      <h3>Instance-Origin Manhattan Placement Span</h3>
      <p>Reported origin-visit coverage: {span.state}. Supported hops: {span.supportedHops}; unavailable hops: {span.unavailableHops}; same-instance consecutive stage transitions collapsed: {span.sameInstanceStageTransitions}.</p>
      <p>Total for supported hops: {span.totalSupportedMicrons===null?'Unavailable':`${span.totalSupportedMicrons.toFixed(3)} µm`}; maximum supported hop: {span.maxSupportedMicrons===null?'Unavailable':`${span.maxSupportedMicrons.toFixed(3)} µm`}. A partial sum is not a complete path length.</p>
      <p>{span.limitations.join(' ')}</p><p>Policy: {span.policy}; timing lines {span.source.timingLineStart}–{span.source.timingLineEnd}; placement SHA-256 {span.source.placementSha256}.</p>
      <details><summary>Reported hops and gaps ({span.hops.length})</summary><ul className="max-h-64 overflow-auto">{span.hops.map((h,i)=><li key={i}>{h.from} → {h.to}: {h.distanceMicrons===null?`Unavailable (${h.reason})`:`${h.distanceMicrons.toFixed(3)} µm`}; stage ordinals {h.fromStage??'reported boundary'} → {h.toStage??'reported boundary'}.</li>)}</ul></details>
    </section>}
    <h3 className="font-semibold">Source-backed placement and congestion (microns)</h3>
    <label className="block">Placement coverage<select data-testid="placement-mode" className="block w-full rounded bg-slate-950 p-2" value={placementMode} onChange={e=>setPlacementMode(e.target.value as 'timing'|'all')}><option value="timing">Timing-related placements</option><option value="all">All DEF placement origins</option></select></label>
    {renderedCoordinates.error&&<p role="alert">{renderedCoordinates.error}</p>}
    {placementMode==='all'&&<p data-testid="all-origin-coverage">All DEF placement origins: {renderedCoordinates.coordinates.filter(c=>c.type==='PLACEMENT').length} of {view.placedInstances}. Markers show reported origins, not physical cell boundaries. Selected-path sequence and congestion geometry remain separate evidence.</p>}
    <section data-testid="physical-snapshot" className="space-y-2 rounded border border-white/20 p-3">
      <h3>Bounded Physical-Design Evidence Snapshot</h3>
      <button data-testid="load-physical-snapshot" className="rounded border border-white/20 p-2 disabled:opacity-50" disabled={physicalLoading||!view.complete} onClick={()=>void loadPhysical()}>{physicalLoading?'Loading verified physical evidence…':'Load verified DEF physical evidence'}</button>
      {physicalError&&<p role="alert">{physicalError}</p>}
      <p>Die boundary: {physical?.geometry.state||'Unavailable until verified geometry is loaded'}. Core boundary: unavailable. Placement origins and padded viewing bounds are distinct from physical boundaries.</p>
      {physical?.geometry.die&&<p data-testid="die-geometry">DEF DIEAREA: {physical.geometry.die.bboxDbu.join(', ')} DBU; {physical.geometry.die.bboxMicrons.join(', ')} microns. {physical.geometry.dbuPerMicron} DBU/µm; units line {physical.geometry.unitsLine}; DIEAREA line {physical.geometry.die.sourceLine}. {physical.fileName} · SHA-256 {physical.binding.placementArtifactSha256}.</p>}
      {physical?.geometry.reasons.map(r=><p key={r}>{r}</p>)}
      {physical?.cellMasters&&<p data-testid="cell-master-coverage">Cell-master evidence: {physical.cellMasters.state}; {physical.cellMasters.instances.length} source-backed instance/master associations; {physical.cellMasters.distinctMasters.length} distinct masters. Family and variant tokens describe naming only; electrical drive is unavailable.</p>}
      <p data-testid="lef-geometry-source" className="[overflow-wrap:anywhere]">{physical?.lefGeometry?`Verified SKY130HD LEF: ${physical.lefGeometry.source.fileName}; SHA-256 ${physical.lefGeometry.source.sha256}; ${footprints?.footprints.length||0} supported placement boxes; ${footprints?.unsupported.length||0} unsupported.`:'Authoritative LEF geometry unavailable; origin-only inspection remains available.'}</p>
      {footprints&&<p data-testid="footprint-associations">INSTANCE_ORIGIN_IN_HOTSPOT: {footprints.associations.filter(a=>a.relationship==='INSTANCE_ORIGIN_IN_HOTSPOT').length}; INSTANCE_FOOTPRINT_OVERLAPS_HOTSPOT: {footprints.associations.filter(a=>a.relationship==='INSTANCE_FOOTPRINT_OVERLAPS_HOTSPOT').length}. Footprint overlap requires positive area; boundary-only contact is excluded. Origin inclusion retains inclusive boundaries. Both are spatial associations; congestion causation remains unverified. Investigation verdicts are unchanged.</p>}
      <PhysicalCoverageMatrix rows={physicalCoverage(view,physical,span)} />
    </section>
    <p data-testid="physical-coverage">Timing-related placement subset: {view.coordinates.filter(c=>c.type==='PLACEMENT').length} timing-related instances of {view.placedInstances} placed DEF instances, plus {view.hotspots.length} congestion markers. Current rendered origins: {renderedCoordinates.coordinates.filter(c=>c.type==='PLACEMENT').length}. {physical?.geometry.state==='AVAILABLE'?'Die boundary supplied by the verified additive snapshot; core boundary unavailable.':'Die/core boundaries unavailable in the saved representation.'} Padded viewport extents are not physical boundaries. Marker boxes retain native report geometry and source lines; no routing cause is inferred.</p>
    <div ref={physicalRef} data-testid="physical-inspection-target"><PhysicalExplorer coordinates={renderedCoordinates.coordinates} originCloud={placementMode==='all'} dieGeometry={physical?.geometry} cellMasters={physical?.cellMasters} footprints={footprints} pathSequence={sequence || undefined} selectedPathId={selected} selectedHotspotIds={hotspots}
      onSelectHotspot={id => { setHotspots([id]);const pathId=view.findings.find(f => f.hotspotIds.includes(id))?.timingPathId;if(pathId)setSelected(pathId); }} onAction={() => {}} readOnly /></div>
    <details><summary>Resolved instance identities and source lines ({resolved.length})</summary>
      <p>{view.resolutions.filter(r => r.state === 'EXACT').length} exact; {view.resolutions.filter(r => r.state === 'NORMALIZED').length} normalized; {view.resolutions.filter(r => r.state === 'UNRESOLVED' || r.state === 'AMBIGUOUS').length} unresolved or ambiguous.</p>
      <ul className="max-h-72 overflow-y-auto custom-scrollbar">{view.resolutions.map(r => <li key={r.staName}>{r.staName} → {r.physicalName || 'Unavailable'} ({r.state})</li>)}</ul>
    </details>
  </section>;
}
