import { useEffect, useMemo, useState } from 'react';
import type { CaptureEvidenceGraph } from '../lib/engineering/captureGraph';
import { queryGraph } from '../lib/engineering/evidence';

export function CaptureGraphExplorer({graph,selectedPathId}:{graph:CaptureEvidenceGraph;selectedPathId:string|null}){
  const pathRoot=selectedPathId?graph.pathNodes[selectedPathId]:undefined;
  const [focus,setFocus]=useState(pathRoot||''),[search,setSearch]=useState('');
  useEffect(()=>{setFocus(pathRoot||'');setSearch('');},[pathRoot,graph]);
  const neighborhood=useMemo(()=>queryGraph(graph,{relatedTo:focus}),[graph,focus]);
  const matches=neighborhood.nodes.filter(n=>!search||`${n.label} ${n.type}`.toLowerCase().includes(search.toLowerCase()));
  const current=graph.nodes.find(n=>n.id===focus);
  return <section aria-label="Evidence Graph Explorer" data-testid="capture-graph" className="min-w-0 space-y-3 rounded border border-white/20 p-3 [overflow-wrap:anywhere]">
    <h3 className="font-semibold">Evidence Graph Explorer</h3>
    <p>{graph.nodes.length} entities · {graph.edges.length} relationships · {graph.nodes.filter(n=>n.type==='instance').length} unique canonical physical instances. Policy: {graph.policy}.</p>
    <p>Source-backed capture projection. Reported pin order includes unclassified clock/data traversal. Geometry is deterministic and non-causal; unknown layer and severity remain unavailable.</p>
    <button className="rounded border border-white/20 p-2" onClick={()=>{setFocus(pathRoot||'');setSearch('');}}>Selected path neighborhood</button>
    <label className="block">Search this neighborhood<input aria-label="Search capture graph" className="block w-full rounded bg-slate-950 p-2" value={search} onChange={e=>setSearch(e.target.value)} /></label>
    {current && <details open data-testid="graph-focus"><summary>{current.type}: {current.label}</summary><p>{JSON.stringify(current.properties)}</p><p>Graph identity: {current.id}</p>{current.sources?.map((s,i)=><p key={i}>{s.fileName}: {s.lineStart===null?'report-level source':`lines ${s.lineStart}–${s.lineEnd}`} · SHA-256 {s.artifactSha256}</p>)}</details>}
    <p>Showing {Math.min(matches.length,80)} of {matches.length} directly connected entities. Select a stage, occurrence, instance, placement, source report or hotspot to inspect its next neighborhood.</p>
    <div className="max-h-72 overflow-auto space-y-2">{matches.slice(0,80).map(n=><button key={n.id} data-graph-type={n.type} className="block w-full rounded border border-white/10 p-2 text-left" onClick={()=>{setFocus(n.id);setSearch('');}}>{n.type}: {n.label} · {n.kind}</button>)}</div>
    <details><summary>Relationship provenance ({neighborhood.edges.length})</summary><ul className="max-h-64 overflow-auto">{neighborhood.edges.slice(0,100).map((e,i)=><li key={i}>{e.relation} · {e.kind} · {e.derivation?`${e.derivation.method} v${e.derivation.version}`:'reported source membership'} · causation {e.causation}{e.sources?.map((s,j)=><p key={j}>{s.fileName}: {s.lineStart===null?'report-level':`${s.lineStart}–${s.lineEnd}`} · SHA-256 {s.artifactSha256}</p>)}</li>)}</ul></details>
  </section>;
}
