import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReportLocally } from '../src/lib/parser';
import { addRun, buildTwin, createRun, emptyMemory, parseMemory, readMemory, writeMemory } from '../src/lib/engineering';

const context = { design: 'synthetic-core', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' };
const storage = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
};
const timing = (unit: 'ps' | 'ns' | 'us', value: string) => parseReportLocally([
  'Report: setup', 'Design: synthetic-core', 'Run: synthetic-run', 'Stage: route', 'Corner: ss', 'Mode: func', 'Scenario: func-ss', `Units: ${unit}`,
  `WNS = ${value}`, 'Startpoint: U1/CP', 'Endpoint: U2/D', 'Path Type: max', `slack (VIOLATED) ${value}`,
].join('\n'), `synthetic-${unit}.rpt`);

test('synthetic timing quantities normalize once through parser, memory, and twin', () => {
  const reports = [timing('ps', '-100ps'), timing('ns', '-0.1ns'), timing('us', '-0.0001us')];
  for (const [index, report] of reports.entries()) {
    assert.equal(report.metrics.wns, '-0.100ns');
    assert.equal(report.metrics.timing_paths?.[0]?.slack, '-0.100ns');
    const observation = report.observations?.find(item => item.metric === 'wns');
    assert.deepEqual({ value: observation?.value, unit: observation?.unit, quantity: observation?.quantity, originalUnit: observation?.original.unit }, { value: -0.1, unit: 'ns', quantity: 'time', originalUnit: ['ps', 'ns', 'us'][index] });
  }
  const run = createRun([reports[0]], context, 'timing-ps', 'synthetic ps', '2026-09-23T00:00:00.000Z');
  assert.equal(buildTwin(run).metrics.find(item => item.metric === 'wns')?.value, -0.1);
});

test('synthetic timing semantics prefer evidence over filename and preserve ambiguity', () => {
  const setup = parseReportLocally('Report: timing\nWNS = -0.2', 'hold.rpt');
  assert.equal(setup.type, 'setup');
  assert.equal(setup.metrics.wns, '-0.200ns');
  const hold = parseReportLocally('Report: timing\nPath Type: min\nWNS = -0.2', 'setup.rpt');
  assert.equal(hold.type, 'hold');
  assert.equal(hold.metrics.whs, '-0.200ns');
  assert.equal(hold.metrics.wns, 'N/A');
  const ambiguous = parseReportLocally('Report: timing\nPath Type: min\nPath Type: max\nWNS = -0.2', 'timing.rpt');
  assert.equal(ambiguous.type, 'timing');
  assert.equal(ambiguous.status, 'partial');
  assert.equal(ambiguous.metrics.wns, 'N/A');
  const unsupported = parseReportLocally('Report: timing\nTiming overview follows', 'timing.rpt');
  assert.equal(unsupported.status, 'unsupported');
});

test('synthetic parser evidence round-trips through strict memory with provenance and unknowns intact', () => {
  const setup = timing('ps', '-100');
  const congestion = parseReportLocally('Report: congestion\nDesign: synthetic-core\nRun: synthetic-run\nStage: route\nCorner: ss\nMode: func\nScenario: func-ss\nTotal overflow (average) = 1.12%\nTotal overflow (max) = 4.2%', 'synthetic-congestion.rpt');
  const run = createRun([setup, congestion], context, 'roundtrip', 'synthetic roundtrip', '2026-09-23T00:00:00.000Z');
  const saved = addRun(emptyMemory(), run);
  const target = storage();
  writeMemory(target, saved);
  const restored = readMemory(target);
  assert.deepEqual(JSON.parse(JSON.stringify(restored.runs[0])), JSON.parse(JSON.stringify(run)));
  const overflow = buildTwin(restored.runs[0]).metrics.find(item => item.metric === 'routing_overflow');
  assert.deepEqual({ state: overflow?.state, value: overflow?.value, unit: overflow?.unit, quantity: overflow?.evidence[0]?.quantity }, { state: 'known', value: 1.12, unit: '%', quantity: 'routing_overflow_percent' });
  const wns = restored.runs[0].reports.find(report => report.type === 'setup')?.observations?.find(item => item.metric === 'wns');
  assert.equal(wns?.source.line, 9);
  assert.equal(wns?.source.parserVersion, setup.parserVersion);
  assert.equal(restored.runs[0].reports[0].metrics.violating_paths, 'N/A');
});

test('strict memory rejects malformed contract while retaining conflicts and unsupported reports honestly', () => {
  const conflicting = parseReportLocally('Report: setup\nDesign: synthetic-core\nWNS = -0.1\nWNS = -0.2', 'conflict.rpt');
  const conflictRun = createRun([conflicting], context, 'conflict', 'synthetic conflict', '2026-09-23T00:00:00.000Z');
  assert.equal(buildTwin(conflictRun).metrics.find(item => item.metric === 'wns')?.state, 'conflicting');
  const unsupported = parseReportLocally('Report: LVS\nUnmatched devices summary', 'synthetic-lvs.rpt');
  const unsupportedRun = createRun([unsupported], context, 'unsupported', 'synthetic unsupported', '2026-09-23T00:00:00.000Z');
  assert.equal(unsupportedRun.reports[0].status, 'unsupported');
  const malformed = structuredClone(conflicting);
  malformed.observations![0].quantity = 'count';
  assert.throws(() => parseMemory(JSON.stringify({ schemaVersion: 1, runs: [{ ...conflictRun, reports: [malformed] }], actions: [], outcomes: [] })), /metric contract/);
});
