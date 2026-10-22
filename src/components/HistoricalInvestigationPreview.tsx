import React, { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/apiClient';
import { readSavedInvestigationResponse } from '../lib/savedInvestigationResponse';
import type { SavedInvestigationResult, SavedInvestigationSelection } from '../lib/engineering/investigation';
import type { ParsedReport } from '../types';
import { evidenceMarkdown, type EvidenceEnrichment } from '../lib/evidenceMarkdown';
import { diagnosticTcl } from '../lib/diagnosticTcl';

/** Mounted with a capture/path key by the existing capture selection owner. */
export function HistoricalInvestigationPreview({selection, available, nativeIndex, report, enrichment}: {
  selection: SavedInvestigationSelection; available: boolean; nativeIndex?: number; report?: ParsedReport;
  enrichment?: EvidenceEnrichment;
}) {
  const [result,setResult]=useState<SavedInvestigationResult|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const [saving,setSaving]=useState(false),[saved,setSaved]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();},[]);
  const load=async()=>{
    if(request.current || !available)return;
    const controller=new AbortController();request.current=controller;setLoading(true);setResult(null);setError('');
    const timeout=setTimeout(()=>controller.abort('deadline'),240_000);
    try {
      const response=await apiFetch('/api/reports/investigation-preview',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(selection),signal:controller.signal});
      const data=await readSavedInvestigationResponse(response,selection);
      if(controller.signal.aborted)return;
      setResult(data);
    } catch(e) {
      // Selection unmount aborts and cannot publish into a new component.
      if(controller.signal.reason==='deadline')setError('Preview failed: request deadline exceeded.');
      else if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Preview failed.');
    } finally {clearTimeout(timeout);if(request.current===controller)request.current=null;if(!controller.signal.aborted || controller.signal.reason==='deadline')setLoading(false);}
  };
  const plan=result?.preview;
  const save=async()=>{
    if(saving || !result || result.status!=='RESOLVED')return;
    setSaving(true);setSaved('');setError('');
    try{const r=await apiFetch('/api/investigations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(selection)}),body=await r.json();
      if(!r.ok || !body.record?.id || Object.entries(selection).some(([k,v])=>body.record.selection?.[k]!==v))throw Error('Investigation save failed; no successful persistence was confirmed.');
      setSaved(`${body.duplicate?'Existing':'Saved'} historical investigation: ${body.record.id}`);
    }catch(e){setError(e instanceof Error?e.message:'Investigation save failed.');}finally{setSaving(false);}
  };
  const download=()=>{
    if(!result || !report || loading)return;
    try {
      const text=evidenceMarkdown({selection,result,report,enrichment,exportedAt:new Date().toISOString()});
      const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='chipscope-evidence.md';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){setError(e instanceof Error?e.message:'Evidence export failed.');}
  };
  return <section aria-label="Historical investigation preview" data-testid="historical-preview" className="min-w-0 space-y-3 rounded border border-cyan-500/30 p-3 [overflow-wrap:anywhere]">
    <h3 className="font-semibold">Historical investigation preview</h3>
    <p>Selected capture: {selection.captureId} · {nativeIndex===undefined?'Selected source path':`native path ${nativeIndex} (zero-based)`}</p>
    <p className="text-xs text-slate-400">Report: {selection.reportId} · path: {selection.timingPathId}</p>
    <p className="text-sm">A deterministic review of saved evidence. This does not execute a tool or establish timing causality.</p>
    <button data-testid="request-investigation-preview" className="rounded border border-white/20 p-2 disabled:opacity-50" disabled={!available || loading} onClick={()=>void load()}>
      {loading?'Loading historical preview…':'Request investigation preview'}
    </button>
    {result?.status==='RESOLVED' && report && <button data-testid="download-evidence-markdown" className="rounded border border-white/20 p-2 disabled:opacity-50" disabled={loading} onClick={download}>Download evidence Markdown</button>}
    {result?.status==='RESOLVED' && <button data-testid="save-investigation" className="rounded border border-white/20 p-2 disabled:opacity-50" disabled={loading||saving} onClick={()=>void save()}>{saving?'Saving investigation…':'Save investigation to Engineering Memory'}</button>}
    <div data-testid="diagnostic-tcl-status" className="space-y-1 text-sm"><button disabled className="rounded border border-white/20 p-2 opacity-50">Diagnostic TCL export unavailable</button><p>{diagnosticTcl.state}: {diagnosticTcl.reason}</p><details><summary>Missing compatibility prerequisites</summary><ul>{diagnosticTcl.missingPrerequisites.map(p=><li key={p}>{p}</li>)}</ul></details></div>
    {saved&&<p role="status" data-testid="investigation-saved">{saved}</p>}
    {!available && <p role="status">Unsupported: load the complete matching saved timing, placement and congestion capture first.</p>}
    {loading && <p role="status">Validating the saved capture and selected source path…</p>}
    {error && <p role="alert" data-testid="preview-error">{error}</p>}
    {result && result.status!=='RESOLVED' && <p role="alert" data-testid="preview-refusal">{result.status==='UNSUPPORTED'?'Unsupported':'Rejected or unavailable'}: {result.code}</p>}
    {plan && result?.binding && <div data-testid="preview-result" data-path-id={selection.timingPathId} data-capture-id={selection.captureId} className="space-y-3">
      <p>Result: {plan.state} · historical evidence · causation unverified</p>
      <p className="text-xs">Timing artifact SHA-256: {result.binding.timingArtifactSha256} · source lines {result.binding.sourceLineStart}–{result.binding.sourceLineEnd}</p>
      <p className="text-xs">Historical report/path: {result.binding.historicalReportId} · {result.binding.historicalTimingPathId}</p>
      {plan.subject && <p>{plan.subject.context.design} · {plan.subject.context.runId} · {plan.subject.context.stage} · {plan.subject.context.corner} · {plan.subject.context.mode} · {plan.subject.context.scenario}<br/>{plan.subject.startpoint} → {plan.subject.endpoint} · {plan.subject.group} · {plan.subject.timingScope}</p>}
      {plan.observedProblem && <p>Observed fact: reported selected-path slack {plan.observedProblem.measurement.value} {plan.observedProblem.measurement.unit}. Deterministic derivation: below zero.</p>}
      {plan.state==='NO_OBSERVED_PROBLEM' && <p>No reported negative setup condition was established for this selection. This does not establish signoff.</p>}
      {plan.state==='BLOCKED_EVIDENCE' && <p role="status">Unsupported evidence for a preview: {plan.reasons.join(', ')}</p>}
      {plan.previews.map(p=><article key={p.id} className="space-y-2 rounded border border-white/10 p-3" data-hypothesis={p.hypothesisCategory}>
        <h4>{p.hypothesisCategory}: <strong>{p.hypothesisState}</strong> · confidence {p.confidence} (ceiling {p.confidenceCeiling})</h4>
        <p>{p.rationale}</p><p>Suggested investigation: {p.investigation.description}</p>
        <p>Missing or unsupported evidence: {p.missingEvidence.join(', ') || 'None recorded'}</p>
        <p>Expected numeric improvement: unavailable · {p.executionState} · non-executable</p>
      </article>)}
      <details><summary>Facts, derivations, relationships and source provenance</summary><ul className="max-h-72 overflow-auto space-y-2">
        {plan.assessment?.evidence.map(e=><li key={e.id}><strong>{e.kind}</strong>: {e.statement} {e.measurement?`${e.measurement.value} ${e.measurement.unit}`:''}
          {e.provenance.map((s,i)=><div key={i}>{s.fileName}: lines {s.lineStart}–{s.lineEnd} · {s.method}</div>)}
          <span className="text-xs">Evidence ID: {e.id} · source evidence: {e.sourceEvidenceIds.join(', ') || 'direct source'}</span>
        </li>)}
      </ul></details>
      <details><summary>Uncertainty and limitations</summary><ul>{plan.limitations.map(l=><li key={l}>{l}</li>)}</ul></details>
    </div>}
  </section>;
}
