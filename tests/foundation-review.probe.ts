/** Independent 01–04 review: synthetic inputs, production functions, no fixes.
 * Run explicitly: npx tsx tests/foundation-review.probe.ts
 * Intentionally outside *.test.ts discovery. Exit 1 means a contract violation.
 * Assertions state the required behavior; they do not bless the observed bugs.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transpileModule, ScriptTarget } from 'typescript';
import { parseReportLocally } from '../src/lib/parser';
import { normalizeMetricValue } from '../src/lib/evidenceContract';
import { resolveMetricEvidence } from '../src/lib/metricResolution';
import { correlateReports } from '../src/lib/correlation';
import { buildTwin, buildGraph, createRun, compareRuns, parseMemory, writeMemory, readMemory } from '../src/lib/engineering';
import { InMemoryReportRepository, ReportIngestionService, publicRecord } from '../server/ingestion';
import type { ParsedReport } from '../src/types';

const at = '2026-09-23T00:00:00.000Z';
const context = { projectId: 'project-a', workspaceId: 'workspace-a', design: 'demo', runId: 'run-a', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' };
const runContext = { design: 'demo', stage: 'route', corner: 'ss', mode: 'func' };
const service = () => new ReportIngestionService(new InMemoryReportRepository(), () => at);
const source = 'Report: setup\nDesign: demo\nWNS = -0.1ns';
const header = 'Report: setup\nDesign: demo\nRun: run-a\nStage: route\nCorner: ss\nMode: func\nScenario: func-ss\n';
const parse = (text: string, name = 'synthetic.rpt') => parseReportLocally(text, name);
const run = (reports: ParsedReport[], id = 'local-run') => createRun(reports, runContext, id, 'synthetic review', at);
const serialized = (report: ParsedReport) => JSON.stringify({ schemaVersion: 1, runs: [run([report])], actions: [], outcomes: [] });
const results: { id: string; title: string; pass: boolean; evidence: unknown; error?: string }[] = [];
async function probe(id: string, title: string, check: (record: (value: unknown) => void) => void | Promise<void>) {
  let evidence: unknown = null;
  try { await check(value => { evidence = value; }); results.push({ id, title, pass: true, evidence }); }
  catch (error) { results.push({ id, title, pass: false, evidence, error: error instanceof Error ? error.message.slice(0, 500) : String(error) }); }
}

await probe('P01', 'Owner must scope engineering/event identity, not just repository lookup', async record => {
  const s = service();
  const a = await s.ingest('alice', 'a.rpt', source, context), b = await s.ingest('bob', 'a.rpt', source, context);
  record({ duplicate: b.duplicate, sameArtifact: a.record.checksum === b.record.checksum, sameEngineering: a.record.identityChecksum === b.record.identityChecksum, sameEvent: a.record.id === b.record.id });
  assert.notEqual(a.record.identityChecksum, b.record.identityChecksum);
});
await probe('P02', 'Owner/project/workspace must partition resolver and dashboard', async record => {
  const s = service();
  const base = (await s.ingest('alice', 'a.rpt', source, context)).record.report;
  const cases = await Promise.all([
    s.ingest('bob', 'b.rpt', source + '\n# other owner', context),
    s.ingest('alice', 'b.rpt', source + '\n# other project', { ...context, projectId: 'project-b' }),
    s.ingest('alice', 'b.rpt', source + '\n# other workspace', { ...context, workspaceId: 'workspace-b' }),
  ]);
  const actual = cases.map(({ record: item }) => ({ groups: resolveMetricEvidence([base, item.report]).length, wns: correlateReports([base, item.report]).metrics.wns }));
  record(actual);
  assert.ok(actual.every(item => item.groups === 2 && item.wns === 'N/A'));
});
await probe('P03', 'Same bytes in different runs retain distinct downstream report IDs', async record => {
  const s = service(); const a = await s.ingest('alice', 'a.rpt', source, context), b = await s.ingest('alice', 'a.rpt', source, { ...context, runId: 'run-b' });
  const refs = resolveMetricEvidence([a.record.report,b.record.report]).flatMap(r=>r.evidence.map(e=>e.id));
  record({ parserA: a.record.report.id, parserB: b.record.report.id, serverIdsDiffer: a.record.id !== b.record.id, refs });
  assert.equal(new Set(refs).size,2,'Separate engineering contexts need independently addressable evidence');
});
await probe('P04', 'Misleading filename must not change facts or engineering identity', async record => {
  const s = service(), text = 'Clock skew = 0.1ns';
  const a = await s.ingest('alice', 'cts.rpt', text, context), b = await s.ingest('alice', 'power.rpt', text, context);
  record([a,b].map(item => ({ domain: item.record.report.type, observations: item.record.report.observations?.length, identity: item.record.identityChecksum })));
  assert.deepEqual(a.record.report.observations?.map(o => [o.metric,o.value,o.unit]), b.record.report.observations?.map(o => [o.metric,o.value,o.unit]));
});
await probe('P05', 'Rename dedup must preserve both upload filenames without first-writer provenance', async record => {
  const a = service(), b = service();
  await a.ingest('alice', 'a.rpt', source, context); const ab = await a.ingest('alice', 'b.rpt', source, context);
  await b.ingest('alice', 'b.rpt', source, context); const ba = await b.ingest('alice', 'a.rpt', source, context);
  record({ abFilename: ab.record.report.fileName, baFilename: ba.record.report.fileName, abSource: ab.record.report.observations?.[0].source.fileName, baSource: ba.record.report.observations?.[0].source.fileName });
  assert.deepEqual(ab.record.report, ba.record.report);
});
await probe('P06', 'Concurrent identical upload has one acceptance and one duplicate', async record => {
  const s = service(); const pair = await Promise.all([s.ingest('alice', 'a.rpt', source, context), s.ingest('alice', 'a.rpt', source, context)]);
  record({ duplicates: pair.map(item => item.duplicate), stored: (await s.list('alice')).length });
  assert.deepEqual(pair.map(item => item.duplicate).sort(), [false,true]);
});
await probe('P07', 'Unknown run/scenario cannot corroborate separate reports', record => {
  const reports = [parse(source), parse(source + '\n# independent unknown run')];
  const resolutions = resolveMetricEvidence(reports); record(resolutions.map(r => ({ state:r.state, operation:r.operation, value:r.value, witnesses:r.evidence.length })));
  assert.equal(resolutions.length, 2);
});
await probe('P08', 'Memory run assembly rejects incompatible ingestion runs/scenarios', async record => {
  const s = service(); const a = (await s.ingest('alice', 'a.rpt', source, context)).record.report;
  const b = (await s.ingest('alice', 'b.rpt', source.replace('-0.1','-0.2'), { ...context, runId:'run-b', scenario:'scan-ss' })).record.report;
  let rejected = false; let twin: unknown;
  try { twin = buildTwin(parseMemory(JSON.stringify({schemaVersion:1,runs:[run([a,b])],actions:[],outcomes:[]})).runs[0]); } catch { rejected = true; }
  record({ rejected, twin }); assert.equal(rejected,true);
});
await probe('P09', 'Comparisons refuse incompatible scenarios and owners', async record => {
  const s = service(); const a = (await s.ingest('alice','a.rpt',source,context)).record.report;
  const b = (await s.ingest('bob','b.rpt',source.replace('-0.1','0.1'),{...context,scenario:'scan-ss'})).record.report;
  let deltas: ReturnType<typeof compareRuns> = []; let rejected = false;
  try { deltas = compareRuns(run([a],'before'),run([b],'after')); } catch { rejected = true; }
  record({ rejected, deltas }); assert.ok(rejected || deltas.every(d=>d.delta === null));
});
await probe('P10', 'Cross-run scalar refusal also prevents false same-context co-occurrence', async record => {
  const s=service(); const a=(await s.ingest('alice','a.rpt',source,context)).record.report;
  const b=(await s.ingest('alice','ir.rpt','Report: ir\nWorst IR Drop = 20mV',{...context,runId:'run-b'})).record.report;
  const snapshot=correlateReports([a,b]); record({wns:snapshot.metrics.wns,ir:snapshot.metrics.ir_drop,correlations:snapshot.correlations});
  assert.equal(snapshot.correlations.length,0);
});
await probe('P11', 'All permutation witnesses have stable conflict lineage', record => {
  const reports=[parse(header+'WNS = -0.1ns','a.rpt'),parse(header+'WNS = -0.2ns','b.rpt'),parse(header+'WNS = -0.1ns\n# corroboration','c.rpt')];
  const permutations=[reports,[reports[2],reports[0],reports[1]],[reports[1],reports[2],reports[0]]];
  const views=permutations.map(p=>correlateReports(p).metrics.metric_resolutions);
  record(views); assert.deepEqual(views[0],views[1]); assert.deepEqual(views[0],views[2]);
});
await probe('P12', 'Timing slack consumes complete token including separated explicit units', record => {
  const values=['-1e-','-1ms','-100 ps'];
  const actual=values.map(value=>parse('Report: setup\nUnits: ns\nStartpoint: U1/Q\nEndpoint: U2/D\nPath Type: max\nslack '+value).metrics.timing_paths?.[0]?.slack);
  record({values,actual}); assert.deepEqual(actual,['N/A','N/A','-0.100ns']);
});
await probe('P13', 'Non-slack fields convert per-line units and total delay exactly once', record => {
  const r=parse('Report: setup\nUnits: ps\nStartpoint: U1/Q\nEndpoint: U2/D\nPath Type: max\n----------------\nU1/Q (BUF) 10 100\ndata arrival time 100\ntotal delay 100\nUnits: ns\ndata required time 0.2\nslack 0.1');
  const p=r.metrics.timing_paths![0]; record({arrival:p.arrivalTime,required:p.requiredTime,total:p.totalDelay,rows:p.pathElements,slack:p.slack});
  assert.equal(p.arrivalTime,0.1); assert.equal(p.totalDelay,0.1); assert.equal(p.pathElements?.[0].path,0.1);
});
await probe('P14', 'Underflow must not manufacture zero slack', record => {
  const q=normalizeMetricValue('wns','-1e-400ns'); const p=parse(header+'WNS = -1e-400ns'); record({q,wns:p.metrics.wns}); assert.equal(q,null);
});
await probe('P15', 'Paths and endpoints are distinct count populations', record => {
  const paths=parse(header+'Violating paths = 2','paths.rpt'), endpoints=parse(header+'Violating endpoints = 2','endpoints.rpt');
  record({paths:paths.observations?.[0].measurement,endpoints:endpoints.observations?.[0].measurement,resolved:resolveMetricEvidence([paths,endpoints])});
  assert.equal(paths.observations?.[0].measurement?.countBasis,'paths');
  assert.equal(resolveMetricEvidence([paths,endpoints]).length,2);
});
await probe('P16', 'Conflicting counts cannot leak last value through legacy alias', record => {
  const r=parse(header+'Violating paths = 2\nViolating paths = 8'); record({scoped:r.metrics.setup_violations,alias:r.metrics.violating_paths});
  assert.equal(r.metrics.violating_paths,'N/A');
});
await probe('P17', 'Malformed duplicate field downgrades valid measurement instead of disappearing', record => {
  const r=parse(header+'WNS = -0.1ns\nWNS = -1e-'); const m=resolveMetricEvidence([r])[0]; record({status:r.status,issues:r.metricIssues,state:m?.state});
  assert.ok(r.metricIssues!.length>0 && m.state!=='known');
});
await probe('P18', 'Declared timing units retain declared quality', record => {
  const r=parse(header+'Units: ps\nWNS = -100'); record(r.observations?.[0]); assert.equal(r.observations?.[0].measurement?.unitBasis,'declared');
});
await probe('P19', 'Explicit setup heading cannot hide opposite hold summary', record => {
  const r=parse(header+'Units: ns\nWNS = -0.1ns\nWHS = -0.2ns'); record({type:r.type,status:r.status,metrics:r.observations,warnings:r.warnings});
  assert.ok(r.status==='rejected'||r.type==='timing'||r.metricIssues?.some(i=>/hold|whs/i.test(i.reason)));
});
await probe('P20', 'Strict Memory rejects contradictory canonical timing scope', record => {
  const r=parse(header+'WNS = -0.1ns'); r.observations![0].measurement!.timingScope='hold';
  let accepted=false; try { parseMemory(serialized(r)); accepted=true; } catch {}
  record({accepted}); assert.equal(accepted,false);
});
await probe('P21', 'Strict Memory rejects invalid source location and original/canonical contradiction', record => {
  const r=parse(header+'WNS = -0.1ns'); const o=r.observations![0]; o.source.line=0;o.source.text='';o.original={value:99,unit:'mW'};
  let accepted=false; try { parseMemory(serialized(r)); accepted=true; } catch {}
  record({accepted});assert.equal(accepted,false);
});
await probe('P22', 'Strict Memory rejects path provenance outside range and contradictory slack', record => {
  const r=parse(header+'Startpoint: U1/Q\nEndpoint: U2/D\nPath Type: max\nslack -0.1ns');
  const p=r.metrics.timing_paths![0];p.provenance!.slackSourceLine=-10;p.provenance!.canonicalSlack!.value=99;
  let accepted=false;try { parseMemory(serialized(r));accepted=true; } catch {}
  record({accepted});assert.equal(accepted,false);
});
await probe('P23', 'Strict Memory rejects inconsistent ingestion identity and extra raw-data properties', async record => {
  const r=(await service().ingest('alice','a.rpt',source,context)).record.report;
  r.ingestionIdentity!.eventId='';r.ingestionIdentity!.context.design='other-design';
  Object.assign(r.ingestionIdentity!,{rawContent:'SYNTHETIC_RAW_SENTINEL'});
  let accepted=false,retained=false;try { const m=parseMemory(serialized(r),true);accepted=true;retained=JSON.stringify(m).includes('SYNTHETIC_RAW_SENTINEL'); }catch{}
  record({accepted,retained});assert.equal(accepted,false);
});
await probe('P24', 'Accepted parser output fits Memory provenance bounds', record => {
  const r=parse(header+'WNS'+' '.repeat(11000)+'= -0.1ns'); let error='';try {parseMemory(serialized(r));}catch(e){error=String(e);}
  record({parserStatus:r.status,sourceLength:r.observations?.[0].source.text.length,error});assert.equal(error,'');
});
await probe('P25', 'Twin retains artifact/engineering identity and scenario provenance', async record => {
  const r=(await service().ingest('alice','a.rpt',source,context)).record.report;const twin=buildTwin(run([r]));
  record(twin); assert.ok(JSON.stringify(twin).includes(r.ingestionIdentity!.engineeringIdentity));
});
await probe('P26', 'Graph retains parsed scenario and source provenance without ingestion envelope', record => {
  const r=parse(header+'WNS = -0.1ns');const graph=buildGraph(run([r]));record(graph);
  assert.ok(JSON.stringify(graph).includes('func-ss')); assert.ok(JSON.stringify(graph).includes(r.parserVersion!));
});
await probe('P27', 'Observed resolver must not promote unsupported/AI evidence', record => {
  const r=parse(header+'WNS = -0.1ns'); Object.assign(r.observations![0],{state:'unsupported',kind:'AI_INTERPRETATION'});
  const results=resolveMetricEvidence([r]);record(results);assert.ok(results.every(r=>r.state!=='known'));
});
await probe('P28', 'Unknown scenario cannot become known cross-report corroboration', record => {
  const base=header.replace('Scenario: func-ss\n','');
  const r=resolveMetricEvidence([parse(base+'WNS = -0.1ns'),parse(base+'WNS = -0.1ns\n# independent scenario')]);
  record(r);assert.ok(r.every(item=>item.state!=='known' && item.operation!=='corroborated'));
});
await probe('P29', 'Active dashboard status cannot PASS with unknown TNS', record => {
  // Execute the exact current production status block, not a copied formula.
  // This is isolated expression verification, not a browser rendering test.
  const app=readFileSync('src/App.tsx','utf8');
  const start=app.indexOf('let timingPass: ValidationStatus');
  const end=app.indexOf('let irPass: ValidationStatus',start);
  assert.ok(start>=0 && end>start,'Dashboard block moved: update this probe explicitly');
  const js=transpileModule(app.slice(start,end)+'\nresult = timingPass;',{compilerOptions:{target:ScriptTarget.ES2022}}).outputText;
  const scope={newMetrics:{wns:'0.100ns',tns:'N/A'},result:undefined};runInNewContext(js,scope,{timeout:1000});
  record({input:scope.newMetrics,timingStatus:scope.result});assert.notEqual(scope.result,'PASS');
});
await probe('P30', 'Graph cell identities must retain both observed pins, independent of order', record => {
  const make=(name:string,pin:string)=>parse(header+'Startpoint: '+pin+'\nEndpoint: V/D\nPath Type: max\n----------------\n'+pin+' (BUF) 0.1 0.1\ndata arrival time 0.1\nslack -0.1ns',name);
  const a=make('a.rpt','U/Q'),b=make('b.rpt','U/A');const saved=run([a,b]);
  const ab=buildGraph({...saved,reports:[a,b]}),ba=buildGraph({...saved,reports:[b,a]});
  const cells=(g:ReturnType<typeof buildGraph>)=>g.nodes.filter(n=>n.type==='cell');record({ab:cells(ab),ba:cells(ba)});
  assert.ok(cells(ab).length>0 && cells(ba).length>0,'Fixture must actually create cell nodes');
  assert.deepEqual(cells(ab),cells(ba));
});
await probe('P31', 'Counts must not round a fractional token into an observed integer', record => {
  const r=parse(header+'Violating paths = 1.00000000000001');record(r.observations);
  assert.equal(r.observations?.length,0);
});
await probe('P32', 'Registry semantics preserve maximum vs unspecified latency and negative-total bounds', record => {
  const a=parse(header+'Clock latency = 0.1ns'),b=parse(header+'Max clock latency = 0.1ns');
  const tns=parse(header+'TNS = 2ns');record({latency:resolveMetricEvidence([a,b]),tns:tns.observations});
  assert.equal(resolveMetricEvidence([a,b]).length,2);assert.equal(tns.observations?.length,0);
});
await probe('P33', 'Repeated report boundaries cannot silently combine independent sections', record => {
  const r=parse('Report: setup\nUnits: ns\nWNS = -0.1ns\nReport: setup\nUnits: ns\nTNS = -2ns');
  record({status:r.status,wns:r.metrics.wns,tns:r.metrics.tns,warnings:r.warnings});
  assert.ok(r.status==='rejected'||r.status==='partial');
});
await probe('P34', 'Case-insensitive unit declarations remain valid through Memory', record => {
  const r=parse(header+'Units: PS\nStartpoint: U/Q\nEndpoint: V/D\nPath Type: max\nslack -100');
  let error='';try {parseMemory(serialized(r));}catch(e){error=String(e);}
  record({slack:r.metrics.timing_paths?.[0].slack,provenance:r.metrics.timing_paths?.[0].provenance,error});assert.equal(error,'');
});
await probe('C01', 'Control: byte SHA-256, owner list isolation, context validation and raw omission', async record => {
  const s=service();const a=await s.ingest('alice','a.rpt',source,context);
  assert.equal(a.record.artifactChecksum,createHash('sha256').update(source).digest('hex'));
  assert.equal((await s.list('bob')).length,0);assert.equal(publicRecord(a.record).report.content,'');
  await assert.rejects(()=>s.ingest('alice','a.rpt',source,{ownerId:'bob'}));
  await assert.rejects(()=>s.ingest('alice','a.rpt',source,{...context,design:'other'}));
  record({isolated:true,rawOmitted:true});
});
await probe('C02', 'Control: adjacent ps/ns/us, scientific notation, hold and missing slack', record => {
  const values=['-100ps','-0.1ns','-0.0001us'].map(v=>parse(header+'WNS = '+v+'\nStartpoint: U1/Q\nEndpoint: U2/D\nslack '+v));
  for(const r of values){assert.equal(r.observations?.[0].value,-0.1);assert.equal(r.metrics.timing_paths?.[0].slack,'-0.100ns');}
  const small=parse(header+'Startpoint: U1/Q\nEndpoint: U2/D\nslack -1e-7ns');assert.equal(small.metrics.timing_paths?.[0].provenance?.canonicalSlack?.value,-1e-7);
  const hold=parse('Report: timing\nPath Type: min\nWNS = -0.1ns','setup.rpt');assert.equal(hold.type,'hold');assert.equal(hold.metrics.wns,'N/A');
  const missing=parse(header+'Startpoint: U1/Q\nEndpoint: U2/D');assert.equal(missing.metrics.timing_paths?.[0].slack,'N/A');record({equivalentUnits:true,scientific:true,hold:true,unknown:true});
});
await probe('C03', 'Control: actual Memory write/read preserves valid parsed envelope', async record => {
  const r=(await service().ingest('alice','a.rpt',source,context)).record.report;const m={schemaVersion:1 as const,runs:[run([r])],actions:[],outcomes:[]};
  const data=new Map<string,string>();const storage={getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value);},removeItem:(key:string)=>{data.delete(key);}};
  writeMemory(storage,m);assert.deepEqual(JSON.parse(JSON.stringify(readMemory(storage))),JSON.parse(JSON.stringify(m)));record({roundtrip:true});
});
await probe('C04', 'Control: compatible/complementary/conflicting values remain numerically order-independent', record => {
  const a=parse(header+'WNS = -0.1ns','a.rpt'),b=parse(header+'TNS = -2ns\nWNS = -0.1ns','b.rpt'),c=parse(header+'WNS = -0.2ns','c.rpt');
  const views=[[a,b,c],[c,a,b],[b,c,a]].map(reports=>resolveMetricEvidence(reports).map(r=>({metric:r.metric,state:r.state,value:r.value,unit:r.unit})));
  assert.deepEqual(views[0],views[1]);assert.deepEqual(views[0],views[2]);assert.equal(correlateReports([a,b]).metrics.tns,'-2.000ns');assert.equal(correlateReports([a,b,c]).metrics.wns,'N/A');record(views[0]);
});
await probe('C05', 'Control: declared cross-run/scenario scalar rollup is refused', async record => {
  const s=service();const a=(await s.ingest('alice','a.rpt',source,context)).record.report;
  for(const other of [{...context,runId:'run-b'},{...context,scenario:'scan-ss'},{...context,corner:'ff'},{...context,mode:'scan'}]){
    const b=(await s.ingest('alice','b.rpt',source,other)).record.report;assert.equal(correlateReports([a,b]).metrics.wns,'N/A');
  }record({scalarRefusal:true});
});
await probe('C06', 'Control: unsupported power has no numerical coverage; invalid dimensions reject', record => {
  const empty=parse('Report: power\nNo supported summary');assert.equal(empty.status,'unsupported');assert.ok(buildTwin(run([empty])).missingDomains.includes('power'));
  const corrupt=parse(header+'WNS = -0.1ns');corrupt.observations![0].quantity='count';assert.throws(()=>parseMemory(serialized(corrupt)));
  record({unsupportedHasNoCoverage:true,invalidDimensionRejected:true});
});

for(const result of results) console.log(JSON.stringify(result));
const failed=results.filter(result=>!result.pass).length;
console.log(JSON.stringify({summary:{checks:results.length,passed:results.length-failed,failed},fixtures:'synthetic',remediationGate:true}));
process.exitCode=failed?1:0;
