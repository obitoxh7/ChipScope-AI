import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGraph, buildTwin, compareRuns, createRun, deriveDecisions, executeAction, proposeAction, validateOutcome } from '../src/lib/engineering';
import type { ParsedReport } from '../src/types';

const report = (wns: string, id: string): ParsedReport => ({ id, fileName: `${id}.rpt`, type: 'setup', content: '', designName: 'demo', runId: 'synthetic-run', scenario: 'func-ss', corner: 'ss', mode: 'func', stage: 'route', status: 'parsed', parserVersion: 'synthetic-fixture-v1', evidenceSchemaVersion: 1, metrics: { wns, tns: 'N/A', violating_paths: 'N/A', congestion: 'N/A', ir_drop: 'N/A', drc_count: 'N/A', health_score: 0 }, observations: [{ schemaVersion: 1, metric: 'wns', quantity: 'time', value: Number(wns), unit: 'ns', original: { value: Number(wns), unit: 'ns' }, state: 'observed', kind: 'OBSERVED_FACT', source: { fileName: `${id}.rpt`, line: 2, text: `WNS=${wns}`, domain: 'setup', method: 'synthetic-fixture', parserVersion: 'synthetic-fixture-v1' } }] });

test('evidence twin and graph preserve observed metrics and mark missing domains unknown', () => {
  const run = createRun([report('-0.2', 'before')], { design: 'demo', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' }, 'r1', 'before', '2026-01-01T00:00:00.000Z');
  const twin = buildTwin(run), graph = buildGraph(run);
  assert.equal(twin.signoff, 'not_evaluated');
  assert.equal(twin.metrics.find(metric => metric.metric === 'wns')?.state, 'known');
  assert.ok(twin.missingDomains.includes('ir'));
  assert.ok(graph.edges.some(edge => edge.relation === 'EXTRACTED_FROM'));
  assert.equal(deriveDecisions(twin)[0]?.expectedImpact, null);
});

test('comparison and workflow block unsupported execution and validation', async () => {
  const before = createRun([report('-0.2', 'before')], { design: 'demo', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' }, 'r1', 'before', '2026-01-01T00:00:00.000Z');
  const after = createRun([report('-0.1', 'after')], { design: 'demo', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' }, 'r2', 'after', '2026-01-02T00:00:00.000Z');
  // Hand-authored fixtures without a tenant/source envelope are intentionally
  // not comparable engineering runs.
  assert.equal(compareRuns(before, after).find(delta => delta.metric === 'wns')?.trend, 'unknown');
  const decision = deriveDecisions(buildTwin(before))[0]!;
  const blocked = await executeAction({ ...proposeAction(before, decision), state: 'approved' }, before);
  assert.equal(blocked.state, 'blocked');
  assert.throws(() => validateOutcome(blocked, before, after), /successful attributable tool execution/);
});
