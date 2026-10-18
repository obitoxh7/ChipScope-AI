import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { createHmac, randomUUID } from 'node:crypto';
import express from 'express';
import { once } from 'node:events';
import { build6Capture } from './support/build6Capture';
import { InvestigationStore, InvestigationStorageError, investigationRecordId, MAX_INVESTIGATION_RECORD_BYTES } from '../server/investigationStore';
import { InvestigationMemoryService, installInvestigationRoutes } from '../server/investigationMemory';
import { ReportIngestionService, InMemoryReportRepository } from '../server/ingestion';
import { Phase5HypothesisEvidence } from '../server/phase5Evidence';
import { installSecurity, readSecurityConfig, apiErrorHandler } from '../server/security';
import type { InvestigationRecord } from '../src/lib/engineering/investigationMemory';

const fixture=await build6Capture(),repo=new InMemoryReportRepository();for(const r of fixture.records)await repo.put(r);
const reports=new ReportIngestionService(repo),previews=new Phase5HypothesisEvidence(),selection=fixture.investigate(27957).selection;
const root=resolve('.verification/build6-20261018/memory-tests');fs.mkdirSync(root,{recursive:true});
function setup(){const dir=join(root,randomUUID()),store=new InvestigationStore(dir),service=new InvestigationMemoryService(reports,previews,()=>store,()=> '2026-10-18T12:00:00.000Z');return {dir,store,service};}
let valid:InvestigationRecord;
test('real investigations save idempotently with stable timestamp and survive service/store recreation',async()=>{
  const f=setup(),a=await f.service.save('local-developer',selection),again=await f.service.save('local-developer',selection);valid=a.record;
  assert.equal(a.duplicate,false);assert.equal(again.duplicate,true);assert.deepEqual(again.record,a.record);assert.equal(a.record.path.slackNs,-.5332);assert.equal(a.record.validatedOutcome,null);
  const restarted=new InvestigationMemoryService(reports,previews,()=>new InvestigationStore(f.dir));assert.deepEqual(restarted.list('local-developer'),[a.record]);
  const b=await f.service.save('local-developer',fixture.investigate(6059).selection);assert.equal(b.record.result.code,'BLOCKED_EVIDENCE');assert.equal(b.record.path.slackNs,-1.3749);assert.deepEqual(b.record.result.preview!.reasons,['PATH_SPATIAL_ASSOCIATION_UNPROVEN']);
  assert.equal(restarted.list('local-developer').length,2);assert.equal(restarted.list('other-owner').length,0);assert.equal(restarted.list('local-developer','unrelated-capture').length,0);assert.equal(restarted.list('local-developer',selection.captureId,'0'.repeat(64)).length,0);
});
test('save accepts identifiers only and refuses other owners, captures, contexts, hashes and missing source records',async()=>{
  const f=setup();for(const input of [{...selection,captureId:'other'},{...selection,manifestSha256:'0'.repeat(64)},{...selection,verdict:'SUPPORTED'},{...selection,runId:'other'},{...selection,corner:'ff'},{...selection,mode:'other'}])await assert.rejects(f.service.save('local-developer',input));
  await assert.rejects(f.service.save('other-owner',selection));
  const empty=new InvestigationMemoryService(new ReportIngestionService(new InMemoryReportRepository()),previews,()=>f.store);await assert.rejects(empty.save('local-developer',selection));
  const changed=new InMemoryReportRepository();for(const r of structuredClone(fixture.records)){if(r.report.id===selection.reportId)r.artifactChecksum='0'.repeat(64);await changed.put(r);}
  await assert.rejects(new InvestigationMemoryService(new ReportIngestionService(changed),previews,()=>f.store).save('local-developer',selection));assert.deepEqual(f.service.list('local-developer'),[]);
});
test('historical algorithm versions have distinct immutable identities and remain readable',()=>{
  const f=setup();f.store.put(valid);const revision=structuredClone(valid);revision.algorithms.graph='CAPTURE_EVIDENCE_GRAPH_V2';const {id,createdAt,...material}=revision;revision.id=investigationRecordId(material);assert.notEqual(revision.id,valid.id);f.store.put(revision);assert.equal(new InvestigationStore(f.dir).list('local-developer').length,2);assert.equal(f.store.list('local-developer').find(r=>r.id===valid.id)!.algorithms.graph,'CAPTURE_EVIDENCE_GRAPH_V1');
});
for(const attack of ['payload','schema','key-loss','key-change','pending','cross-owner','oversized'] as const)test(`persistent memory refuses ${attack} without repair or empty success`,()=>{
  const f=setup();f.store.put(valid);const owner=fs.readdirSync(f.dir).find(n=>n!=='integrity.key')!,partition=join(f.dir,owner),file=join(partition,valid.id+'.json');
  if(attack==='payload'){const e=JSON.parse(fs.readFileSync(file,'utf8'));e.payload+=' ';fs.writeFileSync(file,JSON.stringify(e));}
  if(attack==='schema'){const e=JSON.parse(fs.readFileSync(file,'utf8')),record=JSON.parse(e.payload);record.schemaVersion=99;e.payload=JSON.stringify(record);e.mac=createHmac('sha256',fs.readFileSync(join(f.dir,'integrity.key'))).update(e.payload).digest('hex');fs.writeFileSync(file,JSON.stringify(e));}
  if(attack==='key-loss'){fs.renameSync(join(f.dir,'integrity.key'),join(f.dir,'lost-test-key'));assert.throws(()=>new InvestigationStore(f.dir),InvestigationStorageError);}
  if(attack==='key-change')fs.writeFileSync(join(f.dir,'integrity.key'),Buffer.alloc(32));
  if(attack==='pending')fs.writeFileSync(join(partition,'interrupted.pending'),'incomplete');
  if(attack==='cross-owner'){const e=JSON.parse(fs.readFileSync(file,'utf8')),record=JSON.parse(e.payload);record.ownerId='other';e.payload=JSON.stringify(record);e.mac=createHmac('sha256',fs.readFileSync(join(f.dir,'integrity.key'))).update(e.payload).digest('hex');fs.writeFileSync(file,JSON.stringify(e));}
  if(attack==='oversized')fs.writeFileSync(file,Buffer.alloc(MAX_INVESTIGATION_RECORD_BYTES+1));
  assert.throws(()=>f.store.list('local-developer'),InvestigationStorageError);assert.ok(fs.existsSync(file));
});
test('failed atomic commit is visible and leaves subsequent reads fail closed',()=>{
  const f=setup(),replacement=mock.method(fs,'renameSync',()=>{throw Error('Simulated filesystem failure');});
  try{assert.throws(()=>f.store.put(valid),InvestigationStorageError);}finally{replacement.mock.restore();}
  assert.throws(()=>f.store.list('local-developer'),InvestigationStorageError);
});
test('authenticated HTTP API saves genuine results, rejects injected facts and foreign origins, and filters capture history',async t=>{
  const f=setup(),app=express();installSecurity(app,readSecurityConfig({AUTH_MODE:'local'}));installInvestigationRoutes(app,f.service);app.use(apiErrorHandler);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise<void>(r=>{server.close(()=>r());server.closeAllConnections();}));const url=`http://127.0.0.1:${(server.address() as any).port}`;
  const post=(body:unknown,origin?:string)=>fetch(url+'/api/investigations',{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});
  assert.equal((await post(selection)).status,201);assert.equal((await post(selection)).status,200);assert.equal((await post({...selection,result:{code:'SUPPORTED'}})).status,409);assert.equal((await post(selection,'https://untrusted.invalid')).status,403);
  const list=await(await fetch(url+'/api/investigations')).json();assert.equal(list.records.length,1);assert.equal(list.records[0].ownerId,'local-developer');assert.equal((await(await fetch(url+'/api/investigations?captureId=other')).json()).records.length,0);assert.equal((await fetch(url+'/api/investigations?manifestSha256=invalid')).status,400);
});
