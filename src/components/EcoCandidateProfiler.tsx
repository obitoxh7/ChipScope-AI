import { useState } from 'react';
import type { EcoCandidateProfile } from '../lib/ecoCandidates';
export function EcoCandidateProfiler({profile,onInspect}:{profile:EcoCandidateProfile;onInspect:(id:string)=>void}){
  const [search,setSearch]=useState(''),rows=profile.variants.filter(v=>v.instanceName.toLowerCase().includes(search.toLowerCase())||v.defMaster?.toLowerCase().includes(search.toLowerCase()));
  return <section data-testid="eco-candidates" data-path-id={profile.timingPathId} className="min-w-0 space-y-3 rounded border border-amber-500/30 p-3 [overflow-wrap:anywhere]">
    <h3 className="text-lg font-semibold">ECO Investigation Candidate Profiler</h3><p>{profile.state} · selected reported path only · read-only · improvement unverified. This analysis does not change the authenticated investigation verdict.</p>
    <p>Observed physical/master data, derived geometry and investigation priorities are separate. Library-verified replacement candidates: unavailable. Expected improvement: unavailable. Load verified DEF physical evidence to compare master names.</p>
    <h4 className="font-semibold">Observed variants and potential family investigations</h4>
    <label className="block">Search candidate instances or masters<input data-testid="eco-search" className="block w-full rounded bg-slate-950 p-2" value={search} onChange={e=>setSearch(e.target.value)} /></label><p>Showing {Math.min(20,rows.length)} of {rows.length} matching observed instances; {profile.unresolvedOccurrences} unresolved occurrences.</p>
    <div className="max-h-80 space-y-2 overflow-auto">{rows.slice(0,20).map(v=><article data-testid="eco-variant" data-instance={v.instanceName} key={v.graphNodeId} className="rounded border border-white/20 p-2">
      <p><strong>{v.instanceName}</strong>: {v.state}. DEF master: {v.defMaster??'Unavailable'}; timing/DEF consistency: {v.masterConsistency}. Reported timing masters: {v.reportedTimingMasters.join(', ')||'Unavailable'}.</p>
      <p>Origin ({v.pointMicrons.join(', ')}) µm; family {v.naming.family??'UNKNOWN'}; variant token {v.naming.variant??'UNKNOWN'} ({v.naming.state}). {v.familyInvestigationOnly?'Potential family investigation: naming relationship only; no verified replacement.':'Family investigation withheld without consistent supported naming evidence.'}</p>
      <p>{v.occurrenceIds.length} distinct reported visits; hotspot origin overlap: {v.hotspotIds.join(', ')||'none observed'}. {v.sources.map(s=>`${s.fileName} line ${s.lineStart}; SHA-256 ${s.artifactSha256}`).join('; ')}</p>
      <button className="rounded border border-white/20 p-1" onClick={()=>onInspect(v.instanceName)}>Inspect supporting placement</button>
    </article>)}</div>
    <h4 className="font-semibold">Longest supported instance-origin hops</h4><p>Up to three geometric investigation priorities; reported origin-visit coverage {profile.span.state}, {profile.span.unavailableHops} unavailable hops. These are not routed wires or buffering locations.</p>
    {profile.longHops.map((h,i)=><article data-testid="eco-long-hop" key={h.fromOccurrenceId+h.toOccurrenceId} className="rounded border border-white/20 p-2">
      <p>{i+1}. {h.fromInstance} → {h.toInstance}: {h.distanceMicrons.toFixed(3)} µm Manhattan span; path coverage {h.pathCoverage}; adjacent unresolved gap {h.adjacentUnresolvedGap?'YES':'none in adjacent reported hops'}.</p>
      <p>Origins ({h.fromPointMicrons.join(', ')}) → ({h.toPointMicrons.join(', ')}) µm. DEF lines {h.fromSources.map(s=>s.lineStart).join(', ')} → {h.toSources.map(s=>s.lineStart).join(', ')}. Stage ordinals {h.fromStageOrdinal} → {h.toStageOrdinal}; individual timing lines unavailable.</p>
      <details><summary>Occurrence identities and sources</summary><p>{h.fromOccurrenceId} → {h.toOccurrenceId}</p>{[...h.fromSources,...h.toSources].map((s,j)=><p key={j}>{s.fileName}: {s.lineStart} · SHA-256 {s.artifactSha256}</p>)}</details>
      <button className="mr-2 rounded border border-white/20 p-1" onClick={()=>onInspect(h.fromInstance)}>Inspect start placement</button><button className="rounded border border-white/20 p-1" onClick={()=>onInspect(h.toInstance)}>Inspect end placement</button>
    </article>)}
    {!profile.longHops.length&&<p>UNAVAILABLE: no supported consecutive origin pair.</p>}
    <details><summary>Missing evidence and interpretation limits</summary><p>{profile.policy}</p>{profile.limitations.map(l=><p key={l}>{l}</p>)}</details>
  </section>;
}
