import { useEffect, useMemo, useRef, useState } from 'react';
import type { ParsedReport } from '../types';
import { ImportedCaptureView } from './ImportedCaptureView';
import {
  addRun, approveAction, buildGraph, buildTwin, compareRuns, createRun, deriveDecisions, emptyMemory,
  executeAction, exportMemory, parseMemory, proposeAction, queryGraph, readMemory, removeRun, representDesign,
  retrieveExperience, writeMemory, type EngineeringMemory, type GraphNode, type RunContext, type WorkflowAction,
} from '../lib/engineering';

const control = 'rounded-lg border border-white/20 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-40';
const section = 'rounded-xl border border-white/10 bg-slate-900/60 p-5 space-y-3';
const describe = (error: unknown) => error instanceof Error ? error.message : 'Unexpected evidence operation failure.';

function download(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([typeof value === 'string' ? value : JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function EngineeringWorkbench({ reports }: { reports: ParsedReport[] }) {
  const [memory, setMemory] = useState<EngineeringMemory>(emptyMemory);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState('');
  const [baseline, setBaseline] = useState('');
  const [label, setLabel] = useState('');
  const [context, setContext] = useState<RunContext>({ design: '', stage: '', corner: '', mode: '' });
  const [query, setQuery] = useState('');
  const [nodeType, setNodeType] = useState('');
  const [relatedTo, setRelatedTo] = useState('');
  const [busy, setBusy] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const stored = readMemory(localStorage);
      setMemory(stored);
      setSelected(stored.runs.at(-1)?.id || '');
      setReady(true);
    } catch (failure) { setError(`Local memory could not be loaded. Existing stored data was preserved. ${describe(failure)}`); }
  }, []);

  useEffect(() => {
    const common = (field: 'designName' | 'stage' | 'corner' | 'mode') => {
      const values = [...new Set(reports.map(report => report[field]).filter(Boolean))];
      return values.length === 1 ? values[0]! : '';
    };
    setContext({ design: common('designName'), stage: common('stage'), corner: common('corner'), mode: common('mode') });
  }, [reports]);

  const run = memory.runs.find(item => item.id === selected);
  const twin = useMemo(() => run ? buildTwin(run) : null, [run]);
  const graph = useMemo(() => run ? buildGraph(run) : { nodes: [], edges: [] }, [run]);
  const matches = useMemo(() => queryGraph(graph, { text: query, type: nodeType as GraphNode['type'] || undefined, relatedTo: relatedTo || undefined }), [graph, query, nodeType, relatedTo]);
  const decisions = useMemo(() => twin ? deriveDecisions(twin) : [], [twin]);
  const experience = useMemo(() => run ? retrieveExperience(memory, run) : [], [run, memory]);
  const comparison = useMemo(() => {
    const before = memory.runs.find(item => item.id === baseline);
    if (!before || !run) return { deltas: [], error: '' };
    try { return { deltas: compareRuns(before, run), error: '' }; }
    catch (failure) { return { deltas: [], error: describe(failure) }; }
  }, [baseline, run, memory]);

  const persist = (next: EngineeringMemory) => {
    if (!ready) throw new Error('Local memory is unavailable; the existing store has not been replaced.');
    writeMemory(localStorage, next);
    setMemory(next);
  };
  const perform = (operation: () => void) => {
    setError(''); setNotice('');
    try { operation(); } catch (failure) { setError(describe(failure)); }
  };
  const save = () => perform(() => {
    const saved = createRun(reports, context, crypto.randomUUID(), label, new Date().toISOString());
    persist(addRun(memory, saved));
    setSelected(saved.id); setRelatedTo('');
    setNotice('Run saved in this browser. Raw report text was excluded; normalized evidence and source excerpts were retained.');
  });
  const updateAction = (action: WorkflowAction) => persist({ ...memory, actions: [...memory.actions.filter(item => item.id !== action.id), action] });
  const requestExecution = async (action: WorkflowAction) => {
    if (!run) return;
    setBusy(true); setError(''); setNotice('');
    try { updateAction(await executeAction(action, run)); }
    catch (failure) { setError(describe(failure)); }
    finally { setBusy(false); }
  };
  const importFile = async (file?: File) => {
    if (!file) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('Import exceeds the 4 MiB local memory limit.');
      const imported = parseMemory(await file.text(), true);
      const existingIds = new Set(memory.runs.map(item => item.id));
      if (imported.runs.some(item => existingIds.has(item.id))) throw new Error('Import contains an existing run ID. Existing runs were preserved.');
      const merged = parseMemory(JSON.stringify({ ...memory, runs: [...memory.runs, ...imported.runs], actions: [...memory.actions, ...imported.actions] }));
      persist(merged);
      if (!selected) setSelected(imported.runs[0]?.id || '');
      setNotice('Evidence imported. Imported execution claims are blocked and excluded from validated learning.');
    } catch (failure) { setError(describe(failure)); }
    finally { setBusy(false); if (importInput.current) importInput.current.value = ''; }
  };

  return <div className="min-h-0 min-w-0 space-y-6 p-3 sm:p-6 text-slate-100 max-w-7xl mx-auto w-full overflow-y-auto [overflow-wrap:anywhere]" data-testid="engineering-workbench">
    <header className="space-y-2">
      <h1 className="text-2xl font-semibold">Engineering Evidence Workbench</h1>
      <p className="text-sm text-slate-300">Report facts, run history, evidence graph, and reviewable engineering actions.</p>
      <p className="text-xs text-slate-400">Memory is local to this browser, limited to 30 runs / 4 MiB. It includes design names, normalized paths, and source excerpts. Use a trusted device and export a backup. It is not shared server storage.</p>
    </header>
    {error && <div role="alert" className="border border-red-400/40 rounded-lg p-3 text-red-200">{error}</div>}
    {notice && <p role="status" className="text-emerald-300">{notice}</p>}
    <ImportedCaptureView reports={reports} />

    <section className={section} aria-label="Save engineering run">
      <h2 className="font-semibold">Save current report evidence</h2>
      <p className="text-sm text-slate-400">{reports.length} active reports. Confirm they belong to one run. Explicit source metadata must match the context below.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="text-sm space-y-1">Run label<input className={`${control} w-full`} aria-label="Run label" value={label} onChange={event => setLabel(event.target.value)} maxLength={200} /></label>
        {(['design', 'stage', 'corner', 'mode'] as const).map(key => <label key={key} className="text-sm space-y-1 capitalize">{key}<input className={`${control} w-full`} aria-label={`Run ${key}`} value={context[key]} onChange={event => setContext({ ...context, [key]: event.target.value })} maxLength={200} /></label>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={control} onClick={save} disabled={!ready || !reports.length || busy || reports.some(r => r.captureProvenance)}>Save run locally</button>
        <button className={control} disabled={!ready || !memory.runs.length || busy} onClick={() => perform(() => download('chipscope-evidence-memory.json', exportMemory(memory)))}>Export memory</button>
        <button className={control} disabled={!ready || busy} onClick={() => importInput.current?.click()}>Import memory</button>
        <input ref={importInput} type="file" accept="application/json,.json" className="hidden" aria-label="Import evidence memory file" onChange={event => void importFile(event.target.files?.[0])} />
      </div>
      {!reports.length && <p className="text-sm text-amber-200">Upload reports using the report uploader to create a run.</p>}
      {reports.some(r => r.captureProvenance) && <p className="text-sm text-amber-200">Use Load saved capture in Report Explorer to retrieve this capture from the authenticated backend. Local backend mode stores complete reports on disk. The bounded browser-memory format supports normalized reports only; full spatial captures are not saved there.</p>}
    </section>

    <section className={section} aria-label="Run history">
      <h2 className="font-semibold">Run history ({memory.runs.length}/30)</h2>
      <div className="flex flex-wrap gap-2">
        <select className={control} aria-label="Selected engineering run" value={selected} onChange={event => { setSelected(event.target.value); setRelatedTo(''); }}>
          <option value="">Select a saved run</option>{memory.runs.map(item => <option key={item.id} value={item.id}>{item.label} · {item.context.design} · {item.context.corner}</option>)}
        </select>
        {run && <>
          <button className={control} onClick={() => perform(() => download('chipscope-design-representation.json', representDesign(run, memory)))}>Export design representation</button>
          <button className={control} onClick={() => perform(() => {
            if (!window.confirm(`Remove local run "${run.label}" and its actions/outcomes? Export a backup first if needed.`)) return;
            persist(removeRun(memory, run.id)); setSelected(''); setBaseline('');
            setNotice('Local run and its dependent actions/outcomes removed. Recovery requires an exported backup.');
          })}>Remove selected run</button>
        </>}
      </div>
      {!run && <p className="text-sm text-slate-400">No run selected. Saved runs appear here with immutable report evidence.</p>}
      {run && <p className="text-sm text-slate-400">{run.context.stage} · {run.context.corner} · {run.context.mode} · recorded {run.createdAt}. Context is user asserted and checked against available source metadata.</p>}
    </section>

    {run && twin && <>
      <section className={section} aria-label="Evidence digital twin">
        <h2 className="font-semibold">Design state digital twin</h2>
        <p className="text-sm text-slate-400">An evidence snapshot. Physical simulation and signoff certification require external validated tool runs. Conflicting report values remain unresolved.</p>
        <p className="text-sm text-amber-200">Missing report domains: {twin.missingDomains.join(', ') || 'none of the tracked domains; report presence alone does not establish coverage'}.</p>
        <div className="overflow-auto max-h-96"><table className="w-full text-sm text-left"><thead><tr><th className="p-2">Domain / metric</th><th className="p-2">State</th><th className="p-2">Value</th><th className="p-2">Evidence</th></tr></thead><tbody>
          {twin.metrics.map(metric => <tr key={`${metric.domain}/${metric.metric}`} className="border-t border-white/10">
            <td className="p-2">{metric.domain} / {metric.metric}</td><td className="p-2">{metric.state}</td><td className="p-2">{metric.value === null ? 'Unknown' : `${metric.value} ${metric.unit}`}</td>
            <td className="p-2">{metric.evidence.map(item => <div key={item.id}>{item.fileName}: {item.raw} ({item.kind}; {item.provenance.line === null ? item.provenance.method : `line ${item.provenance.line}`})</div>)}</td>
          </tr>)}
        </tbody></table></div>
        {!twin.metrics.length && <p>No supported normalized metrics are available in this run.</p>}
      </section>

      <section className={section} aria-label="Run comparison">
        <h2 className="font-semibold">Measured run comparison</h2>
        <select className={control} aria-label="Comparison baseline run" value={baseline} onChange={event => setBaseline(event.target.value)}>
          <option value="">Choose baseline</option>{memory.runs.filter(item => item.id !== run.id).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <p className="text-sm text-slate-400">Deltas are current minus baseline. Design, stage, corner, mode, domain, and units must match. A missing or conflicting value produces no delta.</p>
        {comparison.error && <p role="alert" className="text-amber-200">{comparison.error}</p>}
        {!!comparison.deltas.length && <div className="overflow-auto"><table className="w-full text-sm text-left"><thead><tr><th>Metric</th><th>Baseline</th><th>Current</th><th>Delta</th><th>Trend</th></tr></thead><tbody>{comparison.deltas.map(item => <tr key={`${item.domain}/${item.metric}`} className="border-t border-white/10"><td className="py-2">{item.domain}/{item.metric}</td><td>{item.before ?? 'Unknown'}</td><td>{item.after ?? 'Unknown'}</td><td>{item.delta === null ? 'Unknown' : `${Number(item.delta.toPrecision(8))} ${item.unit}`}</td><td>{item.trend}</td></tr>)}</tbody></table></div>}
      </section>

      <section className={section} aria-label="Queryable evidence graph">
        <h2 className="font-semibold">Evidence graph</h2>
        <p className="text-sm text-slate-400">{graph.nodes.length} entities, {graph.edges.length} relationships. Select an entity to inspect its directly connected evidence.</p>
        <div className="flex flex-wrap gap-2"><input className={control} aria-label="Search graph evidence" placeholder="Search entity or property" value={query} onChange={event => setQuery(event.target.value)} />
          <select className={control} aria-label="Graph entity type" value={nodeType} onChange={event => setNodeType(event.target.value)}><option value="">All entities</option>{[...new Set(graph.nodes.map(node => node.type))].sort().map(type => <option key={type}>{type}</option>)}</select>
          {relatedTo && <button className={control} onClick={() => setRelatedTo('')}>Clear neighborhood filter</button>}
        </div>
        <p className="text-xs text-slate-400">Showing {Math.min(100, matches.nodes.length)} of {matches.nodes.length} matching entities. Export includes the complete graph.</p>
        <div className="max-h-80 overflow-auto space-y-2">{matches.nodes.slice(0, 100).map(node => <button key={node.id} className="block text-left w-full rounded border border-white/10 p-2 text-sm hover:bg-white/5" onClick={() => { setRelatedTo(node.id); setQuery(''); setNodeType(''); }}><span className="text-cyan-300">{node.type}</span> · {node.label}<span className="text-slate-400"> · {node.kind}</span></button>)}{!matches.nodes.length && <p>No matching graph entities.</p>}</div>
        {relatedTo && <ul className="text-xs text-slate-400 space-y-1">{matches.edges.slice(0, 100).map((edge, index) => <li key={index}>{graph.nodes.find(node => node.id === edge.from)?.label} → {edge.relation} → {graph.nodes.find(node => node.id === edge.to)?.label}</li>)}</ul>}
      </section>

      <section className={section} aria-label="Engineering decision workflow">
        <h2 className="font-semibold">Evidence-driven decisions and workflow</h2>
        <p className="text-sm text-slate-400">Rules identify reported violations or conflicting evidence. Root cause, ECO benefit, and closure probability remain unknown until supported. No proprietary EDA adapter is installed in this workbench.</p>
        {!decisions.length && <p className="text-sm">No supported violation or conflict rule fired. This does not establish signoff readiness.</p>}
        {decisions.map(decision => {
          const action = memory.actions.find(item => item.decisionId === decision.id);
          return <article key={decision.id} className="rounded border border-white/10 p-4 space-y-2">
            <h3 className="font-medium">{decision.title}</h3><p className="text-sm">{decision.rationale}</p>
            <p className="text-sm text-slate-300">{decision.action}</p>
            <p className="text-xs text-amber-200">Prerequisites: {decision.prerequisites.join('; ')}.</p>
            <p className="text-xs text-slate-400">{decision.evidenceIds.length} source observations · expected numeric improvement: unavailable</p>
            {!action && <button className={control} disabled={busy} onClick={() => perform(() => updateAction(proposeAction(run, decision)))}>Propose review action</button>}
            {action && <div className="space-y-2"><p className="text-sm">Workflow: {action.state}{action.reason ? ` — ${action.reason}` : ''}</p>
              {['proposed', 'blocked'].includes(action.state) && <button className={control} disabled={busy} onClick={() => perform(() => updateAction(approveAction(action)))}>Approve for tool review</button>}
              {action.state === 'approved' && <button className={control} disabled={busy} onClick={() => void requestExecution(action)}>Check execution availability</button>}
            </div>}
          </article>;
        })}
      </section>
      <section className={section} aria-label="Validated engineering learning">
        <h2 className="font-semibold">Validated outcome memory</h2>
        <p className="text-sm text-slate-400">{experience.length} comparable validated execution outcomes. Retrieval requires a tool receipt, later comparable measurements, and matching design context. AI suggestions and unexecuted actions are excluded.</p>
        {!experience.length && <p className="text-sm text-amber-200">No eligible outcomes. Calibrated prediction is unavailable without a validated outcome dataset.</p>}
        {experience.map(item => <p key={item.outcome.id} className="text-sm">{item.action}: {item.outcome.deltas.filter(delta => delta.delta !== null).length} measured changes. {item.applicability}.</p>)}
      </section>
    </>}
  </div>;
}
