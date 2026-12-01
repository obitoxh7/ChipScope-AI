import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { FileReportRepository } from '../server/fileReportRepository';
import { ReportIngestionService } from '../server/ingestion';
import { Phase5HypothesisEvidence } from '../server/phase5Evidence';
import { SAVED_INVESTIGATION_REGISTRATION } from '../server/phase4Evidence';
import { sha256 } from '../server/phase4Target';
import { installReportRoutes } from '../server/reportRoutes';
import { installSecurity, readSecurityConfig, apiErrorHandler } from '../server/security';
import type { SavedInvestigationSelection } from '../src/lib/engineering/investigation';

// Read the already accepted private store; no upload, native fixture or disk write.
const repository=new FileReportRepository(resolve('.verification/layout-20261011/private-profile/ChipScopeAI/report-store-v1',sha256(resolve(process.cwd()))));
const service=new ReportIngestionService(repository);
const records=await service.list('local-developer',100);
const adapter=new Phase5HypothesisEvidence(SAVED_INVESTIGATION_REGISTRATION);
const timing=records.find(r=>r.report.metrics.timing_paths?.length)!;
const selected=timing.report.metrics.timing_paths!.find(p=>p.provenance?.sourceLineStart===27957)!;
const selection:SavedInvestigationSelection={captureId:timing.report.captureProvenance!.captureId,manifestSha256:timing.report.captureProvenance!.manifestSha256,reportId:timing.report.id,timingPathId:selected.id!};
const request=(value:unknown=selection,data=records,owner='local-developer')=>adapter.previewSaved(owner,value,data);

