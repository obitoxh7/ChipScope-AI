import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, linkSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FileReportRepository, ReportStorageError, MAX_STORED_REPORT_BYTES } from '../server/fileReportRepository';
import { ReportIngestionService } from '../server/ingestion';
import { selectSavedCapture } from '../src/lib/reportIngestionClient';

const root = resolve('.verification/real-ibex-persistence-20261010/software-fixtures');
let sequence = 0;
function fixture() { return new FileReportRepository(join(root, `case-${process.pid}-${sequence++}`)); }
const source = 'Report: timing\nDesign: demo\nWNS = -0.125\nTNS = -2.5';
async function populated() {
  const repo = fixture(), service = new ReportIngestionService(repo, () => '2026-10-10T00:00:00.000Z');
  const result = await service.ingest('owner-a', 'timing.rpt', source, { workspaceId: 'workspace-a', design: 'demo' });
  const directory = (repo as any).root as string;
  const ownerDir = readdirSync(directory).find(n => n !== 'integrity.key')!;
  const file = join(directory, ownerDir, readdirSync(join(directory, ownerDir))[0]);
  return { repo, service, result, directory, file };
}

test('complete records, exact identities, creation time and provenance survive repository/backend recreation', async () => {
  const f = await populated();
  const restarted = new ReportIngestionService(new FileReportRepository(f.directory));
  assert.deepEqual(await restarted.list('owner-a'), [f.result.record]);
  assert.deepEqual(await restarted.list('owner-b'), []);
  const duplicate = await restarted.ingest('owner-a', 'alias.rpt', source, f.result.record.context);
  assert.equal(duplicate.duplicate, true); assert.equal(duplicate.record.id, f.result.record.id);
  assert.equal(duplicate.record.createdAt, f.result.record.createdAt);
  assert.equal(duplicate.record.uploadProvenance.length, 2);
  assert.equal(duplicate.record.report.content, '');
});

test('authenticated owner and exact workspace are isolated, including path-like and colliding prefixes', async () => {
  const repo = fixture(), service = new ReportIngestionService(repo);
  for (const owner of ['owner', '../owner', 'Owner']) for (const workspaceId of ['w', '../w', 'W']) {
    await service.ingest(owner, 'timing.rpt', source, { workspaceId });
  }
  for (const owner of ['owner', '../owner', 'Owner']) {
    const records = await service.list(owner);
    assert.equal(records.length, 3); assert.ok(records.every(r => r.ownerId === owner));
    assert.equal(new Set(records.map(r => r.identityChecksum)).size, 3);
  }
});

for (const attack of ['malformed', 'tampered', 'wrong-owner', 'wrong-workspace', 'wrong-version', 'missing-mac', 'invalid-key'] as const) {
  test(`persistent ${attack} fails closed without reset, repair or empty-success fallback`, async () => {
    const f = await populated();
    if (attack === 'invalid-key') writeFileSync(join(f.directory, 'integrity.key'), 'lost');
    else if (attack === 'malformed') writeFileSync(f.file, '{');
    else {
      const envelope = JSON.parse(readFileSync(f.file, 'utf8'));
      if (attack === 'tampered') envelope.payload += ' ';
      if (attack === 'wrong-version') envelope.version = 2;
      if (attack === 'missing-mac') delete envelope.mac;
      if (attack === 'wrong-owner' || attack === 'wrong-workspace') {
        const record = JSON.parse(envelope.payload);
        if (attack === 'wrong-owner') record.ownerId = 'owner-b'; else record.context.workspaceId = 'workspace-b';
        envelope.payload = JSON.stringify(record);
        // A synthetic holder of the test key still cannot replace structural
        // owner/workspace bindings. Real clients never receive this key.
        envelope.mac = createHmac('sha256', readFileSync(join(f.directory, 'integrity.key'))).update(envelope.payload).digest('hex');
      }
      writeFileSync(f.file, JSON.stringify(envelope));
    }
    const damaged = readFileSync(attack === 'invalid-key' ? join(f.directory, 'integrity.key') : f.file);
    if (attack === 'invalid-key') assert.throws(() => new FileReportRepository(f.directory), ReportStorageError);
    else {
      await assert.rejects(f.service.list('owner-a'), ReportStorageError);
      await assert.rejects(f.repo.findByIdentity('owner-a', '0'.repeat(64)), ReportStorageError);
      await assert.rejects(f.service.ingest('owner-a', 'other.rpt', 'Report: timing\nWNS=-1'), ReportStorageError);
    }
    assert.deepEqual(readFileSync(attack === 'invalid-key' ? join(f.directory, 'integrity.key') : f.file), damaged);
  });
}

