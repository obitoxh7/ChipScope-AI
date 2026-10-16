import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryReportRepository, MAX_INGEST_BYTES, ReportIngestionService } from '../server/ingestion';

test('server ingestion parses authoritatively, retains provenance, and never stores raw content', async () => {
  const service = new ReportIngestionService(new InMemoryReportRepository(), () => '2026-09-23T00:00:00.000Z');
  const source = 'Report: timing\nDesign: demo\nWNS = -0.125\nTNS = -2.5';
  const first = await service.ingest('engineer-a', 'timing.rpt', source);
  assert.equal(first.duplicate, false);
  assert.equal(first.record.report.content, '');
  assert.equal(first.record.report.metrics.wns, '-0.125ns');
  assert.equal(first.record.report.observations?.[0]?.source.fileName, 'timing.rpt');
  assert.equal(first.record.report.ingestionIdentity?.artifactChecksum, first.record.checksum);
  assert.equal(first.record.report.ingestionIdentity?.eventId, first.record.id);
  assert.equal(first.record.report.ingestionIdentity?.context.runId, undefined);
  assert.equal(JSON.stringify(first.record).includes(source), false, 'raw report text must not leak through identity metadata');
  const duplicate = await service.ingest('engineer-a', 'timing.rpt', source);
  assert.equal(duplicate.duplicate, true);
  assert.equal((await service.list('engineer-b')).length, 0);
  assert.equal((await service.list('engineer-a')).length, 1);
});

test('ingestion deduplicates only the same owner, report provenance, and asserted context', async () => {
  const service = new ReportIngestionService(new InMemoryReportRepository(), () => '2026-09-23T00:00:00.000Z');
  const source = 'Report: timing\nDesign: demo\nWNS = -0.1';
  const base = { projectId: 'project-a', design: 'demo', runId: 'run-a', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' };
  const first = await service.ingest('engineer-a', 'timing.rpt', source, base);
  assert.equal((await service.ingest('engineer-a', 'timing.rpt', source, base)).duplicate, true);
  assert.equal((await service.ingest('engineer-a', 'renamed.rpt', source, base)).duplicate, true, 'filename is provenance, not engineering identity');
  assert.equal((await service.ingest('engineer-a', 'timing.rpt', source, { ...base, runId: 'run-b' })).duplicate, false);
  assert.equal((await service.ingest('engineer-a', 'timing.rpt', source, { ...base, corner: 'ff' })).duplicate, false);
  assert.equal((await service.ingest('engineer-a', 'timing.rpt', source, { ...base, mode: 'test' })).duplicate, false);
  assert.equal((await service.ingest('engineer-a', 'timing.rpt', source, { ...base, scenario: 'scan-ss' })).duplicate, false);
  assert.equal((await service.ingest('engineer-b', 'timing.rpt', source, base)).duplicate, false);
  assert.notEqual(first.record.identityChecksum, first.record.checksum);
  assert.equal(first.record.report.ingestionIdentity?.context.projectId, 'project-a');
});

test('server ingestion rejects unsafe filenames, oversized and binary reports before parsing', async () => {
  const service = new ReportIngestionService(new InMemoryReportRepository());
  await assert.rejects(() => service.ingest('engineer-a', '../secrets.rpt', 'Report: timing'), /unsafe/);
  await assert.rejects(() => service.ingest('engineer-a', 'report.exe', 'Report: timing'), /Unsupported/);
  await assert.rejects(() => service.ingest('engineer-a', 'big.rpt', 'a'.repeat(MAX_INGEST_BYTES + 1)), /limit/);
  await assert.rejects(() => service.ingest('engineer-a', 'binary.rpt', 'Report: timing\u0000'), /Binary/);
});
