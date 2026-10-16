/** Independent post-remediation review. Synthetic fixtures only; no production mutations.
 * npx tsx tests/post-remediation-review.probe.ts
 * Failing assertions preserve required invariants; exit 1 is an intentional NO-GO.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transpileModule, ScriptTarget } from 'typescript';
import { parseReportLocally as parse } from '../src/lib/parser';
import { normalizeMetricValue } from '../src/lib/evidenceContract';
import { resolveMetricEvidence } from '../src/lib/metricResolution';
import { correlateReports } from '../src/lib/correlation';
import { createRun, parseMemory, buildTwin, buildGraph, compareRuns } from '../src/lib/engineering';
import { InMemoryReportRepository, ReportIngestionService } from '../server/ingestion';
import type { ParsedReport } from '../src/types';

const at = '2026-09-24T00:00:00.000Z';
const ctx = { projectId:'project-r7', workspaceId:'ws-r7', design:'core-r7', runId:'route-r7', stage:'route', corner:'slow', mode:'functional', scenario:'functional-slow' };
const rc = { design:ctx.design, stage:ctx.stage, corner:ctx.corner, mode:ctx.mode };
const header = `Report: setup\nDesign: ${ctx.design}\nRun: ${ctx.runId}\nStage: ${ctx.stage}\nCorner: ${ctx.corner}\nMode: ${ctx.mode}\nScenario: ${ctx.scenario}\n`;
const body = 'Report: setup\nWNS = -0.375ns';
const svc = () => new ReportIngestionService(new InMemoryReportRepository(), () => at);
const run = (reports:ParsedReport[], id='saved-r7') => createRun(reports, rc, id, id, at);
const memory = (r:ParsedReport) => parseMemory(JSON.stringify({schemaVersion:1,runs:[run([r])],actions:[],outcomes:[]}), true);
const path = (suffix:string) => parse(header+'Units: ns\nStartpoint: reg17/Q\nEndpoint: reg29/D\nPath Type: max\n'+suffix, 'synthetic-path.rpt');
const results: {id:string;title:string;pass:boolean;actual:unknown;error?:string}[] = [];
async function check(id:string,title:string,fn:(record:(value:unknown)=>void)=>unknown) {
  let actual:unknown=null;
  try { await fn(v=>{actual=v;}); results.push({id,title,pass:true,actual}); }
  catch(e) { results.push({id,title,pass:false,actual,error:String(e).slice(0,350)}); }
}
await check('N01','Concurrent renamed submissions retain every filename',async record=>{
  const s=svc(); const names=['zeta.rpt','alpha.rpt','gamma.rpt'];
  const accepted=await Promise.all(names.map(n=>s.ingest('owner-r7',n,body,ctx)));
  const stored=(await s.list('owner-r7'))[0]; record({duplicates:accepted.map(x=>x.duplicate),names:stored.uploadProvenance.map(x=>x.fileName)});
  assert.deepEqual(stored.uploadProvenance.map(x=>x.fileName).sort(),names.sort());
});
for(const axis of ['owner','projectId','workspaceId'] as const) await check('N02-'+axis,'Complementary metrics refuse cross-'+axis+' correlation',async record=>{
  const s=svc();const a=(await s.ingest('owner-r7','tim.rpt',body,ctx)).record.report;
  const b=(await s.ingest(axis==='owner'?'owner-other':'owner-r7','rail.rpt','Report: ir\nWorst IR Drop = 37mV',axis==='owner'?ctx:{...ctx,[axis]:'other-r7'})).record.report;
  const snap=correlateReports([a,b]);record({wns:snap.metrics.wns,ir:snap.metrics.ir_drop,correlations:snap.correlations.length});
  assert.equal(snap.correlations.length,0);assert.equal(snap.metrics.wns,'N/A');
});
await check('N03','Two service objects sharing one local repository accept once',async record=>{
  const repo=new InMemoryReportRepository();const a=new ReportIngestionService(repo,()=>at),b=new ReportIngestionService(repo,()=>at);
  const pair=await Promise.all([a.ingest('o','one.rpt',body,ctx),b.ingest('o','two.rpt',body,ctx)]);record(pair.map(x=>x.duplicate));assert.equal(pair.filter(x=>!x.duplicate).length,1);
});
await check('N04','Unit location follows field occurrence, not first equal token',record=>{
  const r=path('Units: ps\ndata arrival time 250\nUnits: ns\ndata required time 250\nslack 249.75');
  const p=r.metrics.timing_paths![0];record({arrival:p.arrivalTime,required:p.requiredTime});assert.equal(p.requiredTime,250);
});
await check('N05','Path slack rejects locale punctuation and adjacent invalid tokens',record=>{
  const tokens=['-1,25','-1 nsJUNK','-1 ns 99','--2 slack','-2;garbage'];
  const actual=tokens.map(t=>({token:t,slack:path('slack '+t).metrics.timing_paths?.[0]?.slack}));record(actual);assert.ok(actual.every(x=>x.slack==='N/A'));
});
await check('N06','Equivalent decimal units do not create a false conflict',record=>{
  const pairs=[['9.1ps','.0091ns'],['0.3us','300ns'],['123.456ps','.123456ns'],['.7ps','.0007ns']];
  const actual=pairs.map(([a,b])=>({a,b,values:[normalizeMetricValue('wns',a)?.value,normalizeMetricValue('wns',b)?.value],state:resolveMetricEvidence([parse(header+'WNS = '+a,'a.rpt'),parse(header+'WNS = '+b,'b.rpt')])[0]?.state}));record(actual);assert.ok(actual.every(x=>x.state!=='conflicting'));
});
await check('N07','High precision valid path survives JSON/Memory',record=>{
  const r=path('slack -0.123456789012345ns');let error='';try{memory(r);}catch(e){error=String(e);}record({slack:r.metrics.timing_paths![0].slack,canonical:r.metrics.timing_paths![0].provenance?.canonicalSlack,error});assert.equal(error,'');
});
await check('N08','Sub-ULP fractional counts are not integer facts',record=>{
  const r=parse(header+'Violating paths = 2.00000000000000001','counts.rpt');record(r.observations);assert.equal(r.observations?.length,0);
});
await check('N09','Declared ns remains declared with correct quality',record=>{
  const r=parse(header+'Units: ns\nWNS = -.375','units.rpt');record(r.observations?.[0].measurement);assert.equal(r.observations?.[0].measurement?.unitBasis,'declared');
});
await check('N10','Comment-prefixed adjacent report headings isolate domains',record=>{
  const r=parse('Report: setup\nWNS = -0.375ns\n# Report: power\nTotal power = 19mW\nWNS = -8ns','sections.rpt');record({status:r.status,observations:r.observations?.map(o=>[o.metric,o.value])});assert.ok(r.status==='rejected'||!r.observations?.some(o=>o.metric==='wns'&&o.value===-8));
});
await check('N11','Same complete report with unsupported text has filename-independent identity',async record=>{
  const s=svc();const a=await s.ingest('o','power.rpt','Opaque unavailable result',ctx),b=await s.ingest('o','ir.rpt','Opaque unavailable result',ctx);
  record({domains:[a.record.report.type,b.record.report.type],ids:[a.record.identityChecksum,b.record.identityChecksum]});assert.equal(a.record.identityChecksum,b.record.identityChecksum);
});
await check('N12','Unknown context cannot support a run improvement claim',record=>{
  const a=run([parse('Report: setup\nWNS = -0.375ns','a.rpt')],'save-a'),b=run([parse('Report: setup\nWNS = -0.125ns','b.rpt')],'save-b');
  const delta=compareRuns(a,b);record(delta);assert.ok(delta.every(d=>d.delta===null));
});
await check('N13','Changing count population refuses numerical comparison',record=>{
  const a=run([parse(header+'Violating paths = 9','paths.rpt')],'save-a'),b=run([parse(header.replace('route-r7','route-r8')+'Violating endpoints = 2','ends.rpt')],'save-b');
  const delta=compareRuns(a,b);record(delta);assert.ok(delta.every(d=>d.delta===null));
});
await check('N14','Endpoint count is never displayed as path count',record=>{
  const r=parse(header+'Violating endpoints = 17','ends.rpt');const snap=correlateReports([r]);record({basis:r.observations?.[0].measurement?.countBasis,parser:r.metrics.violating_paths,dashboard:snap.metrics.violating_paths});assert.equal(snap.metrics.violating_paths,'N/A');
});
await check('N15','Envelope design/stage/corner/mode are checked before comparisons',async record=>{
  const s=svc();const a=(await s.ingest('o','a.rpt',body,ctx)).record.report;const cases=[];
  for(const axis of ['design','stage','corner','mode']){const b=(await s.ingest('o','b.rpt',body.replace('-0.375','-0.125'),{...ctx,[axis]:'different'})).record.report;
    let refused=false;let deltas:unknown;try{const ds=compareRuns(run([a],'a'),run([b],'b'));deltas=ds;refused=ds.every(d=>d.delta===null);}catch{refused=true;}cases.push({axis,refused,deltas});}
  record(cases);assert.ok(cases.every(c=>c.refused));
});
await check('N16','Memory rejects mismatched report ID and valid-looking envelope',async record=>{
  const r=(await svc().ingest('o','a.rpt',body,ctx)).record.report;r.id='report-unrelated-r99';let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted});assert.equal(accepted,false);
});
await check('N17','Memory cannot retain raw content through unknown report properties',record=>{
  const r=parse(header+'WNS = -.375ns','raw.rpt');Object.assign(r,{rawContent:'SYNTHETIC_RAW_REPORT_SECRET'});let leaked=false;try{leaked=JSON.stringify(memory(r)).includes('SYNTHETIC_RAW_REPORT_SECRET');}catch{}record({leaked});assert.equal(leaked,false);
});
await check('N18','Memory rejects unknown provenance source and wrong statistic',record=>{
  const r=parse(header+'WNS = -.375ns','provenance.rpt');const o=r.observations![0];o.source.fileName='';o.source.domain='power';o.measurement!.statistic='total';let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted});assert.equal(accepted,false);
});
await check('N19','Memory rejects nonnumeric structural path fields',record=>{
  const r=path('-------\nreg17/Q (BUF) .125 .25\ndata arrival time .25\nslack -.375ns');Object.assign(r.metrics.timing_paths![0].pathElements![0],{path:'not-a-delay',incr:null});let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted});assert.equal(accepted,false);
});
await check('N20','Graph preserves conflicting witnesses for same pin/type',record=>{
  const a=path('-------\nreg17/Q (BUF_X1) .125 .25\ndata arrival time .25\nslack -.375ns'),b=path('-------\nreg17/Q (INV_X4) .125 .25\ndata arrival time .25\nslack -.375ns');
  const r=run([a,b]);const cells=(reports:ParsedReport[])=>buildGraph({...r,reports}).nodes.filter(n=>n.type==='cell');record({ab:cells([a,b]),ba:cells([b,a])});assert.deepEqual(cells([a,b]),cells([b,a]));
});
await check('N21','Local parser Twin retains source run/scenario and measurement',record=>{
  const r=parse(header+'Violating endpoints = 17','local.rpt');const twin=buildTwin(run([r]));record(twin);assert.ok(JSON.stringify(twin).includes(ctx.runId));assert.ok(JSON.stringify(twin).includes('endpoints'));
});
await check('N22','Rejected report cannot become known through direct resolver',record=>{
  const r=parse(header+'WNS = -.375ns','rejected.rpt');r.status='rejected';const resolved=resolveMetricEvidence([r]);record(resolved);assert.ok(resolved.every(x=>x.state!=='known'));
});
await check('N23','Partial malformed timing evidence cannot yield dashboard PASS',record=>{
  const r=parse(header+'WNS = 0.125ns\nWNS = NaN\nTNS = 0ns','partial.rpt');const metrics=correlateReports([r]).metrics;
  const app=readFileSync('src/App.tsx','utf8');const start=app.indexOf('let timingPass: ValidationStatus'),end=app.indexOf('let irPass: ValidationStatus',start);assert.ok(start>=0&&end>start);
  const js=transpileModule(app.slice(start,end)+'\nresult=timingPass;',{compilerOptions:{target:ScriptTarget.ES2022}}).outputText;const scope={newMetrics:metrics,result:undefined};runInNewContext(js,scope,{timeout:1000});record({issues:r.metricIssues,state:metrics.metric_resolutions,result:scope.result});assert.notEqual(scope.result,'PASS');
});
await check('N24','Long invalid field diagnostics still round-trip within parser line bound',record=>{
  const r=parse(header+'WNS'+' '.repeat(11000)+'= 1e999ns\nTNS = -3ns','long.rpt');let error='';try{memory(r);}catch(e){error=String(e);}record({status:r.status,issueLength:r.metricIssues?.[0]?.text.length,error});assert.equal(error,'');
});
await check('N25','Unknown complementary reports cannot claim same-context correlation',record=>{
  const s=correlateReports([parse('Report: setup\nWNS = -.375ns','a.rpt'),parse('Report: ir\nWorst IR Drop = 37mV','b.rpt')]);record({correlations:s.correlations,states:s.metrics.metric_resolutions});assert.equal(s.correlations.length,0);
});
await check('N26','Unknown report duplicate does not become corroborated evidence',record=>{
  const a=parse(body,'a.rpt'),b=parse(body,'b.rpt');const res=resolveMetricEvidence([a,b]);record(res);assert.ok(res.every(x=>x.operation!=='corroborated'));
});
await check('N27','Renaming path uploads yields deterministic full report',async record=>{
  const text='Report: setup\nStartpoint: reg17/Q\nEndpoint: reg29/D\nslack -.375ns';const a=svc(),b=svc();await a.ingest('o','z.rpt',text,ctx);await b.ingest('o','a.rpt',text,ctx);const ab=await a.ingest('o','a.rpt',text,ctx),ba=await b.ingest('o','z.rpt',text,ctx);record({ab:ab.record.report.metrics.timing_paths?.[0].reportSource,ba:ba.record.report.metrics.timing_paths?.[0].reportSource});assert.deepEqual(ab.record.report,ba.record.report);
});
await check('N28','Contextual path IDs distinguish same bytes in different source runs',async record=>{
  const s=svc();const text='Report: setup\nStartpoint: reg17/Q\nEndpoint: reg29/D\nslack -.375ns';const a=await s.ingest('o','a.rpt',text,ctx),b=await s.ingest('o','a.rpt',text,{...ctx,runId:'route-r8'});record({reportIds:[a.record.report.id,b.record.report.id],pathIds:[a.record.report.metrics.timing_paths?.[0].id,b.record.report.metrics.timing_paths?.[0].id]});assert.notEqual(a.record.report.metrics.timing_paths?.[0].id,b.record.report.metrics.timing_paths?.[0].id);
});
await check('N29','Unrelated summary addition cannot change knownness of incomplete evidence',record=>{
  const a=parse(body,'a.rpt');const before=resolveMetricEvidence([a])[0];const after=resolveMetricEvidence([a,parse(body+'\n# independent','b.rpt')]).find(x=>x.evidence.some(e=>e.reportId===a.id));record({before:before.state,after:after?.state});assert.equal(before.state,after?.state);
});
await check('N30','Memory detects edited owner/context inconsistent with unchanged engineering hash',async record=>{
  const r=(await svc().ingest('o','authored.rpt',body,ctx)).record.report;r.ingestionIdentity!.ownerId='substituted-owner';let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted,identity:r.ingestionIdentity?.engineeringIdentity});assert.equal(accepted,false);
});
await check('N31','Graph projection preserves partial extraction status',record=>{
  const r=parse(header+'WNS = .125ns\nWNS = NaN','partial-graph.rpt');const g=buildGraph(run([r]));const metric=g.nodes.find(n=>n.type==='metric');record(metric);assert.ok(JSON.stringify(g).includes('partial')&&JSON.stringify(metric?.properties).includes('partial'));
});
await check('N32','Unsupported declared timing unit cannot silently become ns',record=>{
  const r=parse(header+'Units: ms\nWNS = -.375','unsupported-unit.rpt');record(r.observations);assert.equal(r.observations?.length,0);
});
await check('N33','Memory cannot accept arbitrary confidence/status claims',record=>{
  const r=parse(header+'WNS = -.375ns','confidence.rpt');Object.assign(r.metrics,{confidence:'CERTIFIED',confidence_score:9000});let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted});assert.equal(accepted,false);
});
await check('N34','Standalone graph retains source run and original-unit/quantity provenance',record=>{
  const r=parse(header+'WNS = -375ps','graph.rpt');const g=buildGraph(run([r]));record(g.nodes.filter(n=>n.type==='metric'||n.type==='report'));assert.ok(JSON.stringify(g).includes(ctx.runId));assert.ok(JSON.stringify(g).includes('ps'));
});
await check('C01','Valid numeric syntax matrix and strict invalid summary tokens',record=>{
  const valid=['+1.25e-3','-1.25E+3','.250','-.250','+.250','1.','-0','-0.000','  .25  ','1e200','1e-200'];const invalid=['1e+','--1','+-1','1nsJUNK','NaN','Infinity','1,25','1 2','1e999','1e-999'];
  for(const t of valid) assert.ok(normalizeMetricValue('wns',t.trim()+'ns'),t);
  for(const t of invalid) assert.equal(parse(header+'WNS = '+t,'matrix.rpt').observations?.length,0,t);
  record({valid:valid.length,invalid:invalid.length});
});
await check('C02','Identity metamorphism across every context axis and byte content',async record=>{
  const s=svc();const a=await s.ingest('o','a.rpt',body,ctx);for(const field of Object.keys(ctx)){const b=await s.ingest('o','a.rpt',body,{...ctx,[field]:'other'});assert.notEqual(a.record.identityChecksum,b.record.identityChecksum);assert.equal(a.record.checksum,b.record.checksum);}const b=await s.ingest('o','a.rpt',body+'\n# distinct artifact',ctx);assert.notEqual(a.record.checksum,b.record.checksum);record({contextAxes:Object.keys(ctx).length,bytes:true});
});
await check('C03','Summary permutation and case/whitespace metamorphism preserve values',record=>{
  const rows=['WNS = -.375ns','TNS = -3ns','Violating paths = 9','Max transition violations = 4','Max capacitance violations = 5'];const facts=(r:ParsedReport)=>r.observations?.map(o=>[o.metric,o.value,o.unit]).sort();assert.deepEqual(facts(parse(header+rows.join('\n'),'a.rpt')),facts(parse(header+rows.reverse().map(r=>'  '+r.toUpperCase()+' ').join('\n'),'b.rpt')));record({summaryFields:rows.length});
});
await check('C04','Multiple domains reject and non-timing header prevents timing contamination',record=>{
  const sections=['Report: setup\nWNS = -.375ns','Report: power\nTotal Power = 17mW','Report: congestion\nMax Overflow = 4%','Report: CTS\nClock skew = .02ns','Report: DRC\nDRC errors = 3','Report: IR\nWorst IR Drop = 37mV'];assert.equal(parse(sections.join('\n'),'mixed.rpt').status,'rejected');assert.equal(parse(sections.reverse().join('\n'),'mixed.rpt').status,'rejected');assert.equal(parse('Report: power\nWNS = -999ns\nTotal power = 17mW','setup.rpt').metrics.wns,'N/A');record({domains:6});
});
await check('C05','Synthetic valid source units round-trip and dimensional tamper rejects',record=>{
  for(const [unit,value] of [['ps','-375'],['ns','-.375'],['us','-.000375']]){const r=parse(header+`Units: ${unit}\nWNS = ${value}${unit}`,'unit.rpt');assert.deepEqual(memory(r).runs[0].reports[0].observations,r.observations);r.observations![0].unit='mW';assert.throws(()=>memory(r));}record({units:3});
});
await check('C06','Ingestion rejects client owner/identity injection and bounded context violations',async record=>{
  const s=svc();for(const c of [{ownerId:'forged'},{eventId:'forged'},{runId:'x'.repeat(201)},{scenario:'bad\u0000value'}])await assert.rejects(()=>s.ingest('o','safe.rpt',body,c));await assert.rejects(()=>s.ingest('o','../unsafe.rpt',body));await assert.rejects(()=>s.ingest('o','safe.rpt',{metrics:{wns:0}}));assert.equal((await s.list('someone-else')).length,0);record({invalidInputs:6});
});
await check('C07','Displayed duplicate paths and different groups do not create global totals',record=>{
  const block='Startpoint: reg17/Q\nEndpoint: reg29/D\nPath Type: max\nPath Group: clkA\nslack -.375ns\n';const r=parse(header+block+block.replace('clkA','clkB'),'paths.rpt');assert.equal(r.metrics.timing_paths?.length,2);assert.equal(r.metrics.wns,'N/A');assert.equal(r.metrics.tns,'N/A');assert.equal(r.metrics.violating_paths,'N/A');record({paths:2,globalTotals:'unknown'});
});
await check('C08','Hold and setup remain separate while missing timing remains unknown',record=>{
  const h=parse(header.replace('Report: setup','Report: hold')+'WHS = -.25ns\nTHS = -5ns\nViolating paths = 4','setup.rpt');assert.equal(h.type,'hold');assert.equal(h.metrics.wns,'N/A');assert.equal(h.metrics.whs,'-0.250ns');const s=parse(header+'WNS = -.375ns','hold.rpt');assert.equal(s.type,'setup');assert.equal(s.metrics.tns,'N/A');record({hold:h.metrics.whs,setup:s.metrics.wns,tns:s.metrics.tns});
});
await check('C09','Conflicts and overflow populations survive Memory and Twin without a selected scalar',record=>{
  const r=parse(header+'WNS = -375ps\nWNS = -.5ns','conflict.rpt');const restored=memory(r).runs[0];assert.equal(buildTwin(restored).metrics[0].state,'conflicting');assert.equal(correlateReports(restored.reports).metrics.wns,'N/A');const c=parse(header.replace('Report: setup','Report: congestion')+'Total overflow (average) = 2%\nMax overflow = 6%','cong.rpt');assert.equal(c.observations?.length,2);assert.notEqual(c.observations![0].quantity,c.observations![1].quantity);record({conflict:true,overflowStatistics:2});
});
await check('C10','Sequential retries retain filename-set provenance and do not retain raw report content',async record=>{
  const s=svc();await s.ingest('o','a.rpt',body,ctx);await s.ingest('o','z.rpt',body,ctx);const retry=await s.ingest('o','z.rpt',body,ctx);assert.equal(retry.duplicate,true);assert.equal(retry.record.report.content,'');assert.deepEqual(retry.record.uploadProvenance.map(x=>x.fileName),['a.rpt','z.rpt']);record({duplicate:retry.duplicate,filenames:2,content:retry.record.report.content});
});
for(const result of results) console.log(JSON.stringify(result));
const failed=results.filter(r=>!r.pass).length;
console.log(JSON.stringify({summary:{checks:results.length,passed:results.length-failed,failed},fixtures:'synthetic',productionSourceModified:false}));
process.exitCode=failed?1:0;