test('interrupted pending writes are withheld, not ignored or automatically cleaned', async () => {
  const f = await populated();
  const pending = f.file + '.pending'; writeFileSync(pending, 'incomplete');
  await assert.rejects(f.service.list('owner-a'), ReportStorageError);
  assert.equal(readFileSync(pending, 'utf8'), 'incomplete');
});

test('hard-linked records and oversized records are rejected before unbounded reads', async () => {
  const f = await populated(); linkSync(f.file, join(f.directory, 'external-link'));
  await assert.rejects(f.service.list('owner-a'), ReportStorageError);
  const g = await populated(); writeFileSync(g.file, Buffer.alloc(MAX_STORED_REPORT_BYTES + 1));
  await assert.rejects(g.service.list('owner-a'), ReportStorageError);
});

test('existing key loss is refused instead of silently regenerating authority', async () => {
  const f = await populated(); renameSync(join(f.directory, 'integrity.key'), join(f.directory, 'retained-original-key'));
  assert.throws(() => new FileReportRepository(f.directory), ReportStorageError);
  assert.equal(existsSync(join(f.directory, 'integrity.key')), false);
});

test('changing the key while a backend is running also withholds records', async () => {
  const f = await populated();
  writeFileSync(join(f.directory, 'integrity.key'), Buffer.alloc(32, 9));
  await assert.rejects(f.service.list('owner-a'), ReportStorageError);
});

test('oversized normalized records are refused before writing a pending or final record', async () => {
  const f = await populated(); const before = readdirSync(join(f.directory, readdirSync(f.directory).find(n=>n!=='integrity.key')!));
  const changed = structuredClone(f.result.record); changed.report.warnings = ['x'.repeat(MAX_STORED_REPORT_BYTES)];
  await assert.rejects(f.repo.put(changed), ReportStorageError);
  assert.deepEqual(readdirSync(join(f.directory, readdirSync(f.directory).find(n=>n!=='integrity.key')!)), before);
  assert.deepEqual(await f.service.list('owner-a'), [f.result.record]);
});

test('a complete single saved capture can be restored without including unrelated generic reports', () => {
  const base = { captureProvenance: { manifestSha256: 'm', artifacts: { timing: { file: 'timing.rpt' }, placement: { file: 'placement.def' }, congestion: { file: 'congestion.rpt' } } }, ingestionIdentity: { contextIdentity: 'workspace-a' } } as any;
  const reports = ['timing.rpt','placement.def','congestion.rpt'].map((fileName,index)=>({...base,id:String(index),fileName}));
  assert.deepEqual(selectSavedCapture([...reports,{id:'generic'} as any]), reports);
});

test('saved-capture selection refuses incomplete sets and distinct workspaces', () => {
  assert.throws(() => selectSavedCapture([]), /No saved/);
  const report = { id: 'one', fileName: 'timing.rpt', captureProvenance: { manifestSha256: 'm', artifacts: { timing: { file: 'timing.rpt' }, placement: { file: 'placement.def' }, congestion: { file: 'congestion.rpt' } } }, ingestionIdentity: { contextIdentity: 'workspace-a' } } as any;
  assert.throws(() => selectSavedCapture([report]), /incomplete/);
  assert.throws(() => selectSavedCapture([report, { ...report, ingestionIdentity: { contextIdentity: 'workspace-b' } }]), /Multiple/);
});