test('genuine saved path resolves through the existing historical adapter, preserving identities and inconclusive evidence',()=>{
  const r=request();assert.equal(r.status,'RESOLVED',r.code);assert.equal(r.binding!.timingPathId,selected.id);
  assert.equal(r.preview!.observedProblem!.measurement.value,-.5332);assert.equal(r.preview!.subject!.startpoint,selected.startpoint);assert.equal(r.preview!.subject!.endpoint,selected.endpoint);
  assert.equal(r.binding!.sourceLineStart,27957);assert.equal(r.binding!.sourceLineEnd,28079);
  assert.notEqual(r.binding!.historicalReportId,r.binding!.reportId);assert.notEqual(r.binding!.historicalTimingPathId,r.binding!.timingPathId);
  const routing=r.preview!.previews.find(p=>p.hypothesisCategory==='ROUTING_DETOUR_CONGESTION')!;
  assert.equal(routing.hypothesisState,'INCONCLUSIVE');assert.equal(routing.confidence,'LOW');assert.equal(routing.expectedImpact,null);
  assert.ok(r.preview!.assessment!.evidence.some(e=>e.kind==='RELATIONSHIP'));
  assert.ok(r.preview!.previews.every(p=>!p.executable&&p.executionState==='PREVIEW_ONLY'&&p.causation==='unverified'));
  assert.equal(r.preview!.subject!.context.ownerId,timing.report.captureProvenance!.sourceContext.ownerId);
  assert.equal(r.preview!.conflictingEvidence.length,0);
});
test('a different genuine path resolves its source-backed capture-clock frame without substituting the historical witness',()=>{
  const other=timing.report.metrics.timing_paths!.find(p=>p.id!==selected.id)!;
  const r=request({...selection,timingPathId:other.id});assert.equal(r.status,'RESOLVED',r.code);
  assert.equal(r.binding!.timingPathId,other.id);assert.equal(r.binding!.sourceLineStart,6059);assert.equal(r.binding!.sourceLineEnd,6253);
  // Diagnostic resolution preserves the negative-slack source fact. The
  // investigation contract separately requires proven spatial association.
  const plan=r.preview!,fact=plan.assessment!.evidence.find(e=>e.kind==='FACT'&&e.measurement?.metric==='reported_path_slack')!;
  assert.equal(fact.measurement!.value,-1.3749);assert.equal(fact.measurement!.unit,'ns');
  assert.ok(fact.provenance.some(p=>p.lineStart===6059&&p.lineEnd===6253));
  assert.equal(plan.assessment!.diagnostics!.path.endpoint,other.endpoint);
  assert.equal(plan.assessment!.diagnostics!.state,'partial');
  assert.equal(plan.state,'BLOCKED_EVIDENCE');assert.deepEqual(plan.reasons,['PATH_SPATIAL_ASSOCIATION_UNPROVEN']);
  assert.equal(plan.observedProblem,null);assert.equal(plan.subject,null);assert.deepEqual(plan.previews,[]);
  assert.ok(plan.assessment!.findings.every(f=>f.state==='UNSUPPORTED'&&f.causation==='unverified'&&!f.suggestedInvestigation.executable));
  assert.notEqual(r.binding!.historicalTimingPathId,'report-66bffe769fccf4be:path:126');
  assert.equal(plan.causation,'unverified');
});
for(const [label,input] of [
  ['unknown capture',{...selection,captureId:'other'}],['wrong manifest',{...selection,manifestSha256:'0'.repeat(64)}],
  ['unknown report',{...selection,reportId:'other'}],['unknown path',{...selection,timingPathId:'other'}],
  ['native display ordinal',{...selection,timingPathId:226}],['caller slack',{...selection,slack:-.5332}],
  ['caller Tcl',{...selection,command:'report_checks'}],['caller approval',{...selection,approved:true}],
  ['missing manifest',{captureId:selection.captureId,reportId:selection.reportId,timingPathId:selection.timingPathId}],
  ['oversized path',{...selection,timingPathId:'x'.repeat(513)}],['control characters',{...selection,timingPathId:'x\0'}],
] as const)test(`saved preview refuses ${label}`,()=>{const r=request(input);assert.equal(r.status,'REJECTED');assert.equal(r.preview,undefined);assert.equal(r.binding,undefined);});
test('wrong owner and missing complementary saved files confer no capture access',()=>{
  assert.equal(request(selection,records,'other-owner').status,'REJECTED');assert.equal(request(selection,records.slice(0,2)).status,'REJECTED');
});
for(const [label,mutate] of [
  ['changed path',(r:typeof timing)=>{r.report.metrics.timing_paths!.find(p=>p.id===selected.id)!.slack='0ns';}],
  ['ambiguous path',(r:typeof timing)=>{r.report.metrics.timing_paths!.push(structuredClone(selected));}],
  ['wrong artifact',(r:typeof timing)=>{r.artifactChecksum='0'.repeat(64);}],
  ['different engineering context',(r:typeof timing)=>{r.context.runId='other';}],
  ['historical context alias',(r:typeof timing)=>{r.report.captureProvenance!.sourceContext.ownerId='local-developer';}],
  ['changed source range',(r:typeof timing)=>{r.report.metrics.timing_paths!.find(p=>p.id===selected.id)!.provenance!.sourceLineStart++;}],
  ['wrong parser',(r:typeof timing)=>{r.report.parserVersion='unvalidated';}],
  ['unsupported path',(r:typeof timing)=>{r.report.metrics.timing_paths!.find(p=>p.id===selected.id)!.pathType='Hold';}],
] as const)test(`saved preview rejects ${label} without modifying original evidence`,()=>{
  const changed=structuredClone(timing);mutate(changed);const data=records.map(r=>r===timing?changed:r);
  const result=request(selection,data);assert.notEqual(result.status,'RESOLVED');assert.equal(result.preview,undefined);
  assert.equal(selected.provenance!.canonicalSlack!.value,-.5332);assert.equal(selected.provenance!.sourceLineStart,27957);
});
test('authenticated HTTP boundary uses owner-scoped storage, supports real preview and refuses untrusted input',async t=>{
  const app=express();installSecurity(app,readSecurityConfig({AUTH_MODE:'firebase',FIREBASE_PROJECT_ID:'synthetic-auth-project'}),async token=>{
    if(token==='allowed')return {uid:'local-developer',chipscope:true};if(token==='other')return {uid:'other-owner',chipscope:true};throw Error('invalid');
  });installReportRoutes(app,service,adapter);app.use(apiErrorHandler);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise<void>(r=>{server.close(()=>r());server.closeAllConnections();}));
  const origin=`http://127.0.0.1:${(server.address() as any).port}`;
  const post=(body:unknown,token?:string,extra={})=>fetch(origin+'/api/reports/investigation-preview',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...extra},body:JSON.stringify(body)});
  assert.equal((await post(selection)).status,401);assert.equal((await post(selection,'other')).status,404);
  assert.equal((await post(selection,'allowed',{Origin:'https://untrusted.invalid'})).status,403);
  assert.equal((await post({...selection,slack:0},'allowed')).status,400);
  assert.equal((await post({...selection,captureId:'unknown'},'allowed')).status,404);
  const good=await post(selection,'allowed');assert.equal(good.status,200);assert.equal((await good.json()).preview.previews[0].hypothesisState,'INCONCLUSIVE');
  assert.equal((await post({padding:'x'.repeat(2*1024*1024)},'allowed')).status,413);
  assert.deepEqual(await service.list('local-developer',100),records);
});
test('unconfigured preview and repository failure disclose no server paths or fabricated results',async t=>{
  for(const configured of [false,true]){
    const app=express();installSecurity(app,readSecurityConfig({AUTH_MODE:'local'}));
    const failing={list:async()=>{throw Error('secret backend path C:/private');}} as unknown as ReportIngestionService;
    installReportRoutes(app,failing,configured?adapter:undefined);app.use(apiErrorHandler);
    const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise<void>(r=>{server.close(()=>r());server.closeAllConnections();}));
    const response=await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/reports/investigation-preview`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(selection)});
    assert.equal(response.status,409);const body=await response.json();assert.equal(body.preview,undefined);assert.equal(body.binding,undefined);assert.doesNotMatch(JSON.stringify(body),/secret|private/);
    assert.equal(body.status,configured?'REJECTED':'UNSUPPORTED');
  }
});
