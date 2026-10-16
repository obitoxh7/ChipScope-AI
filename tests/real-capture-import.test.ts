import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { InMemoryReportRepository, MAX_INGEST_BYTES, ReportIngestionService } from '../server/ingestion';
import { installReportRoutes } from '../server/reportRoutes';
import { apiErrorHandler, installSecurity, readSecurityConfig } from '../server/security';
import { RegisteredReportCapture } from '../server/registeredReportCapture';
import { LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';
import { MAX_REPORT_REQUEST_BYTES } from '../src/lib/reportUploadLimits';
import { readFileSync } from 'node:fs';
import { importedSpatialEvidence } from '../src/lib/importedSpatialEvidence';
import type { ParsedReport } from '../src/types';

test('report-only JSON envelope has bounded escaping headroom; ordinary APIs retain their limit and authentication', async t => {
  const app = express();
  installSecurity(app, { ...readSecurityConfig({ AUTH_MODE: 'local' }), bodyLimit: '2kb' });
  // A small service substitute isolates middleware sizing, without pretending
  // this synthetic payload is engineering evidence. Genuine acceptance uses the real service.
  app.post('/api/reports/ingest', (req, res) => res.json({ owner: res.locals.uid, bytes: Buffer.byteLength(req.body.content) }));
  app.post('/api/other', (_req, res) => res.json({})); app.use(apiErrorHandler);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  const body = JSON.stringify({ content: '\n'.repeat(MAX_INGEST_BYTES) });
  assert.ok(Buffer.byteLength(body) < MAX_REPORT_REQUEST_BYTES);
  const accepted = await fetch(url + '/api/reports/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  assert.equal(accepted.status, 200); assert.deepEqual(await accepted.json(), { owner: 'local-developer', bytes: MAX_INGEST_BYTES });
  assert.equal((await fetch(url + '/api/other', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'x'.repeat(3000) }) })).status, 413);
  assert.equal((await fetch(url + '/api/reports/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await fetch(url + '/api/reports/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://invalid.example' }, body: '{}' })).status, 403);
});

test('file limit and malformed formats remain enforced independently of the JSON envelope', async () => {
  const service = new ReportIngestionService(new InMemoryReportRepository());
  assert.equal(MAX_INGEST_BYTES, 10 * 1024 * 1024);
  await assert.rejects(service.ingest('owner', 'big.rpt', 'x'.repeat(MAX_INGEST_BYTES + 1)), /limit/);
  await assert.rejects(service.ingest('owner', 'bad.rpt', 'setup\0'), /Binary/);
  await assert.rejects(service.ingest('owner', '../bad.def', 'DEF'), /unsafe/);
  await assert.rejects(service.ingest('owner', 'bad.odb', 'ODB'), /Unsupported/);
  assert.equal((await service.list('owner')).length, 0);
});

test('registered geometry gets the existing owner/workspace grant and preserves historical context; altered bytes and scope fail', async () => {
  const source = new RegisteredReportCapture(LOCAL_PHASE4_REGISTRATION);
  const file = 'openroad-phase2-congestion.rpt';
  const content = readFileSync('tests/fixtures/real-eda/' + file, 'utf8');
  const service = new ReportIngestionService(new InMemoryReportRepository(), undefined, source);
  const { record } = await service.ingest('local-developer', file, content);
  assert.equal(record.context.workspaceId, 'chipscopeai-local');
  assert.equal(record.report.ingestionIdentity?.ownerId, 'local-developer');
  assert.equal(record.report.captureProvenance?.sourceContext.ownerId, 'laptop-9mbrioq2\\sai naveen');
  assert.equal(record.report.spatialEvidence?.kind, 'congestion');
  assert.equal(record.report.content, '');
  assert.equal((await service.list('other-owner')).length, 0);
  await assert.rejects(service.ingest('local-developer', file, content + '\n'), /checksum/);
  await assert.rejects(service.ingest('local-developer', file, content, { runId: 'other-run' }), /conflicts/);
  const other = await service.ingest('other-owner', file, content);
  assert.equal(other.record.report.captureProvenance, undefined, 'No principal alias or JSON grant');
  assert.equal(other.record.report.spatialEvidence, undefined);
  assert.equal(source.resolve('local-developer', 'arbitrary.rpt', 'Report: setup', {}), undefined);
  const report = { ...record.report, content };
  assert.equal(importedSpatialEvidence([report])?.hotspots.length, record.report.spatialEvidence?.kind === 'congestion' ? record.report.spatialEvidence.evidence.hotspots.length : -1);
  assert.throws(() => importedSpatialEvidence([report, { ...report, id: 'unbound', captureProvenance: undefined }]), /Mixed/);
  const changed = structuredClone(report);
  changed.captureProvenance!.sourceContext.runId = 'other-run';
  assert.throws(() => importedSpatialEvidence([report, changed]), /Mixed/);
  const wrongArtifact = structuredClone(report); wrongArtifact.ingestionIdentity!.artifactChecksum = '0'.repeat(64);
  assert.throws(() => importedSpatialEvidence([wrongArtifact]), /artifact binding/);
  const wrongSpatial = structuredClone(report);
  if (wrongSpatial.spatialEvidence) wrongSpatial.spatialEvidence.evidence.context.values.runId.value = 'other-run';
  assert.throws(() => importedSpatialEvidence([wrongSpatial]), /Spatial source context/);
});
