import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryReportRepository, ReportIngestionService } from '../server/ingestion';
import { correlateReports } from '../src/lib/correlation';
import { buildGraph, buildTwin, createRun, parseMemory } from '../src/lib/engineering';

const context = { projectId: 'project-a', workspaceId: 'workspace-a', design: 'demo', runId: 'run-a', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' };
const runContext = { design: 'demo', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' };
const source = 'Report: setup\nDesign: demo\nWNS = -0.1ns';
const service = () => new ReportIngestionService(new InMemoryReportRepository(), () => '2026-09-23T00:00:00.000Z');

test('synthetic Batch-04 identity is order-independent, context-scoped, and round-trips without raw content', async () => {
  const firstService = service(), secondService = service();
  const a = await firstService.ingest('owner-a', 'first.rpt', source, context);
  const b = await firstService.ingest('owner-a', 'second.rpt', source, { ...context, runId: 'run-b' });
  const reverseB = await secondService.ingest('owner-a', 'second.rpt', source, { ...context, runId: 'run-b' });
  const reverseA = await secondService.ingest('owner-a', 'first.rpt', source, context);
  assert.equal(a.record.checksum, b.record.checksum);
  assert.notEqual(a.record.identityChecksum, b.record.identityChecksum);
  assert.deepEqual([a.record.identityChecksum, b.record.identityChecksum].sort(), [reverseA.record.identityChecksum, reverseB.record.identityChecksum].sort());
  assert.equal((await firstService.ingest('owner-a', 'renamed.rpt', source, context)).duplicate, true);
  assert.equal((await firstService.ingest('owner-b', 'first.rpt', source, context)).duplicate, false);
  const run = createRun([a.record.report], runContext, 'run-a', 'synthetic', '2026-09-23T00:00:00.000Z');
  const restored = parseMemory(JSON.stringify({ schemaVersion: 1, runs: [run], actions: [], outcomes: [] })).runs[0];
  assert.deepEqual(restored.reports[0].ingestionIdentity, a.record.report.ingestionIdentity);
  assert.equal(JSON.stringify(restored).includes(source), false);
  assert.equal(buildTwin(restored).metrics.find(item => item.metric === 'wns')?.value, -0.1);
  const graph = buildGraph(restored);
  assert.ok(graph.nodes.some(node => node.type === 'report' && String(node.properties.ingestionIdentity).includes(a.record.identityChecksum)));
});

test('synthetic Batch-04 correlation refuses cross-run/scenario rollup and preserves same-context conflict', async () => {
  const ingest = service();
  const sameA = (await ingest.ingest('owner-a', 'a.rpt', source, context)).record.report;
  const sameConflict = (await ingest.ingest('owner-a', 'b.rpt', source.replace('-0.1', '-0.2'), context)).record.report;
  const scenario = (await ingest.ingest('owner-a', 'c.rpt', source, { ...context, scenario: 'scan-ss' })).record.report;
  const conflicting = correlateReports([sameA, sameConflict]);
  assert.equal(conflicting.metrics.wns, 'N/A');
  assert.ok(conflicting.metrics.parser_logs?.some(log => log.includes('Conflicting')));
  const separated = correlateReports([sameA, scenario]);
  assert.equal(separated.metrics.wns, 'N/A');
  assert.ok(separated.metrics.parser_logs?.some(log => log.includes('Excluded automatic aggregation')));
});
