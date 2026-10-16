/** Independent post-remediation falsification. Synthetic inputs, not vendor qualification.
 * Run: npx tsx tests/final-post-remediation-verification.probe.ts
 * This probe intentionally exits nonzero while any preserved invariant fails.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transpileModule, ScriptTarget, ModuleKind } from 'typescript';
import { parseReportLocally as parse, normalizeTimeToNs, normalizeDrcCount } from '../src/lib/parser';
import { normalizeMetricValue } from '../src/lib/evidenceContract';
import { canonicalIngestionContextIdentity } from '../src/lib/ingestionIdentity';
import { resolveMetricEvidence } from '../src/lib/metricResolution';
import { correlateReports } from '../src/lib/correlation';
import { createRun, parseMemory, exportMemory, buildTwin, buildGraph, compareRuns, validateOutcome, retrieveExperience, type WorkflowAction } from '../src/lib/engineering';
import { ReportIngestionService, InMemoryReportRepository } from '../server/ingestion';
import type { ParsedReport } from '../src/types';

const at='2026-09-25T00:00:00.000Z';
const ctx={projectId:'p',workspaceId:'w',design:'core',runId:'r1',stage:'route',corner:'ss',mode:'func',scenario:'s'};
const rc={design:'core',stage:'route',corner:'ss',mode:'func'};
const header='Report: setup\nDesign: core\nRun: r1\nStage: route\nCorner: ss\nMode: func\nScenario: s\n';
const service=()=>new ReportIngestionService(new InMemoryReportRepository(),()=>at);
const ingest=async(body:string,context:Record<string,string|undefined>=ctx,name='fixture.rpt',owner='o')=>(await service().ingest(owner,name,body,context)).record.report;
const run=(reports:ParsedReport[],id='saved')=>createRun(reports,rc,id,id,at);
const envelope=(r:ParsedReport)=>({schemaVersion:1,runs:[run([r])],actions:[] as unknown[],outcomes:[]});
const memory=(r:ParsedReport)=>parseMemory(JSON.stringify(envelope(r)),true);
const path=(body:string)=>parse(header+'Startpoint: a/Q\nEndpoint: b/D\nPath Type: max\n'+body,'path.rpt');
const dashboard=(reports:ParsedReport[])=>{
  const app=readFileSync('src/App.tsx','utf8');
  const start=app.indexOf('let timingPass: ValidationStatus'),end=app.indexOf('let irPass: ValidationStatus',start);
  assert.ok(start>=0&&end>start);
  const js=transpileModule(app.slice(start,end)+'\nresult=timingPass;',{compilerOptions:{target:ScriptTarget.ES2022}}).outputText;
  const scope={newMetrics:correlateReports(reports).metrics,result:undefined};runInNewContext(js,scope,{timeout:1000});return scope;
};
type Severity='High'|'Medium';
const results:{id:string;invariant:string;severity:Severity;pass:boolean;actual:unknown;error?:string}[]=[];
async function check(id:string,invariant:string,severity:Severity,fn:(record:(v:unknown)=>void)=>unknown){
  let actual:unknown=null;try{await fn(v=>actual=v);results.push({id,invariant,severity,pass:true,actual});}
  catch(e){results.push({id,invariant,severity,pass:false,actual,error:String(e).slice(0,350)});}
}

await check('R01','Adjacent representable doubles remain distinct through Memory/Twin','High',async record=>{
  const a=await ingest('Report: setup\nWNS = 1ns'),b=await ingest('Report: setup\nWNS = 1.0000000000000002ns');
  const t=buildTwin(parseMemory(JSON.stringify({schemaVersion:1,runs:[run([a,b])],actions:[],outcomes:[]})).runs[0]);
  record({values:[a.observations![0].value,b.observations![0].value],state:t.metrics[0].state});assert.equal(t.metrics[0].state,'conflicting');
});
await check('R02','Safe-integer boundary and signed-zero controls','High',record=>{
  const values=['9007199254740990','9007199254740991'].map(v=>normalizeMetricValue('cell_count',v)?.value);
  record(values);assert.deepEqual(values,[9007199254740990,9007199254740991]);assert.equal(normalizeMetricValue('cell_count','9007199254740992'),null);
  assert.equal(normalizeMetricValue('wns','-0ns')?.value===normalizeMetricValue('wns','+0ps')?.value,true);
});
await check('R03','Equivalent scientific-decimal quantities and malformed controls','High',record=>{
  const tokens=['123.456ps','.123456ns','1.23456e-4us'];const values=tokens.map(v=>normalizeMetricValue('wns',v)?.value);record(values);assert.deepEqual(values,[.123456,.123456,.123456]);
  for(const t of ['1e999ns','1e-999ns','1.0.0ns','0x10ns'])assert.equal(normalizeMetricValue('wns',t),null);
});
await check('R04','Public legacy normalizers agree with authoritative quantities','Medium',record=>{
  const token='1.000000000000001ns',legacy=normalizeTimeToNs(token),canonical=normalizeMetricValue('wns',token)?.value;
  record({legacy,canonical,count:normalizeDrcCount('1000000000000001')});assert.equal(parseFloat(legacy),canonical);assert.equal(normalizeDrcCount('1000000000000001'),'1000000000000001');
});
await check('R05','A later unit declaration cannot rewrite an earlier path field','High',record=>{
  const a=path('data arrival time 100\nslack .1ns').metrics.timing_paths![0];
  const b=path('data arrival time 100\nUnits: ps\nslack 100').metrics.timing_paths![0];
  record({before:a.arrivalTime,after:b.arrivalTime});assert.equal(b.arrivalTime,a.arrivalTime);
});
await check('R06','Unsupported later units do not erase previously explicit valid fields','Medium',record=>{
  const p=path('Units: ns\ndata arrival time 2ns\nUnits: ms\nslack .1').metrics.timing_paths![0];record({arrival:p.arrivalTime,slack:p.slack});assert.equal(p.arrivalTime,2);assert.equal(p.slack,'N/A');
});
await check('R07','Repeated unit transitions are per-field not per-path','High',record=>{
  const p=path('Units: ps\ndata arrival time 250\nUnits: us\ndata required time .0005\nUnits: ns\nslack .25').metrics.timing_paths![0];record({arrival:p.arrivalTime,required:p.requiredTime,slack:p.slack});assert.equal(p.arrivalTime,.25);assert.equal(p.requiredTime,.5);assert.equal(parseFloat(String(p.slack)),.25);
});
await check('R08','Non-slack path fields also require whole semantic labels','High',record=>{
  const p=path('estimated_arrival time 9ns\nnot_required time 10ns\nslack -.1ns').metrics.timing_paths![0];record({arrival:p.arrivalTime,required:p.requiredTime});assert.equal(p.arrivalTime,'Unavailable');assert.equal(p.requiredTime,'Unavailable');
});
for(const [id,marker] of [['R09','Proposed:'],['R10','## Recommendations:'],['R11','// Analysis:']])await check(id,'Proposed narrative cannot manufacture observed metrics','High',record=>{
  const r=parse(header+marker+'\nWNS = .5ns\nTNS = 0ns','narrative.rpt');record({marker,values:r.observations?.map(o=>o.value)});assert.equal(r.observations?.length,0);
});
await check('R12','Multiple genuine report boundaries are rejected, not merged','High',record=>{
  const r=parse('Report: setup\nWNS = -.1ns\nReport: hold\nWHS = -.2ns','mixed.rpt');record({status:r.status,count:r.observations?.length});assert.equal(r.status,'rejected');assert.equal(r.observations?.length,0);
});
await check('R13','Comparison cannot silently drop one qualified population','High',async record=>{
  const a=await ingest('Report: setup\nViolating paths = 9\nViolating endpoints = 2');
  const b=await ingest('Report: setup\nViolating paths = 8\nViolating endpoints = 7',{...ctx,runId:'r2'});
  const deltas=compareRuns(run([a],'before'),run([b],'after'));record({beforeMeasurements:buildTwin(run([a])).metrics.length,deltas});
  assert.ok(deltas.every(d=>d.delta===null)||deltas.some(d=>d.delta===-1)&&deltas.some(d=>d.delta===5),'Must expose both populations or refuse ambiguous comparison');
});
await check('R14','Equivalent declared units do not make measurement identities incompatible','Medium',async record=>{
  const a=await ingest('Report: setup\nUnits: ps\nWNS = -500'),b=await ingest('Report: setup\nUnits: ns\nWNS = -.5',{...ctx,runId:'r2'});
  const d=compareRuns(run([a],'a'),run([b],'b'));record(d);assert.equal(d[0].delta,0);
});
await check('R15','Nonzero canonical delta cannot be labeled unchanged','Medium',async record=>{
  const a=await ingest('Report: setup\nWNS = 1ns'),b=await ingest('Report: setup\nWNS = 1.0000000000001ns',{...ctx,runId:'r2'});
  const d=compareRuns(run([a],'a'),run([b],'b'));record(d);assert.notEqual(d[0].delta,0);assert.notEqual(d[0].trend,'unchanged');
});
await check('R16','Reported and maximum CTS quantities both round-trip with typed qualifiers','High',async record=>{
  const r=await ingest('Report: cts\nClock latency = .5ns\nMax clock latency = 2ns');const saved=memory(r).runs[0],t=buildTwin(saved),g=buildGraph(saved);
  record({metrics:t.metrics.length,statistics:g.nodes.filter(n=>n.type==='metric').map(n=>n.properties.statistic)});
  assert.equal(t.metrics.length,2);assert.deepEqual(g.nodes.filter(n=>n.type==='metric').map(n=>n.properties.statistic).sort(),['maximum','reported']);
});
await check('R17','Removing an incomplete tenant envelope cannot increase equivalence','High',async record=>{
  const a=await ingest(header+'WNS = -.1ns',{...ctx,projectId:undefined,workspaceId:undefined});
  const b=await ingest(header+'WNS = -.1ns\nTNS = -1ns',{...ctx,projectId:undefined,workspaceId:undefined});
  const before=resolveMetricEvidence([a,b]).find(r=>r.metric==='wns');const stripped=structuredClone([a,b]);stripped.forEach(r=>delete r.ingestionIdentity);
  const after=resolveMetricEvidence(stripped).find(r=>r.metric==='wns');record({before,after});assert.notEqual(after?.state,'known');assert.notEqual(after?.operation,'corroborated');
});
for(const key of ['projectId','workspaceId','design','runId','stage','corner','mode','scenario'] as const)await check('R18-'+key,'Absent isolation axis prevents same-context corroboration','High',async record=>{
  const context={...ctx,[key]:undefined};const a=await ingest('Report: setup\nWNS = -.1ns',context),b=await ingest('Report: setup\nWNS = -.1ns\nTNS = -1ns',context);
  const res=resolveMetricEvidence([a,b]);record(res.map(r=>({metric:r.metric,state:r.state,operation:r.operation})));assert.ok(res.every(r=>r.state!=='known'&&r.operation!=='corroborated'));
});
await check('R19','Unknown sentinel context is not evidenced equality','High',async record=>{
  const context={...ctx,runId:'unknown',scenario:'N/A'};const a=await ingest('Report: setup\nWNS = -.1ns',context),b=await ingest('Report: ir\nWorst IR Drop = 25mV',context);
  const c=correlateReports([a,b]);record({correlations:c.correlations.length,wns:c.metrics.wns});assert.equal(c.correlations.length,0);
});
await check('R20','Explicit owner/project/workspace differences refuse reconciliation','High',async record=>{
  const a=await ingest('Report: setup\nWNS = -.1ns');const cases=[await ingest('Report: ir\nWorst IR Drop = 25mV',ctx,'ir.rpt','other'),await ingest('Report: ir\nWorst IR Drop = 25mV',{...ctx,projectId:'other'}),await ingest('Report: ir\nWorst IR Drop = 25mV',{...ctx,workspaceId:'other'})];
  const counts=cases.map(b=>correlateReports([a,b]).correlations.length);record(counts);assert.deepEqual(counts,[0,0,0]);
});
for(const target of ['original','measurement','metrics','path','context','action'])await check('R21-'+target,'Unknown private nested data cannot survive strict Memory export','High',record=>{
  const r=path('slack -.25ns\nWNS = -.25ns');const sentinel='SYNTHETIC_PRIVATE_PAYLOAD_c81';
  if(target==='original')Object.assign(r.observations![0].original,{privateReport:sentinel});
  if(target==='measurement')Object.assign(r.observations![0].measurement!,{payload:{privateReport:sentinel}});
  if(target==='metrics')Object.assign(r.metrics,{privateReport:sentinel});
  if(target==='path')Object.assign(r.metrics.timing_paths![0].provenance!,{payload:{privateReport:sentinel}});
  const obj=envelope(r);
  if(target==='context')Object.assign(obj.runs[0].context,{privateReport:sentinel});
  if(target==='action')obj.actions.push({id:'a',runId:'saved',decisionId:'d',title:'Synthetic proposed action',state:'proposed',evidenceIds:[],rawContent:sentinel});
  let saved;try{saved=parseMemory(JSON.stringify(obj),true);}catch(e){record({rejected:String(e)});return;}
  const leaked=exportMemory(saved).includes(sentinel);record({target,leaked});assert.equal(leaked,false);
});
await check('R22','Numeric displayed path slack cannot contradict canonical slack','High',record=>{
  const r=path('slack -.25ns');r.metrics.timing_paths![0].slack=99;
  let saved;try{saved=memory(r);}catch(e){record({rejected:String(e)});return;}
  const p=saved.runs[0].reports[0].metrics.timing_paths![0];record({slack:p.slack,canonical:p.provenance?.canonicalSlack});assert.equal(parseFloat(String(p.slack)),-.25);
});
await check('R23','Whitespace-only required source provenance is not complete','Medium',record=>{
  const r=parse(header+'WNS = -.25ns','source.rpt');r.observations![0].source.parserVersion='   ';let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted});assert.equal(accepted,false);
});
await check('R24','Co-editing copied context strings cannot retain an old engineering identity','Medium',async record=>{
  const r=await ingest('Report: setup\nWNS = -.25ns');const i=r.ingestionIdentity!;i.ownerId='other';i.contextIdentity=canonicalIngestionContextIdentity(i.ownerId,i.context);i.contextBinding=i.contextIdentity;
  let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted,eventId:i.eventId});assert.equal(accepted,false);
});
await check('R25','Same version prior envelope without new binding is migrated or quarantined, not unreadable','Medium',async record=>{
  const r=await ingest('Report: setup\nWNS = -.25ns');delete r.ingestionIdentity!.contextBinding;let accepted=false;try{memory(r);accepted=true;}catch(e){record(String(e));}assert.equal(accepted,true);
});
await check('R26','Unsupported same-context evidence cannot leave timing PASS','High',async record=>{
  const a=await ingest('Report: setup\nWNS = .25ns\nTNS = 0ns'),b=await ingest('Report: hold\nWHS = .25ns\nTHS = 0ns'),bad=await ingest('Report: setup\nUnits: ms\nWNS = .1');
  const d=dashboard([a,b,bad]);record({issues:bad.metricIssues,result:d.result,wns:d.newMetrics.wns});assert.notEqual(d.result,'PASS');
});
await check('R27','Issue-only unresolved evidence remains represented in resolution','Medium',async record=>{
  const bad=await ingest('Report: setup\nWNS = NaN');const res=resolveMetricEvidence([bad]);record({issues:bad.metricIssues,res});assert.ok(res.some(r=>r.metric==='wns'&&['rejected','unsupported','partial','unknown'].includes(r.state)));
});
await check('R28','Conflicting scalars and relevant rejected evidence never yield timing PASS','High',async record=>{
  const reports=await Promise.all(['Report: setup\nWNS = .25ns\nTNS = 0ns','Report: hold\nWHS = .25ns\nTHS = 0ns','Report: setup\nWNS = -.25ns','Report: setup\nWNS = NaN'].map(s=>ingest(s)));
  const d=dashboard(reports);record({result:d.result,wns:d.newMetrics.wns});assert.notEqual(d.result,'PASS');
});
await check('R29','Positive violation counts prohibit unqualified timing PASS','High',async record=>{
  const a=await ingest('Report: setup\nWNS = .25ns\nTNS = 0ns\nViolating paths = 2'),b=await ingest('Report: hold\nWHS = .25ns\nTHS = 0ns');
  const d=dashboard([a,b]);record({result:d.result,count:d.newMetrics.setup_violations});assert.notEqual(d.result,'PASS');
});
await check('R30','Irrelevant rejected evidence does not erase valid scoped facts','High',async record=>{
  const good=await ingest('Report: setup\nWNS = -.25ns'),bad=await ingest('Report: setup\nWNS = NaN',{...ctx,runId:'different'});
  const res=resolveMetricEvidence([good,bad]);record(res.map(r=>({metric:r.metric,state:r.state,value:r.value})));assert.equal(res.find(r=>r.value===-.25)?.state,'known');
});
await check('R31','Graph path evidence remains numerically typed with original value and timing scope','Medium',record=>{
  const g=buildGraph(memory(path('slack -250ps')).runs[0]);const p=g.nodes.find(n=>n.type==='path')!.properties;record(p);
  assert.ok(Object.values(p).includes(-.25),'typed canonical value missing');assert.ok(Object.values(p).includes(-250),'original numeric value missing');assert.ok(Object.values(p).includes('setup'),'timing scope missing');
});
await check('R32','Graph preserves three flat cell-type conflict witnesses','Medium',record=>{
  const reports=['TYPE_A','TYPE_B','TYPE_C'].map((type,index)=>{const r=path('slack -.25ns\n# witness '+index);r.metrics.timing_paths![0].pathElements=[{pin:'u/X',type,incr:.1,path:.1}];return r;});
  const g=buildGraph(run(reports)),cell=g.nodes.find(n=>n.type==='cell');record(cell?.properties);assert.deepEqual(cell?.properties.reportedTypes,['TYPE_A','TYPE_B','TYPE_C']);
});
await check('R33','Known-context projection and graph remain deterministic across report order','High',async record=>{
  const reports=await Promise.all(['Report: setup\nWNS = -.1ns','Report: ir\nWorst IR Drop = 25mV','Report: setup\nWNS = -.2ns'].map(s=>ingest(s)));
  const a=run(reports),b=run([...reports].reverse());record({metricStates:buildTwin(a).metrics.map(m=>m.state)});assert.deepEqual(buildTwin(a),buildTwin(b));assert.deepEqual(buildGraph(a),buildGraph(b));
});
await check('R34','Opaque unsupported filename ordering preserves the entire canonical report','Medium',async record=>{
  const a=service(),b=service(),body='Opaque unavailable result';await a.ingest('o','mystery.rpt',body,ctx);await b.ingest('o','power.rpt',body,ctx);
  const ab=(await a.ingest('o','power.rpt',body,ctx)).record,ba=(await b.ingest('o','mystery.rpt',body,ctx)).record;record({types:[ab.report.type,ba.report.type],warnings:[ab.report.warnings,ba.report.warnings],sameIdentity:ab.identityChecksum===ba.identityChecksum});assert.deepEqual(ab.report,ba.report);
});
await check('R35','Concurrent alias permutations and retries keep one canonical identity with all aliases','High',async record=>{
  const repo=new InMemoryReportRepository(),a=new ReportIngestionService(repo,()=>at),b=new ReportIngestionService(repo,()=>at),body='Report: setup\nWNS = -.25ns';
  const uploaded=await Promise.all([a.ingest('o','z.rpt',body,ctx),b.ingest('o','a.rpt',body,ctx),a.ingest('o','m.rpt',body,ctx)]);
  await b.ingest('o','a.rpt',body,ctx);const records=await a.list('o');record({records:records.length,aliases:records[0].uploadProvenance});assert.equal(new Set(uploaded.map(v=>v.record.id)).size,1);assert.equal(records.length,1);assert.deepEqual(records[0].uploadProvenance.map(p=>p.fileName),['a.rpt','m.rpt','z.rpt']);assert.equal(records[0].report.content,'');
});

await check('R36','Actual client alias permutations and retry preserve canonical Memory without raw body','High',async record=>{
  const client=(s:ReportIngestionService)=>{
    const exports:Record<string,unknown>={};const js=transpileModule(readFileSync('src/lib/reportIngestionClient.ts','utf8'),{compilerOptions:{target:ScriptTarget.ES2022,module:ModuleKind.CommonJS}}).outputText;
    runInNewContext(js,{exports,require:(id:string)=>{assert.equal(id,'./apiClient');return {apiFetch:async (_url:string,init:{body:string})=>{const req=JSON.parse(init.body);const response=await s.ingest('o',req.fileName,req.content,req.context);return {ok:true,status:200,json:async()=>JSON.parse(JSON.stringify(response))};}};}},{timeout:1000});
    return exports.ingestReportsOnServer as (files:{name:string;content:string}[],context:typeof ctx)=>Promise<ParsedReport[]>;
  };
  const body='Report: setup\nWNS = -.25ns\n# PRIVATE_FULL_REPORT_SENTINEL_47';
  const a=await client(service())(['z.rpt','a.rpt','z.rpt'].map(name=>({name,content:body})),ctx);
  const b=await client(service())(['a.rpt','z.rpt','a.rpt'].map(name=>({name,content:body})),ctx);
  const ma=exportMemory(memory(a[0])),mb=exportMemory(memory(b[0]));record({counts:[a.length,b.length],sameExport:ma===mb,aliases:a[0].uploadProvenance});
  assert.equal(a.length,1);assert.equal(b.length,1);assert.equal(ma,mb);assert.ok(!ma.includes('PRIVATE_FULL_REPORT_SENTINEL_47'));assert.deepEqual(JSON.parse(JSON.stringify(a[0].uploadProvenance?.map(p=>p.fileName))),['a.rpt','z.rpt']);
});
await check('R37','Downstream experience eligibility respects comparison refusal across owners','High',async record=>{
  const before=run([await ingest('Report: setup\nWNS = -.5ns')],'before'),after=run([await ingest('Report: setup\nWNS = -.25ns',{...ctx,runId:'r2'})],'after');
  after.createdAt='2026-09-25T00:00:02.000Z';
  // Explicitly synthetic receipt fixture: no adapter or EDA tool is invoked.
  const action:WorkflowAction={id:'synthetic-action',runId:before.id,decisionId:'synthetic-decision',title:'Synthetic fixture only',state:'executed',evidenceIds:[],receipt:{adapter:'synthetic-test-fixture',executionId:'synthetic-not-executed',finishedAt:'2026-09-25T00:00:01.000Z',exitCode:0,artifactRefs:['synthetic-fixture']}};
  const validated=validateOutcome(action,before,after);const m={schemaVersion:1 as const,runs:[before,after],actions:[validated.action],outcomes:[validated.outcome]};
  const own=run([await ingest('Report: setup\nWNS = -.3ns',{...ctx,runId:'r3'})],'own');
  const foreign=run([await ingest('Report: setup\nWNS = -.3ns',{...ctx,runId:'r3'},'fixture.rpt','foreign-owner')],'foreign');
  const comparable=compareRuns(before,foreign),control=retrieveExperience(m,own),leaked=retrieveExperience(m,foreign);record({refusedDeltas:comparable.map(d=>d.delta),control:control.length,foreign:leaked.length});assert.equal(control.length,1);assert.ok(comparable.every(d=>d.delta===null));assert.equal(leaked.length,0);
});
await check('R38','Qualified comparison is invariant to independent report field ordering','High',async record=>{
  const before=run([await ingest('Report: setup\nViolating paths = 9\nViolating endpoints = 2')],'before');
  const normal=run([await ingest('Report: setup\nViolating paths = 8\nViolating endpoints = 7',{...ctx,runId:'r2'})],'after');
  const reversed=run([await ingest('Report: setup\nViolating endpoints = 7\nViolating paths = 8',{...ctx,runId:'r2'})],'after');
  const a=compareRuns(before,normal),b=compareRuns(before,reversed);record({normal:a,reversed:b});assert.deepEqual(a,b);
});
await check('R39','Source identity of correlation survives unrelated filtered report insertion','Medium',async record=>{
  const good=await ingest('Report: setup\nViolating paths = 11'),bad=parse('','empty.rpt');const a=correlateReports([good]),b=correlateReports([bad,good]);
  record({a:a.metrics.metric_sources?.setup_violations,b:b.metrics.metric_sources?.setup_violations});assert.deepEqual(a.metrics.metric_sources?.setup_violations,b.metrics.metric_sources?.setup_violations);assert.equal(a.metrics.violating_paths,b.metrics.violating_paths);
});

await check('R40','Timing explorer must not label an unknown path MET','High',record=>{
  const report=path('data arrival time 2ns');const p=report.metrics.timing_paths![0];assert.equal(p.slack,'N/A');
  const ui=readFileSync('src/components/TimingPathExplorer.tsx','utf8');const start=ui.indexOf('const getSeverityLabel ='),end=ui.indexOf('\n  };',start);
  assert.ok(start>=0&&end>start);const js=transpileModule(ui.slice(start,end+5)+'\nresult=getSeverityLabel(path);',{compilerOptions:{target:ScriptTarget.ES2022}}).outputText;
  const scope={path:p,result:undefined};runInNewContext(js,scope,{timeout:1000});record({slack:p.slack,label:scope.result});assert.notEqual(scope.result,'MET');
});

for(const result of results)console.log(JSON.stringify(result));
console.log(JSON.stringify({summary:{total:results.length,passed:results.filter(r=>r.pass).length,failed:results.filter(r=>!r.pass).length}}));
process.exitCode=results.some(r=>!r.pass)?1:0;
