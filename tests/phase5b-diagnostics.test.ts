import assert from 'node:assert/strict';
import test from 'node:test';
import { derivePathHypotheses } from '../src/lib/engineering/hypotheses';
import type { DiagnosticPathEvidence } from '../src/lib/engineering/model';
import { normalizeEngineeringQuantity } from '../src/lib/evidenceContract';
import { parseOpenstaDiagnosticUnits, parseOpenstaPathDiagnostics, validatePathDiagnostics } from '../src/lib/reportAdapters';
import { diagnosticFixture, diagnosticRow } from './helpers/phase5bSynthetic';

function bind(d: DiagnosticPathEvidence, f = diagnosticFixture()) {return validatePathDiagnostics(d,{path:f.path,reportId:f.input.selection.reportId,context:f.input.run.context});}
const facts = (f: ReturnType<typeof diagnosticFixture>) => derivePathHypotheses(f.input).evidence.filter(e=>e.diagnosticMeasurement);
test('Phase 5B fixed-width parser preserves per-pin originals, canonical units, association and provenance', () => {
  const f = diagnosticFixture('ps','fF'), d = f.diagnostics;
  assert.equal(d.state,'partial',JSON.stringify(d.reasons)); assert.deepEqual(bind(d,f),[]);
  const m = d.measurements.find(m=>m.metric==='pin_slew' && m.association.pin==='launch/Z9')!;
  assert.equal(m.value,.127); assert.equal(m.original.value,127); assert.equal(m.original.unit,'ps'); assert.equal(m.unit,'ns');
  assert.equal(m.association.edge,'fall'); assert.equal(m.association.net,'data_bus[2]'); assert.equal(m.association.netPosition,'following');
  assert.ok(m.provenance.source.line>=f.path.provenance!.sourceLineStart); assert.ok(m.provenance.netSource!.text.includes('data_bus[2]'));
  assert.equal(m.provenance.unitSource!.unit,'ps'); assert.equal(m.provenance.source.artifactSha256,d.artifact.sha256);
  assert.equal(d.measurements.find(m=>m.metric==='pin_capacitance' && m.association.pin==='launch/Z9')!.value,.014);
  const step = d.measurements.find(m=>m.metric==='pin_step_delay' && m.association.pin==='launch/Z9')!;
  const cum = d.measurements.find(m=>m.metric==='pin_cumulative_time' && m.association.pin==='launch/Z9')!;
  assert.equal(step.value,.449); assert.equal(cum.value,1.651); assert.equal(step.provenance.field,'incremental'); assert.equal(cum.provenance.field,'cumulative');
  assert.equal(d.measurements.find(m=>m.metric==='data_arrival')!.value,1.873); // repeated signed summary ignored
});
test('Phase 5B blanks stay unknown while literal zero fanout/capacitance/CRPR stays observed', () => {
  const f = diagnosticFixture(), d=f.diagnostics; assert.deepEqual(bind(d,f),[]);
  const absent=d.measurements.find(m=>m.metric==='pin_fanout' && m.association.pin==='logic/P7')!;
  assert.equal(absent.value,null); assert.equal(absent.original.token,null); assert.equal(absent.state,'unknown');
  const zero=d.measurements.find(m=>m.metric==='pin_fanout' && m.association.pin==='logic/Z9')!;
  assert.equal(zero.value,0); assert.equal(zero.state,'observed');
  assert.equal(d.measurements.find(m=>m.metric==='clock_crpr_adjustment')!.value,0);
  assert.equal(facts(f).some(e=>e.id===absent.id),false); assert.equal(facts(f).some(e=>e.id===zero.id),true);
});
test('Phase 5B clock quantities and roles remain distinct; no latency difference or skew substitution', () => {
  const f=diagnosticFixture(), d=f.diagnostics; assert.deepEqual(bind(d,f),[]);
  const network=d.measurements.find(m=>m.metric==='clock_network_latency')!;
  assert.equal(network.value,10); assert.equal(network.association.clock,'virtual'); assert.equal(network.association.clockRole,'capture');
  const source=d.measurements.find(m=>m.metric==='clock_source_latency')!;
  assert.equal(source.value,0); assert.equal(source.association.clockRole,'launch');
  assert.equal(d.measurements.find(m=>m.metric==='clock_uncertainty_adjustment')!.value,-1);
  assert.equal(d.measurements.some(m=>m.metric==='explicit_clock_skew'),false);
  assert.equal(d.measurements.find(m=>m.metric==='clock_edge_time' && m.association.clock==='virtual')!.value,2000);
  assert.equal(d.measurements.filter(m=>m.metric==='clock_cumulative_time' && m.value===2010).length,2);
});
test('Phase 5B hypotheses consume observations without promoting co-location, slew or clocks to a mechanism', () => {
  const f=diagnosticFixture(); const before=derivePathHypotheses({...f.input,diagnostics:undefined}), after=derivePathHypotheses(f.input);
  assert.deepEqual(after.reasons,[]); assert.ok(facts(f).length>0);
  assert.deepEqual(after.findings.map(f=>[f.category,f.state,f.confidence,f.supportingEvidence,f.missingEvidence]),before.findings.map(f=>[f.category,f.state,f.confidence,f.supportingEvidence,f.missingEvidence]));
  assert.ok(after.findings.every(f=>f.diagnosticEvidenceIds!.length>0 && f.causation==='unverified' && !f.suggestedInvestigation.executable));
  assert.ok(after.findings.find(f=>f.category==='DRIVER_SLEW_HIGH_FANOUT')!.missingEvidence.includes('COMPATIBLE_TRANSITION_LIMIT'));
  assert.ok(after.findings.find(f=>f.category==='CLOCK_SKEW_ANOMALY')!.missingEvidence.includes('DEFENSIBLE_CLOCK_SKEW_REFERENCE'));
  assert.doesNotMatch(JSON.stringify(after),/"metric":"net_delay_ratio"|"state":"VERIFIED_CAUSE"|"metric":"transition_violation"|"metric":"high_fanout_count"/);
});
const mutations: Record<string,(d:DiagnosticPathEvidence)=>void> = {
  'missing measurement':d=>{d.measurements.shift();},
  'missing provenance':d=>{delete (d.measurements[0] as Partial<typeof d.measurements[0]>).provenance;},
  'wrong path':d=>{d.path.pathId='other';},
  'wrong pin':d=>{d.measurements.find(m=>m.association.pin)!.association.pin='other/P';},
  'wrong net':d=>{d.measurements.find(m=>m.association.net)!.association.net='other-net';},
  'wrong clock':d=>{d.measurements.find(m=>m.association.clock)!.association.clock='other-clock';},
  'max/min mixed':d=>{d.measurements[0].timingScope='hold';},
  'unit mismatch':d=>{d.measurements[0].unit='pF';},
  'invalid unit':d=>{d.unitSources.time!.unit='cycles';},
  NaN:d=>{d.measurements[0].value=NaN;}, Infinity:d=>{d.measurements[0].value=Infinity;},
  'duplicate evidence':d=>{d.measurements.push(structuredClone(d.measurements[0]));},
  'conflicting value':d=>{d.measurements[0].value=999;},
  'stale evidence':d=>{d.freshness='STALE';},
  'unknown freshness':d=>{d.freshness='UNKNOWN';},
  'unsupported batch':d=>{d.state='unsupported';},
  'conflicting batch':d=>{d.state='conflicting';},
  'cell/net semantic confusion':d=>{(d.measurements.find(m=>m.metric==='pin_step_delay')! as {metric:string}).metric='net_delay';},
  'cumulative/incremental swap':d=>{d.measurements.find(m=>m.metric==='pin_step_delay')!.metric='pin_cumulative_time';},
  'CRPR as latency':d=>{d.measurements.find(m=>m.metric==='clock_crpr_adjustment')!.metric='clock_network_latency';},
  'uncertainty as skew':d=>{d.measurements.find(m=>m.metric==='clock_uncertainty_adjustment')!.metric='explicit_clock_skew';},
  'latency as skew':d=>{d.measurements.find(m=>m.metric==='clock_network_latency')!.metric='explicit_clock_skew';},
  'missing becomes zero':d=>{const m=d.measurements.find(m=>m.state==='unknown')!;m.state='observed';m.value=0;},
  'forged extraction method':d=>{d.measurements[0].provenance.method='verified-by-LLM';},
  'forged source SHA':d=>{d.measurements[0].provenance.source.artifactSha256='0'.repeat(64);},
  'missing source line':d=>{d.measurements[0].provenance.source.line=0;},
  'wrong source text':d=>{d.measurements[0].provenance.source.text='0 clock clk';},
  'effective limit from another pin':d=>{(d.measurements[0] as unknown as Record<string,unknown>).limit={pin:'other/P',value:0,unit:'ns'};},
};
for (const [name,mutate] of Object.entries(mutations)) test(`Phase 5B rejects ${name} before diagnostic facts`,()=>{
  const f=diagnosticFixture(); mutate(f.diagnostics); assert.ok(bind(f.diagnostics,f).length>0);
  assert.equal(facts(f).length,0); const a=derivePathHypotheses(f.input);assert.ok(a.reasons.some(r=>r.startsWith('DIAGNOSTIC_')));assert.equal(a.diagnostics,undefined);
});
for (const axis of ['ownerId','projectId','workspaceId','design','runId','stage','corner','mode','scenario'] as const) test(`Phase 5B binds complete ${axis} on batch and individual observations`,()=>{
  const f=diagnosticFixture(); f.diagnostics.context[axis]='other'; assert.equal(bind(f.diagnostics,f)[0],'DIAGNOSTIC_CONTEXT_MISMATCH'); assert.equal(facts(f).length,0);
  const g=diagnosticFixture(); g.diagnostics.measurements[0].context[axis]='other'; assert.ok(bind(g.diagnostics,g).length>0); assert.equal(facts(g).length,0);
});
test('Phase 5B runtime units require unique explicit declarations; missing/duplicate/invalid cannot default',()=>{
  const sha='a'.repeat(64);
  for(const text of ['',' time 1ns\n time 1ps',' time 1ns\n time 1ns',' time 10ps',' time 1cycles']) assert.equal(parseOpenstaDiagnosticUnits(text,'units.log',sha).time,undefined);
  const f=diagnosticFixture(); delete f.parserInput.units.time; const d=parseOpenstaPathDiagnostics(f.parserInput);
  assert.equal(d.state,'unsupported');assert.equal(d.measurements.length,0);
  const g=diagnosticFixture(); delete g.parserInput.units.capacitance; const c=parseOpenstaPathDiagnostics(g.parserInput);
  assert.equal(c.state,'unsupported'); assert.ok(c.measurements.filter(m=>m.metric==='pin_capacitance' && m.original.token).every(m=>m.value===null && m.state==='unsupported'));
});
test('Phase 5B invalid numeric cells fail closed including fractional fanout and decimal underflow',()=>{
  for(const token of ['NaN','Infinity','-1','1e999','1e-400','1.01']) {
    const f=diagnosticFixture(); f.parserInput.text=f.parserInput.text.replace(diagnosticRow(['2','14','127','449','1651'],'v launch/Z9 (VENDOR_Z_STORAGE)'),diagnosticRow([token,'14','127','449','1651'],'v launch/Z9 (VENDOR_Z_STORAGE)'));
    // This is an isolated synthetic source mutation, not an EDA artifact edit.
    f.parserInput.path.provenance!.excerpt=f.parserInput.text.split('Startpoint:')[1] ? ('Startpoint:'+f.parserInput.text.split('Startpoint:')[1]).slice(0,1000) : '';
    const d=parseOpenstaPathDiagnostics(f.parserInput); assert.equal(d.state,'unsupported',token);assert.ok(d.reasons.length>0,token);
  }
});
test('Phase 5B canonical capacitance conversion rejects unsupported or nonfinite values without changing existing units',()=>{
  assert.equal(normalizeEngineeringQuantity('14','pF','fF')!.value,.014);
  assert.equal(normalizeEngineeringQuantity('1','pF','nF')!.value,1000);
  assert.equal(normalizeEngineeringQuantity('1','pF','F')!.value,1e12);
  for(const raw of ['1e-400','Infinity','NaN','1 cycles']) assert.equal(normalizeEngineeringQuantity(raw,'pF','pF'),null);
  assert.equal(normalizeEngineeringQuantity('127ps','ns')!.value,.127);
});
test('Phase 5B source identity, heading and boundary failures cannot be rescued by optional metadata',()=>{
  for(const mutate of [(f:ReturnType<typeof diagnosticFixture>)=>{f.parserInput.path.endpoint='other';},
    (f:ReturnType<typeof diagnosticFixture>)=>{f.parserInput.text=f.parserInput.text.replace('Fanout       Cap      Slew     Delay      Time   Description','Point Incr Path');},
    (f:ReturnType<typeof diagnosticFixture>)=>{f.parserInput.path.provenance!.sourceLineEnd-=8;},
    (f:ReturnType<typeof diagnosticFixture>)=>{f.parserInput.path.pathType='Hold';}]) {
    const f=diagnosticFixture();mutate(f);assert.equal(parseOpenstaPathDiagnostics(f.parserInput).state,'unsupported');
  }
});
test('Phase 5B arbitrary PDK names and artifact-declared DEF DBU need no technology assumptions',()=>{
  const f=diagnosticFixture(); assert.deepEqual(f.input.placement!.placements.find(p=>p.instanceName==='logic')!.locationMicrons,[2.5,3.5]);
  assert.equal(f.input.placement!.unitsPerMicron,2000); assert.deepEqual(bind(f.diagnostics,f),[]);
  assert.equal(derivePathHypotheses(f.input).findings.find(f=>f.category==='ROUTING_DETOUR_CONGESTION')!.state,'INCONCLUSIVE');
});
test('Phase 5B extraction and integration are deterministic and do not mutate original evidence',()=>{
  const f=diagnosticFixture(), copy=structuredClone(f.input);assert.deepEqual(parseOpenstaPathDiagnostics(f.parserInput),f.diagnostics);
  assert.deepEqual(derivePathHypotheses(f.input),derivePathHypotheses(structuredClone(f.input)));assert.deepEqual(f.input,copy);
});
test('Phase 5B repeated native pins, conflicting scalar rows and multiple clock frames refuse ambiguity',()=>{
  for(const extra of [diagnosticRow(['2','14','127','449','1651'],'v launch/Z9 (VENDOR_Z_STORAGE)'),
    diagnosticRow([null,null,null,'10','20'],'clock source latency'),
    diagnosticRow([null,null,null,'1','1'],'clock clk (fall edge)')]) {
    const f=diagnosticFixture();
    const lines=f.parserInput.text.split('\n'), i=lines.findIndex(l=>l.includes('data arrival time'));lines.splice(i,0,extra);
    f.parserInput.text=lines.join('\n');f.path.provenance!.sourceLineEnd++;
    f.path.provenance!.excerpt=f.parserInput.text.slice(f.parserInput.text.indexOf('Startpoint:')).slice(0,1000);
    const d=parseOpenstaPathDiagnostics(f.parserInput);assert.equal(d.state,'conflicting',JSON.stringify(d.reasons));assert.ok(bind(d,f).length>0);
  }
});
test('Phase 5B explicitly reported skew remains a separate observation without anomaly reference',()=>{
  const f=diagnosticFixture(), lines=f.parserInput.text.split('\n');
  const i=lines.findIndex(l=>l.includes('clock uncertainty'));
  lines.splice(i,0,diagnosticRow([null,null,null,'3','2013'],'clock skew'));f.parserInput.text=lines.join('\n');f.path.provenance!.sourceLineEnd++;
  f.input.diagnostics=parseOpenstaPathDiagnostics(f.parserInput);assert.deepEqual(bind(f.input.diagnostics,f),[]);
  assert.equal(f.input.diagnostics.measurements.find(m=>m.metric==='explicit_clock_skew')!.value,3);
  assert.equal(derivePathHypotheses(f.input).findings.find(f=>f.category==='CLOCK_SKEW_ANOMALY')!.state,'UNSUPPORTED');
});
test('Phase 5B missing fanout never borrows counts from neighbouring pins',()=>{
  const f=diagnosticFixture(), from=diagnosticRow(['2','14','127','449','1651'],'v launch/Z9 (VENDOR_Z_STORAGE)'), to=diagnosticRow([null,'14','127','449','1651'],'v launch/Z9 (VENDOR_Z_STORAGE)');
  f.parserInput.text=f.parserInput.text.replace(from,to);f.path.provenance!.excerpt=f.parserInput.text.slice(f.parserInput.text.indexOf('Startpoint:')).slice(0,1000);
  const d=parseOpenstaPathDiagnostics(f.parserInput);assert.equal(d.state,'partial');assert.deepEqual(bind(d,f),[]);
  const count=d.measurements.find(m=>m.metric==='pin_fanout' && m.association.pin==='launch/Z9')!;assert.equal(count.value,null);assert.equal(count.state,'unknown');
});
test('Phase 5B stale parent input or incompatible parent selection refuses diagnostic attachment',()=>{
  const f=diagnosticFixture();f.input.freshness='STALE';assert.equal(facts(f).length,0);
  const g=diagnosticFixture();g.input.selection.timingPathId='other';assert.equal(facts(g).length,0);
  for(const freshness of ['STALE','UNKNOWN'] as const) {const h=diagnosticFixture();h.parserInput.freshness=freshness;const d=parseOpenstaPathDiagnostics(h.parserInput);assert.ok(bind(d,h).length>0);}
});
test('Phase 5B nonfinite numbers in unknown canonical/original slots cannot alias JSON null',()=>{
  for(const key of ['value','original'] as const) for(const value of [NaN,Infinity,-Infinity]) {
    const f=diagnosticFixture(), m=f.diagnostics.measurements.find(m=>m.state==='unknown')!;
    if(key==='value') m.value=value;else m.original.value=value;
    assert.ok(bind(f.diagnostics,f).length>0);assert.equal(facts(f).length,0);assert.equal(derivePathHypotheses(f.input).diagnostics,undefined);
  }
});
