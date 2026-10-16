import assert from 'node:assert/strict';
import test from 'node:test';
import { EdaBroker, type EdaAdapter, type ExecutionRequest } from '../server/edaBroker';

const request: ExecutionRequest = { ownerId: 'engineer-a', runId: 'run-1', workspaceId: 'approved-workspace', tool: 'primetime', operation: 'report_timing', approved: true, parameters: { scenario: 'ss' } };
test('broker blocks unapproved/arbitrary operations and is truthful without adapters', async () => {
  const broker = new EdaBroker();
  assert.equal((await broker.execute({ ...request, approved: false })).state, 'blocked');
  assert.equal((await broker.execute({ ...request, operation: 'exec' })).state, 'blocked');
  const unavailable = await broker.execute(request);
  assert.equal(unavailable.state, 'unavailable');
  assert.equal(unavailable.exitCode, null);
  assert.match(unavailable.reason!, /No tool was executed/);
});
test('broker accepts only attributable adapter results', async () => {
  const adapter: EdaAdapter = { capability: async () => ({ tool: 'primetime', available: true, operations: ['report_timing'], version: 'fixture' }), execute: async () => ({ id: 'receipt-1', state: 'completed', tool: 'primetime', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:01.000Z', exitCode: 0, stdout: 'report', stderr: '', artifacts: ['report-1'] }) };
  const broker = new EdaBroker(new Map([['primetime', adapter]]));
  assert.equal((await broker.execute(request)).state, 'completed');
  const invalid = new EdaBroker(new Map([['primetime', { ...adapter, execute: async () => ({ ...(await adapter.execute(request)), artifacts: ['../escape'] }) }]]));
  assert.equal((await invalid.execute(request)).state, 'failed');
});

test('broker rejects malformed completed results and path-like workspace identities', async () => {
  const adapter: EdaAdapter = { capability: async () => ({ tool: 'primetime', available: true, operations: ['report_timing'] }), execute: async () => ({ id: '', state: 'completed', tool: 'primetime', startedAt: 'not-a-date', finishedAt: 'not-a-date', exitCode: 1, stdout: '', stderr: '', artifacts: [] }) };
  const broker = new EdaBroker(new Map([['primetime', adapter]]));
  assert.equal((await broker.execute(request)).state, 'failed');
  assert.equal((await broker.execute({ ...request, workspaceId: '..' })).state, 'blocked');
  assert.equal((await broker.execute({ ...request, parameters: { scenario: Number.NaN } as unknown as ExecutionRequest['parameters'] })).state, 'blocked');
});
