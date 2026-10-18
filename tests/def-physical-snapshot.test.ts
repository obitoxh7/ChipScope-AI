import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import express from 'express';
import { once } from 'node:events';
import { parseDefDieGeometry,validatePhysicalSnapshot } from '../src/lib/defPhysicalSnapshot';
import { physicalSnapshot,installPhysicalSnapshotRoute } from '../server/physicalSnapshot';
import { build6Capture } from './support/build6Capture';
import { ReportIngestionService,InMemoryReportRepository } from '../server/ingestion';
import { installSecurity,readSecurityConfig,apiErrorHandler } from '../server/security';

const fixture=await build6Capture(),selection={captureId:fixture.report.captureProvenance!.captureId,manifestSha256:fixture.report.captureProvenance!.manifestSha256};
test('genuine die geometry retains DBU, microns and exact source lines without changing saved reports',()=>{
  const before=structuredClone(fixture.records),g=parseDefDieGeometry(readFileSync('tests/fixtures/real-eda/openroad-phase2-placement.def','utf8'));
  assert.equal(g.state,'AVAILABLE');assert.equal(g.dbuPerMicron,1000);assert.equal(g.unitsLine,5);assert.deepEqual(g.die,{bboxDbu:[0,0,510555,510555],bboxMicrons:[0,0,510.555,510.555],sourceLine:6});
  const snapshot=physicalSnapshot('local-developer',selection,fixture.records);assert.deepEqual(validatePhysicalSnapshot(snapshot,fixture.reports),snapshot);assert.deepEqual(fixture.records,before);assert.equal(fixture.reports.find(r=>r.spatialEvidence?.kind==='placement')!.spatialEvidence!.evidence.state,'observed');
});
test('missing, malformed, duplicate, polygonal and invalid-unit geometry never becomes a die/core substitute',()=>{
  for(const [text,state]of [['','UNAVAILABLE'],['UNITS DISTANCE MICRONS 1000 ;','UNAVAILABLE'],['UNITS DISTANCE MICRONS 0 ;\nDIEAREA (0 0) (1 1) ;','REJECTED'],['UNITS DISTANCE MICRONS 1000 ;\nDIEAREA (0 0) (1 0) ;','REJECTED'],['UNITS DISTANCE MICRONS 1000 ;\nDIEAREA (0 0) (1 1) (2 2) ;','UNSUPPORTED'],['UNITS DISTANCE MICRONS 1000 ;\nDIEAREA bad ;','UNSUPPORTED'],['UNITS DISTANCE MICRONS 1000 ;\nDIEAREA (0 0) (1 1) ;\nDIEAREA (0 0) (2 2) ;','REJECTED']] as const){const g=parseDefDieGeometry(text);assert.equal(g.state,state);assert.equal(g.die,null);assert.ok(g.reasons.length);}
  const g=parseDefDieGeometry('UNITS DISTANCE MICRONS 2000 ;\nDIEAREA (-2000 -4000) (4000 6000) ;');assert.deepEqual(g.die!.bboxMicrons,[-1,-2,2,3]);
});
test('physical snapshot refuses other owners, captures, hashes, extra arguments and missing saved evidence',()=>{
  assert.throws(()=>physicalSnapshot('other',selection,fixture.records));
  for(const input of [{...selection,captureId:'other'},{...selection,manifestSha256:'0'.repeat(64)},{...selection,path:'private'}])assert.throws(()=>physicalSnapshot('local-developer',input,fixture.records));
  assert.throws(()=>physicalSnapshot('local-developer',selection,fixture.records.slice(1)));
  const source=structuredClone(fixture.records);source[0].artifactChecksum='0'.repeat(64);assert.throws(()=>physicalSnapshot('local-developer',selection,source));
  const good=physicalSnapshot('local-developer',selection,fixture.records);
  for(const mode of ['capture','hash','context','coordinate'] as const){const bad=structuredClone(good);if(mode==='capture')bad.binding.captureId='other';if(mode==='hash')bad.binding.placementArtifactSha256='0'.repeat(64);if(mode==='context')bad.binding.contextIdentity='other';if(mode==='coordinate')bad.geometry.die!.bboxMicrons[2]++;assert.throws(()=>validatePhysicalSnapshot(bad,fixture.reports));}
});
test('additive physical endpoint is authenticated and accepts only source-bound selection parameters',async t=>{
  const repo=new InMemoryReportRepository();for(const r of fixture.records)await repo.put(r);const app=express();installSecurity(app,readSecurityConfig({AUTH_MODE:'local'}));installPhysicalSnapshotRoute(app,new ReportIngestionService(repo),true);app.use(apiErrorHandler);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise<void>(r=>{server.close(()=>r());server.closeAllConnections();}));const url=`http://127.0.0.1:${(server.address() as any).port}/api/reports/physical-snapshot?${new URLSearchParams(selection)}`;
  const r=await fetch(url);assert.equal(r.status,200);assert.equal((await r.json()).geometry.state,'AVAILABLE');assert.equal((await fetch(url,{headers:{Origin:'https://untrusted.invalid'}})).status,403);assert.equal((await fetch(url+'&extra=1')).status,409);
});
