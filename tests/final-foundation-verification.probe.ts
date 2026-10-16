/** Independent FINAL foundation review. All fixtures are synthetic, not vendor coverage.
 * Run: npx tsx tests/final-foundation-verification.probe.ts
 * Deliberately exits nonzero for preserved production failures. No source modifications.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transpileModule, ScriptTarget, ModuleKind } from 'typescript';
import { parseReportLocally as parse } from '../src/lib/parser';
import { normalizeMetricValue } from '../src/lib/evidenceContract';
import { canonicalIngestionContextIdentity } from '../src/lib/ingestionIdentity';
import { resolveMetricEvidence } from '../src/lib/metricResolution';
import { correlateReports } from '../src/lib/correlation';
import { createRun, parseMemory, buildTwin, buildGraph, compareRuns, exportMemory } from '../src/lib/engineering';
import { InMemoryReportRepository, ReportIngestionService } from '../server/ingestion';
import type { ParsedReport } from '../src/types';

const at = '2026-09-24T00:00:00.000Z';
const ctx = { projectId:'final-project', workspaceId:'final-workspace', design:'core', runId:'run1', stage:'route', corner:'ss', mode:'func', scenario:'func-ss' };
const rc = {design:ctx.design, stage:ctx.stage, corner:ctx.corner, mode:ctx.mode};
const header = 'Report: setup\nDesign: core\nRun: run1\nStage: route\nCorner: ss\nMode: func\nScenario: func-ss\n';
const service = () => new ReportIngestionService(new InMemoryReportRepository(),()=>at);
const ingest = async (text:string, overrides:Partial<typeof ctx>={}, name='fixture.rpt') => (await service().ingest('final-owner',name,text,{...ctx,...overrides})).record.report;
const run = (reports:ParsedReport[],id='saved')=>createRun(reports,rc,id,id,at);
const envelope = (r:ParsedReport) => ({schemaVersion:1,runs:[run([r])],actions:[],outcomes:[]});
const memory = (r:ParsedReport)=>parseMemory(JSON.stringify(envelope(r)),true);
const path = (suffix:string)=>parse(header+'Startpoint: u1/Q\nEndpoint: u2/D\nPath Type: max\n'+suffix,'path.rpt');
const dashboard = (reports:ParsedReport[])=>{
  const app=readFileSync('src/App.tsx','utf8'),start=app.indexOf('let timingPass: ValidationStatus'),end=app.indexOf('let irPass: ValidationStatus',start);
  assert.ok(start>=0&&end>start,'Dashboard extraction anchor missing');
  const js=transpileModule(app.slice(start,end)+'\nresult=timingPass;',{compilerOptions:{target:ScriptTarget.ES2022}}).outputText;
  const scope={newMetrics:correlateReports(reports).metrics,result:undefined};runInNewContext(js,scope,{timeout:1000});return scope;
};
type Severity='High'|'Medium'|'Low';
const results:{id:string;title:string;severityOnFailure:Severity;pass:boolean;actual:unknown;error?:string}[]=[];
async function check(id:string,title:string,severityOnFailure:Severity,fn:(record:(v:unknown)=>void)=>unknown){
  let actual:unknown=null;try{await fn(v=>actual=v);results.push({id,title,severityOnFailure,pass:true,actual});}
  catch(error){results.push({id,title,severityOnFailure,pass:false,actual,error:String(error).slice(0,500)});}
}
await check('F01','Exact safe integer count must not change during canonicalization','High',record=>{
  const token='1000000000000001';const n=normalizeMetricValue('cell_count',token);record({input:token,canonical:n?.value});assert.equal(n?.value,Number(token));
});
await check('F02','Distinct representable same-unit values must not lose conflict','High',record=>{
  const a=parse(header+'WNS = 1.000000000000001ns','a.rpt'),b=parse(header+'WNS = 1.000000000000002ns','b.rpt');
  const res=resolveMetricEvidence([a,b]);record(res);assert.equal(res[0].state,'conflicting');
});
await check('F03','Unsupported declared units cannot become observed path ns','High',record=>{
  const p=path('Units: ms\nslack .4').metrics.timing_paths![0];record(p.provenance);assert.equal(p.slack,'N/A');
});
await check('F04','Later unsupported unit declaration invalidates previous path unit','High',record=>{
  const p=path('Units: ps\ndata arrival time 4\nUnits: ms\nslack .4').metrics.timing_paths![0];record({slack:p.slack,provenance:p.provenance});assert.equal(p.slack,'N/A');
});
for(const prefix of ['not_slack','estimated_slack'])await check('F05-'+prefix,'Non-field prefix cannot manufacture slack','High',record=>{
  const p=path(prefix+' .4ns').metrics.timing_paths![0];record({prefix,slack:p.slack});assert.equal(p.slack,'N/A');
});
for(const marker of ['# Recommendations:','; Analysis:','* Suggestions:'])await check('F06-'+marker[0],'Commented proposed summary is not observed evidence','High',record=>{
  const r=parse(header+marker+'\nWNS = .25ns\nTNS = 0ns','proposal.rpt');record({observations:r.observations,issues:r.metricIssues});assert.equal(r.observations?.length,0);
});
await check('F07','Paths and endpoints cannot produce a run-improvement delta','High',async record=>{
  const a=await ingest('Report: setup\nViolating paths = 9'),b=await ingest('Report: setup\nViolating endpoints = 2',{runId:'run2'});
  const delta=compareRuns(run([a],'before'),run([b],'after'));record(delta);assert.ok(delta.every(d=>d.delta===null));
});
await check('F08','Valid maximum CTS latency parser output survives Memory','High',record=>{
  const r=parse('Report: cts\nMax clock latency = 125ps','cts.rpt');record(r.observations);assert.equal(r.observations?.length,1);memory(r);
});
await check('F09','Contradictory displayed slack is rejected or canonicalized before graph display','High',record=>{
  const r=path('slack -.25ns');r.metrics.timing_paths![0].slack='99ns';let saved;try{saved=memory(r);}catch{return;}
  const node=buildGraph(saved.runs[0]).nodes.find(n=>n.type==='path');record(node);assert.notEqual(node?.properties.slack,'99ns');
});
for(const target of ['source','metrics','path','context'])await check('F10-'+target,'Nested private raw content cannot survive Memory/export','High',record=>{
  const r=path('slack -.25ns\nWNS = -.25ns');const obj=envelope(r);const sentinel='SYNTHETIC_PRIVATE_RAW_PAYLOAD_9f4';
  if(target==='source')Object.assign(r.observations![0].source,{rawContent:sentinel});
  if(target==='metrics')Object.assign(r.metrics,{rawContent:sentinel});
  if(target==='path')Object.assign(r.metrics.timing_paths![0].provenance!,{rawContent:sentinel});
  // createRun copies evidence: mutations must reach the actual serialized input.
  if(target!=='context')obj.runs[0]=run([r]);else Object.assign(obj.runs[0].context,{rawContent:sentinel});
  let saved;try{saved=parseMemory(JSON.stringify(obj),true);}catch{return;}
  const leaked=exportMemory(saved).includes(sentinel);record({target,leaked});assert.equal(leaked,false);
});
for(const field of ['fileName','method','parserVersion'])await check('F11-'+field,'Missing required source provenance rejected','Medium',record=>{
  const r=parse(header+'WNS = -.25ns','source.rpt');r.observations![0].source[field]='';let accepted=false;try{memory(r);accepted=true;}catch{}record({field,accepted});assert.equal(accepted,false);
});
await check('F12','Invalid count population rejected by Memory','High',record=>{
  const r=parse(header+'Violating endpoints = 9','population.rpt');Object.assign(r.observations![0].measurement!,{countBasis:'bananas'});let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted});assert.equal(accepted,false);
});
await check('F13','Co-edited owner and context fingerprint cannot keep old content-context identity','Medium',async record=>{
  const r=await ingest('Report: setup\nWNS = -.25ns');const i=r.ingestionIdentity!;i.ownerId='other-owner';i.contextIdentity=canonicalIngestionContextIdentity(i.ownerId,i.context);
  let accepted=false;try{memory(r);accepted=true;}catch{}record({accepted,eventId:i.eventId});assert.equal(accepted,false);
});
await check('F14','Opaque unsupported report dialect is independent of first filename','Medium',async record=>{
  const a=service(),b=service(),body='Opaque unavailable result';await a.ingest('o','power.rpt',body,ctx);await b.ingest('o','ir.rpt',body,ctx);
  const ab=(await a.ingest('o','ir.rpt',body,ctx)).record,ba=(await b.ingest('o','power.rpt',body,ctx)).record;record({ab:ab.report.type,ba:ba.report.type,identity:ab.identityChecksum===ba.identityChecksum});assert.deepEqual(ab.report,ba.report);
});
await check('F15','Typed count-population qualifiers survive Twin and graph projections','High',async record=>{
  const r=await ingest('Report: setup\nViolating endpoints = 9');const saved=memory(r).runs[0],t=buildTwin(saved),g=buildGraph(saved);
  const e=t.metrics.find(m=>m.metric==='setup_violations')!.evidence[0];const n=g.nodes.find(n=>n.type==='metric');record({evidence:e,node:n});
  assert.equal((e as unknown as {measurement?:{countBasis:string}}).measurement?.countBasis,'endpoints');assert.equal(n?.properties.countBasis,'endpoints');
});
await check('F16','Malformed complementary report cannot be erased by healthy report','High',async record=>{
  const good=await ingest('Report: setup\nWNS = .25ns\nTNS = 0ns'),bad=await ingest('Report: setup\nWNS = NaN');
  const d=dashboard([good,bad]);record({badIssues:bad.metricIssues,result:d.result,resolutions:d.newMetrics.metric_resolutions});assert.notEqual(d.result,'PASS');
});
await check('F17','Observed hold violations prevent timing PASS','High',async record=>{
  const setup=await ingest('Report: setup\nWNS = .25ns\nTNS = 0ns'),hold=await ingest('Report: hold\nWHS = -.25ns\nTHS = -2ns');
  const d=dashboard([setup,hold]);record({result:d.result,whs:d.newMetrics.whs,ths:d.newMetrics.ths});assert.notEqual(d.result,'PASS');
});
await check('F18','Missing hold evidence cannot imply complete timing PASS','High',async record=>{
  const d=dashboard([await ingest('Report: setup\nWNS = .25ns\nTNS = 0ns')]);record({result:d.result,whs:d.newMetrics.whs});assert.notEqual(d.result,'PASS');
});
await check('F19','Rejected report insertion cannot erase valid path population','Medium',record=>{
  const valid=parse(header+'Violating paths = 9','valid.rpt'),rejected=parse('','invalid.rpt');const before=correlateReports([valid]).metrics.violating_paths,after=correlateReports([rejected,valid]).metrics.violating_paths;
  record({before,after});assert.equal(after,before);
});
await check('F20','Graph path retains canonical slack and source range without UI reconstruction','Medium',record=>{
  const r=path('slack -250ps');const g=buildGraph(memory(r).runs[0]),n=g.nodes.find(n=>n.type==='path');record(n);
  assert.ok(JSON.stringify(n).includes('ps'),'original unit missing');assert.ok(JSON.stringify(n).includes('sourceLine'),'source range missing');
});

// Positive controls / metamorphic matrices: failures remain independent assertions.
await check('C01','Equivalent legal numeric syntax normalizes across units/case/whitespace','High',record=>{
  const tokens=['+250 PS','2.5e2ps','.25 ns','0.00025 US','  +.25NS  '];const values=tokens.map(t=>normalizeMetricValue('wns',t)?.value);record({tokens,values});assert.deepEqual(values,tokens.map(()=>.25));
});
await check('C02','Malformed, overflowing and underflowing summary tokens reject','High',record=>{
  const tokens=['NaNns','Infinityns','1e999ns','1e-999ns','--1ns','1nsJUNK','1,25ns','1e-ns','x1ns'];const counts=tokens.map(t=>parse(header+'WNS = '+t,'invalid.rpt').observations!.length);record({tokens,counts});assert.ok(counts.every(c=>c===0));
});
await check('C03','Fractional/negative counts and positive TNS reject','High',record=>{
  const values=['-.1','-1','2.00000000000000001','1e-2'].map(t=>normalizeMetricValue('setup_violations',t));record(values);assert.ok(values.every(v=>v===null));assert.equal(normalizeMetricValue('tns','+1ns'),null);
});
await check('C04','Unitless mandatory percentage remains unsupported','High',record=>{
  const r=parse('Report: congestion\nMax overflow = 2','unitless.rpt');record(r.metricIssues);assert.equal(r.observations!.length,0);
});
await check('C05','Concatenated report permutations cannot cross-contaminate domains','High',record=>{
  const sections=['Report: setup\nWNS = -.25ns','Report: power\nTotal power = 2mW','Report: ir\nWorst IR Drop = 25mV'];let cases=0;
  for(let a=0;a<3;a++)for(let b=0;b<3;b++)if(a!==b)for(const prefix of ['','# ','; ','* ']){const r=parse(sections[a]+'\n'+prefix+sections[b],'mixed.rpt');assert.ok(r.status==='rejected'||!(r.observations!.some(o=>o.source.domain==='setup')&&r.observations!.some(o=>o.metric==='total_power')));cases++;}record({cases});
});
const axes=['owner','projectId','workspaceId','design','runId','stage','corner','mode','scenario'] as const;
for(const axis of axes)await check('F21-'+axis,'Missing '+axis+' cannot authorize complementary cross-report correlation','High',async record=>{
  const incomplete:Partial<typeof ctx>={...ctx};if(axis!=='owner')delete incomplete[axis];const s=service();
  const a=axis==='owner'?parse(header+'WNS = -.25ns','a.rpt'):(await s.ingest('final-owner','a.rpt','Report: setup\nWNS = -.25ns',incomplete)).record.report;
  const b=axis==='owner'?parse(header.replace('Report: setup','Report: ir')+'Worst IR Drop = 25mV','b.rpt'):(await s.ingest('final-owner','b.rpt','Report: ir\nWorst IR Drop = 25mV',incomplete)).record.report;
  const snap=correlateReports([a,b]);record({axis,correlations:snap.correlations,wns:snap.metrics.wns});assert.equal(snap.correlations.length,0);
});
await check('C06','All single and paired context differences block complementary correlations','High',async record=>{
  const s=service();const base=(await s.ingest('owner','tim.rpt','Report: setup\nWNS = -.25ns',ctx)).record.report;let cases=0;
  for(let a=0;a<axes.length;a++)for(let b=a;b<axes.length;b++){
    const c={...ctx};let owner='owner';for(const axis of new Set([axes[a],axes[b]])){if(axis==='owner')owner='other';else c[axis]='other';}
    const rail=(await s.ingest(owner,'rail.rpt','Report: ir\nWorst IR Drop = 25mV',c)).record.report;
    const snap=correlateReports([base,rail]);assert.equal(snap.correlations.length,0);assert.equal(snap.metrics.wns,'N/A');cases++;
  }record({cases});
});
await check('C07','Renames, concurrent aliases, post-pending retries and byte changes preserve dedup boundaries','High',async record=>{
  const repo=new InMemoryReportRepository(),a=new ReportIngestionService(repo,()=>at),b=new ReportIngestionService(repo,()=>at),body='Report: setup\nWNS = -.25ns';
  const names=['z.rpt','a.rpt','b.rpt','a.rpt','c.rpt'];const results=await Promise.all(names.map((n,i)=>(i%2?a:b).ingest('owner',n,body,ctx)));
  assert.equal(results.filter(r=>!r.duplicate).length,1);await a.ingest('owner','d.rpt',body,ctx);const list=await a.list('owner');assert.deepEqual(list[0].uploadProvenance.map(p=>p.fileName),['a.rpt','b.rpt','c.rpt','d.rpt','z.rpt']);
  const changed=await a.ingest('owner','a.rpt',body+'\nTNS = -1ns',ctx);assert.equal(changed.duplicate,false);assert.notEqual(changed.record.artifactChecksum,list[0].artifactChecksum);assert.equal(JSON.stringify(list).includes(body),false);record({uploads:names.length+2,aliases:5});
});
await check('C08','Same bytes differ on every context axis; artifact identity stays constant','High',async record=>{
  const s=service(),body='Report: setup\nWNS = -.25ns',base=(await s.ingest('owner','a.rpt',body,ctx)).record;
  for(const axis of axes){const altered=(await s.ingest(axis==='owner'?'other':'owner','a.rpt',body,axis==='owner'?ctx:{...ctx,[axis]:'other'})).record;assert.equal(altered.artifactChecksum,base.artifactChecksum);assert.notEqual(altered.identityChecksum,base.identityChecksum);assert.notEqual(altered.id,base.id);}record({axes:axes.length});
});
await check('C09','Valid multi-domain JSON/Memory/Twin/graph context roundtrip is order independent','High',async record=>{
  const reports=await Promise.all(['Report: setup\nWNS = -250ps','Report: ir\nWorst IR Drop = .025V','Report: power\nTotal power = 2000uW'].map(t=>ingest(t)));
  const permutations=[reports,[reports[2],reports[0],reports[1]],[...reports].reverse()];const baseline=run(reports);
  for(const ordered of permutations){const r=parseMemory(JSON.stringify({schemaVersion:1,runs:[run(ordered)],actions:[],outcomes:[]}),true).runs[0];assert.deepEqual(r,baseline);assert.deepEqual(buildTwin(r),buildTwin(baseline));assert.deepEqual(buildGraph(r),buildGraph(baseline));for(const report of r.reports)assert.equal(report.ingestionIdentity?.context.scenario,ctx.scenario);}
  record({permutations:permutations.length,domains:reports.length});
});
await check('C10','Missing each context axis prevents numerical comparison','High',async record=>{
  let cases=0;for(const axis of axes){const a=await ingest('Report: setup\nWNS = -.25ns'),b=await ingest('Report: setup\nWNS = -.125ns',{runId:'run2'});
    for(const r of [a,b]){const i=r.ingestionIdentity!;if(axis==='owner')delete i.ownerId;else delete i.context[axis];i.contextIdentity=canonicalIngestionContextIdentity(i.ownerId,i.context);}
    assert.ok(compareRuns(run([a],'a'),run([b],'b')).every(d=>d.delta===null));cases++;}record({cases});
});
await check('C11','Compatible complete-context numeric comparison still works','High',async record=>{
  const a=await ingest('Report: setup\nWNS = -.25ns'),b=await ingest('Report: setup\nWNS = -.125ns',{runId:'run2'});const delta=compareRuns(run([a],'a'),run([b],'b'));record(delta);assert.equal(delta[0].delta,.125);
});
await check('C12','Conflicting aliases stay conflicting through Memory/Twin and dashboard','High',async record=>{
  const r=await ingest('Report: setup\nWNS = .25ns\nWorst negative slack = -.5ns\nTNS = 0ns');const t=buildTwin(memory(r).runs[0]);record(t.metrics);assert.equal(t.metrics.find(m=>m.metric==='wns')?.state,'conflicting');assert.notEqual(dashboard([r]).result,'PASS');
});
await check('C13','Unknown TNS and mixed scenarios cannot yield dashboard PASS','High',async record=>{
  const a=await ingest('Report: setup\nWNS = .25ns'),b=await ingest('Report: setup\nTNS = 0ns',{scenario:'other'});record([dashboard([a]).result,dashboard([a,b]).result]);assert.notEqual(dashboard([a]).result,'PASS');assert.notEqual(dashboard([a,b]).result,'PASS');
});
await check('C14','Rejected top-level private injection and canonical unit contradiction stay rejected','High',record=>{
  const a=parse(header+'WNS = -.25ns','a.rpt');Object.assign(a,{rawContent:'SYNTHETIC_PRIVATE'});assert.throws(()=>memory(a));const b=parse(header+'WNS = -.25ns','b.rpt');b.observations![0].original.unit='mV';assert.throws(()=>memory(b));record({rejected:2});
});
await check('C15','Unknown source context cannot be upgraded by adding duplicate report','High',record=>{
  const a=parse('Report: setup\nWNS = .25ns','a.rpt'),b=parse('Report: setup\nWNS = .25ns','b.rpt');const r=resolveMetricEvidence([a,b]);record(r);assert.ok(r.every(x=>x.state!=='known'&&x.operation!=='corroborated'));assert.notEqual(dashboard([a,b]).result,'PASS');
});
await check('C16','Repeated equal path values obey per-field unit declarations','High',record=>{
  const p=path('Units: ps\ndata arrival time 250\nUnits: us\ndata required time 250\nUnits: ns\nslack 250').metrics.timing_paths![0];record({arrival:p.arrivalTime,required:p.requiredTime,slack:p.slack});assert.equal(p.arrivalTime,.25);assert.equal(p.requiredTime,250000);assert.equal(p.slack,'250.000ns');
});
await check('C17','Mixed same-context conflict keeps all graph witnesses in any order','High',async record=>{
  const reports=await Promise.all(['.25','-.5','.25'].map((v,i)=>ingest('Report: setup\nWNS = '+v+'ns\n# witness '+i)));
  const baseline=buildGraph(run(reports));for(const ordered of [reports,[...reports].reverse(),[reports[1],reports[2],reports[0]]]){const r=run(ordered);assert.deepEqual(buildGraph(r),baseline);const m=buildTwin(r).metrics.find(m=>m.metric==='wns')!;assert.equal(m.state,'conflicting');assert.equal(m.evidence.length,3);}record({witnesses:3,permutations:3});
});
await check('C18','Unknown-added evidence cannot improve an unresolved dashboard status','High',async record=>{
  const partial=await ingest('Report: setup\nWNS = -.25ns'),unknown=await ingest('Opaque unavailable result');const before=dashboard([partial]).result,after=dashboard([partial,unknown]).result;record({before,after});assert.notEqual(after,'PASS');
});
await check('C19','Repeated and partially malformed report headings refuse second-section facts','High',record=>{
  const headings=['Report: setup','Report:','Report Type = setup'];const statuses=[];
  for(const heading of headings){const r=parse(header+'WNS = -.25ns\n'+heading+'\nWNS = 99ns','boundary.rpt');statuses.push(r.status);assert.ok(r.status==='rejected'||!r.observations?.some(o=>o.value===99));}record({headings,statuses});
});
// Execute the real browser ingestion module with only its HTTP transport replaced.
// No Firebase/browser/EDA execution is claimed; production transformation is unchanged.
function browserClient(s:ReportIngestionService){
  const exports:Record<string,unknown>={};
  const source=readFileSync('src/lib/reportIngestionClient.ts','utf8');
  const js=transpileModule(source,{compilerOptions:{target:ScriptTarget.ES2022,module:ModuleKind.CommonJS}}).outputText;
  runInNewContext(js,{exports,require:(id:string)=>{
    assert.equal(id,'./apiClient');return {apiFetch:async (_url:string,init:{body:string})=>{
      const request=JSON.parse(init.body);const result=await s.ingest('final-owner',request.fileName,request.content,request.context);
      return {ok:true,status:200,json:async()=>JSON.parse(JSON.stringify(result))};
    }};
  }},{timeout:1000});
  return exports.ingestReportsOnServer as (files:{name:string;content:string}[],context:typeof ctx)=>Promise<ParsedReport[]>;
}
await check('F22','Actual client duplicate upload set can enter Memory without duplicate-ID failure','Medium',async record=>{
  const body='Report: setup\nWNS = -.25ns';const reports=await browserClient(service())([{name:'z.rpt',content:body},{name:'a.rpt',content:body}],ctx);
  record({count:reports.length,ids:reports.map(r=>r.id)});parseMemory(JSON.stringify({schemaVersion:1,runs:[run(reports)],actions:[],outcomes:[]}),true);
});
await check('F23','Server alias provenance survives actual client to Memory/export handoff','Medium',async record=>{
  const s=service(),body='Report: setup\nWNS = -.25ns';await s.ingest('final-owner','z-original.rpt',body,ctx);
  const reports=await browserClient(s)([{name:'a-renamed.rpt',content:body}],ctx);const serialized=exportMemory(memory(reports[0]));
  record({serverAliases:(await s.list('final-owner'))[0].uploadProvenance.map(p=>p.fileName),exportRetainsOriginal:serialized.includes('z-original.rpt')});assert.ok(serialized.includes('z-original.rpt'));
});
for(const result of results)console.log(JSON.stringify(result));
const failed=results.filter(r=>!r.pass);console.log(JSON.stringify({summary:{checks:results.length,passed:results.length-failed.length,failed:failed.length},fixtures:'synthetic',productionSourceModified:false}));
if(failed.length)process.exitCode=1;
