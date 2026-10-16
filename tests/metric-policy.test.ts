import assert from 'node:assert/strict';
import test from 'node:test';
import { METRIC_DEFINITIONS } from '../src/lib/evidenceContract';
import { correlateReports } from '../src/lib/correlation';
import { buildTwin, createRun, parseMemory } from '../src/lib/engineering';
import { parseReportLocally } from '../src/lib/parser';
import { createHash } from 'node:crypto';
import { canonicalIngestionContextIdentity } from '../src/lib/ingestionIdentity';

const header = (domain: string) => `Report: ${domain}\nDesign: policy-core\nRun: r1\nStage: route\nCorner: ss\nMode: func\nScenario: func-ss\n`;
const context = { design: 'policy-core', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' };
const ingestionContext = { projectId: 'synthetic-project', workspaceId: 'synthetic-workspace', ...context, runId: 'r1' };
const report = (domain: string, lines: string[]) => {
  const parsed = parseReportLocally(header(domain) + lines.join('\n'), `synthetic-${domain}.rpt`);
  const engineeringIdentity = createHash('sha256').update(`${parsed.id}:${domain}`).digest('hex');
  const contextIdentity = canonicalIngestionContextIdentity('synthetic-owner', ingestionContext);
  return { ...parsed, id: `report-${engineeringIdentity.slice(0, 24)}`, ingestionIdentity: { schemaVersion: 1 as const, artifactChecksum: createHash('sha256').update(parsed.content).digest('hex'), engineeringIdentity, ownerId: 'synthetic-owner', context: ingestionContext, contextIdentity, contextBinding: contextIdentity, eventId: `ingest-${engineeringIdentity.slice(0, 24)}` } };
};

test('synthetic fixtures exercise every current metric registry entry through parser, twin, and correlation', () => {
  const reports = [
    report('setup', ['Units: ps', 'WNS = -1e2ps', 'TNS = -2e2ps', 'Violating paths = 2', 'Transition violations = 3', 'Capacitance violations = 4', 'Max fanout = 5', 'Clock skew = 10ps', 'Clock latency = 20ps', 'Clock buffers = 6']),
    report('hold', ['Units: ns', 'WHS = -0.1ns', 'THS = -0.2ns', 'Violating paths = 7']),
    report('power', ['Total power = 1W', 'Dynamic power = 2mW', 'Leakage power = 3uW']),
    report('area', ['Core area = 1mm2', 'Cell area = 2um2', 'Cell count = 8', 'Macro count = 9', 'Utilization = 60%', 'Density = 61%']),
    report('congestion', ['Total overflow (max) = 4%', 'Total overflow (average) = 1%', 'Routing congestion = 2%']),
    report('ir', ['Worst IR Drop = 0.01V']), report('drc', ['Total DRC violations = 10']),
  ];
  const observed = new Set(reports.flatMap(item => item.observations || []).map(item => item.metric));
  assert.deepEqual([...observed].sort(), Object.keys(METRIC_DEFINITIONS).sort());
  const run = createRun(reports, context, 'memory-r1', 'synthetic policy', '2026-09-23T00:00:00.000Z');
  const restored = parseMemory(JSON.stringify({ schemaVersion: 1, runs: [run], actions: [], outcomes: [] })).runs[0];
  assert.deepEqual(JSON.parse(JSON.stringify(restored.reports)), JSON.parse(JSON.stringify(run.reports)));
  const twin = buildTwin(restored);
  assert.equal(twin.metrics.find(item => item.metric === 'wns')?.value, -0.1);
  assert.equal(twin.metrics.find(item => item.metric === 'total_power')?.value, 1000);
  assert.equal(twin.metrics.find(item => item.metric === 'placement_density')?.value, 61);
  assert.equal(twin.metrics.find(item => item.metric === 'routing_overflow')?.evidence[0]?.quantity, 'routing_overflow_percent');
  const snapshot = correlateReports(reports);
  assert.equal(snapshot.metrics.wns, '-0.100ns');
  assert.equal(snapshot.metrics.total_power, '1000mW');
  assert.equal(snapshot.metrics.routing_overflow, '1%');
});

test('same-context conflicts, unsupported units, and distinct setup/hold counts remain truthful', () => {
  const setup = report('setup', ['WNS = -0.1ns', 'Violating paths = 2']);
  const conflict = report('setup', ['WNS = -0.2ns']);
  const hold = report('hold', ['WHS = -0.1ns', 'Violating paths = 3']);
  const badPower = report('power', ['Total power = 1ns']);
  assert.equal(badPower.observations?.length, 0);
  assert.equal(badPower.metricIssues?.[0]?.state, 'rejected');
  // The invalid scalar is excluded; its explicit rejection does not poison
  // unrelated valid observations in the same report batch.
  const run = createRun([setup, conflict, hold, badPower], context, 'memory-r2', 'conflict', '2026-09-23T00:00:00.000Z');
  const twin = buildTwin(run);
  assert.equal(twin.metrics.find(item => item.metric === 'wns')?.state, 'conflicting');
  assert.equal(twin.metrics.find(item => item.metric === 'setup_violations')?.value, 2);
  assert.equal(twin.metrics.find(item => item.metric === 'hold_violations')?.value, 3);
  assert.equal(twin.metrics.some(item => item.metric === 'total_power'), false);
});
