import { useMemo, useState } from 'react';
import type { CaptureProfile } from '../lib/captureProfiler';

export function CaptureProfiler({profile,onInspect,onSelectPath}:{profile:CaptureProfile;onInspect:(id:string)=>void;onSelectPath:(id:string)=>void}){
  const [groupKey,setGroup]=useState(''),[search,setSearch]=useState('');
  const group=profile.groups.find(g=>g.key===groupKey)||profile.groups[0];
  const rows=useMemo(()=>profile.instances.filter(r=>r.groupKey===group?.key&&r.instanceName.toLowerCase().includes(search.toLowerCase())),[profile,group,search]);
  const regions=profile.hotspots.filter(r=>r.groupKey===group?.key),ns=(v:number|null)=>v===null?'Unavailable':`${v.toFixed(4)} ns`;
  return <section data-testid="qor-profiler" aria-label="Capture Bottleneck and QoR Summary" className="min-w-0 space-y-3 rounded border border-cyan-500/30 p-3 [overflow-wrap:anywhere]">
    <h3 className="text-lg font-semibold">Capture Bottleneck &amp; QoR Summary</h3>
    <p data-testid="qor-summary">{profile.state} · {profile.totalCapturedPaths} captured paths; {profile.supportedSlackPaths} supported canonical slack values; {profile.negativeSlackPaths} negative; {profile.missingSlackPaths} missing; {profile.unclassifiedPaths} UNCLASSIFIED.</p>
    <p>Minimum Observed Captured Slack: {ns(profile.minimumObservedCapturedSlackNs)}. Captured-Subset Negative-Slack Sum: {ns(profile.capturedSubsetNegativeSlackSumNs)}. A scalar is withheld across incomparable groups/scopes. These are not full-design WNS/TNS.</p>
    <label className="block">Reported path group / analysis scope<select data-testid="qor-group" className="block w-full min-w-0 rounded bg-slate-950 p-2" value={group?.key||''} onChange={e=>setGroup(e.target.value)}>{profile.groups.map(g=><option key={g.key} value={g.key}>{g.name??'UNCLASSIFIED'} · {g.scope} · {g.paths} captured · {g.state}</option>)}</select></label>
    {group&&<p data-testid="qor-group-summary">Reported path group {group.name??'UNCLASSIFIED'} / {group.scope}: {group.state}; {group.negativeSlackPaths} negative paths of {group.supportedSlackPaths} with supported slack; minimum {ns(group.minimumObservedCapturedSlackNs)}; captured-subset negative sum {ns(group.capturedSubsetNegativeSlackSumNs)}. Clock group beyond this literal source label: UNCLASSIFIED.</p>}
    <p>Coverage: {profile.coverage.canonicalPlacedInstances} unambiguous canonical placed names; {profile.coverage.ambiguousPlacementNames} ambiguous placement names; {profile.coverage.unresolvedOccurrences} unresolved and {profile.coverage.ambiguousOccurrences} ambiguous graph occurrences. Physical capture: {profile.coverage.physicalEvidenceComplete?'complete supported report set':'PARTIAL'}.</p>
    <h4 className="font-semibold">Physical instance association frequency</h4>
    <p>Rank: distinct failing captured paths descending, worst supported slack ascending, canonical identity ascending. Repeated visits within one path count once. Reported clock traversal can be included; this is not an electrical bottleneck diagnosis.</p>
    <label className="block">Search ranked physical instances<input data-testid="bottleneck-search" className="block w-full rounded bg-slate-950 p-2" value={search} onChange={e=>setSearch(e.target.value)} /></label>
    <p>Showing {Math.min(rows.length,30)} of {rows.length} matching instances.</p>
    <div className="max-h-96 space-y-2 overflow-auto">{rows.slice(0,30).map((r,i)=><article data-testid="bottleneck-row" data-instance={r.instanceName} key={r.graphNodeId} className="rounded border border-white/20 p-2">
      <p>{i+1}. <strong>{r.instanceName}</strong> · {r.distinctNegativePaths} distinct negative-slack paths; worst {ns(r.worstCapturedSlackNs)}; associated-path negative sum {ns(r.capturedPathNegativeSlackSumNs)}.</p>
      <p>Origin ({r.pointMicrons.join(', ')}) µm. {r.sources.map(s=>`${s.fileName} line ${s.lineStart}; SHA-256 ${s.artifactSha256}`).join('; ')}</p>
      <button className="mr-2 rounded border border-white/20 p-1" onClick={()=>onInspect(r.instanceName)}>Inspect physical instance</button>{r.pathIds.length>0&&<button className="rounded border border-white/20 p-1" onClick={()=>onSelectPath(r.pathIds[0])}>Select first associated path</button>}
    </article>)}</div>
    <h4 className="font-semibold">Congestion regions: Geometric Association Priority</h4>
    <p>Distinct failing paths, then distinct instances visited by those paths, descending; stable hotspot ID tie-break. All-instance counts use full placement evidence, separately from failing-path visits. Severity and routing layer are unknown.</p>
    <div className="max-h-80 space-y-2 overflow-auto">{regions.slice(0,30).map(r=><article data-testid="hotspot-priority-row" data-hotspot={r.hotspotId} key={r.graphNodeId} className="rounded border border-white/20 p-2">
      <p><strong>{r.hotspotId}</strong>: {r.distinctNegativePaths} distinct negative paths; {r.allAssociatedPlacedInstances} all associated placed instances; {r.violatingPathVisitedInstances} visited by negative paths. Box [{r.bboxMicrons.join(', ')}] µm. Layer {r.layer??'UNKNOWN'}; severity UNKNOWN.</p>
      <p>{r.sources.map(s=>`${s.fileName} lines ${s.lineStart}–${s.lineEnd}; SHA-256 ${s.artifactSha256}`).join('; ')}</p>
      <button className="mr-2 rounded border border-white/20 p-1" onClick={()=>onInspect(r.hotspotId)}>Inspect congestion region</button>{r.pathIds.length>0&&<button className="rounded border border-white/20 p-1" onClick={()=>onSelectPath(r.pathIds[0])}>Select associated path</button>}
    </article>)}</div>
    {regions.length>30&&<p>Showing the first 30 of {regions.length} regions in this group.</p>}
    {!rows.length&&<p>No supported instance associations in this filter/group; this does not prove absence of design violations.</p>}
    <details><summary>Policy and interpretation limits</summary><p>{profile.policy} · capture {profile.captureId} · manifest SHA-256 {profile.manifestSha256}</p>{profile.limitations.map(l=><p key={l}>{l}</p>)}</details>
  </section>;
}
