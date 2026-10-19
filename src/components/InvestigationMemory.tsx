import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/apiClient';
import type { InvestigationRecord } from '../lib/engineering/investigationMemory';
import { investigationMarkdown } from '../lib/investigationMarkdown';

export function InvestigationMemory(){
  const [records,setRecords]=useState<InvestigationRecord[]>([]),[selected,setSelected]=useState<string|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
  const request=useRef<AbortController|null>(null);
  const load=async()=>{request.current?.abort();const controller=new AbortController();request.current=controller;setLoading(true);setError('');
    try{const r=await apiFetch('/api/investigations',{signal:controller.signal}),data=await r.json();if(!r.ok||data.schemaVersion!==1||!Array.isArray(data.records))throw Error('Authenticated investigation history unavailable.');if(!controller.signal.aborted){setRecords(data.records);setSelected(null);}}
    catch(e){if(!controller.signal.aborted){setRecords([]);setSelected(null);setError(e instanceof Error?e.message:'History unavailable.');}}
    finally{if(!controller.signal.aborted)setLoading(false);}
  };
  useEffect(()=>{void load();return()=>request.current?.abort();},[]);
  const record=records.find(r=>r.id===selected);
  const download=()=>{if(!record)return;try{const content=investigationMarkdown(record,new Date().toISOString()),url=URL.createObjectURL(new Blob([content],{type:'text/markdown;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='chipscope-historical-investigation.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){setError(e instanceof Error?e.message:'Historical export unavailable.');}};
  return <section aria-label="Persistent investigation memory" data-testid="investigation-memory" className="min-w-0 space-y-4 p-5 [overflow-wrap:anywhere]">
    <h2 className="text-xl font-semibold">Engineering Investigation Memory</h2>
    <p>Authenticated historical investigations. These records are not live design state, autonomous learning or validated ECO outcomes. Each record retains its own capture, context and algorithm versions.</p>
    <button disabled={loading} className="rounded border border-white/20 p-2" onClick={()=>void load()}>Refresh investigation history</button>
    {loading&&<p role="status">Loading authenticated history…</p>}{error&&<p role="alert">{error}</p>}
    {!loading&&!error&&<p>{records.length} saved investigations</p>}
    <div className="max-h-80 space-y-2 overflow-auto">{records.map(r=><button key={r.id} data-testid="memory-record" data-record-id={r.id} className="block w-full rounded border border-white/20 p-3 text-left" onClick={()=>setSelected(r.id)}>
      {r.capture.sourceContext.design} · {r.selection.captureId} · {r.path.slackNs===null?'Slack unavailable':`${r.path.slackNs} ns`} · {r.result.code}<br/>{r.createdAt} · {r.id}
    </button>)}</div>
    {record&&<article data-testid="memory-detail" className="space-y-2 rounded border border-cyan-500/30 p-3">
      <h3>Historical investigation · {record.result.code}</h3><p>{record.createdAt} · {record.context.runId} · {record.context.corner} · {record.context.mode} · {record.context.scenario}</p>
      <button data-testid="download-historical-markdown" className="rounded border border-white/20 p-2" onClick={download}>Download historical evidence Markdown</button>
      <p>Capture: {record.selection.captureId} · manifest SHA-256 {record.selection.manifestSha256}</p><p>Report/path: {record.selection.reportId} · {record.selection.timingPathId}</p>
      <p>{record.path.startpoint??'Unavailable'} → {record.path.endpoint}; slack {record.path.slackNs===null?'Unavailable':`${record.path.slackNs} ns`}; source lines {record.path.sourceLineStart}–{record.path.sourceLineEnd}</p>
      <p>Historical report/path: {record.result.binding?.historicalReportId} · {record.result.binding?.historicalTimingPathId}</p>
      <p>Reasons: {record.result.preview?.reasons.join(', ')||'None recorded'}. Validated engineering outcome: unavailable.</p>
      {record.result.preview?.previews.map(p=><p key={p.id}>{p.hypothesisCategory}: {p.hypothesisState} / {p.confidence}; missing evidence: {p.missingEvidence.join(', ')||'None recorded'}; causation unverified.</p>)}
      <details><summary>Sources and historical versions</summary><p>Schema {record.schemaVersion} · {JSON.stringify(record.algorithms)}</p>{Object.values(record.capture.artifacts).map(a=><p key={a.file}>{a.file} · SHA-256 {a.sha256}</p>)}<p>{record.result.preview?.limitations.join(', ')}</p></details>
    </article>}
  </section>;
}
