import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReportLocally } from '../src/lib/parser';
import { normalizeMetricValue } from '../src/lib/evidenceContract';
import { resolveMetricEvidence } from '../src/lib/metricResolution';
import { correlateReports } from '../src/lib/correlation';
import { createRun, parseMemory, buildGraph } from '../src/lib/engineering';

const header = 'Report: setup\nDesign: core\nRun: r1\nStage: route\nCorner: ss\nMode: func\nScenario: func-ss\n';
const context = { design: 'core', stage: 'route', corner: 'ss', mode: 'func' };
const memory = (report: ReturnType<typeof parseReportLocally>) => parseMemory(JSON.stringify({ schemaVersion: 1, runs: [createRun([report], context, 'saved', 'saved', '2026-09-25T00:00:00.000Z')], actions: [], outcomes: [] }), true);

test('precision-safe quantity contract keeps safe integers and nearby facts distinct', () => {
  assert.equal(normalizeMetricValue('cell_count', '1000000000000001')?.value, 1000000000000001);
  const a = parseReportLocally(header + 'WNS = 1.000000000000001ns', 'a.rpt');
  const b = parseReportLocally(header + 'WNS = 1.000000000000002ns', 'b.rpt');
  assert.equal(resolveMetricEvidence([a, b])[0].state, 'conflicting');
});

test('unsupported unit state and semantic path labels do not manufacture observed slack', () => {
  const path = (line: string) => parseReportLocally(header + 'Startpoint: a/Q\nEndpoint: b/D\nPath Type: max\n' + line, 'path.rpt').metrics.timing_paths![0];
  assert.equal(path('Units: ms\nslack .4').slack, 'N/A');
  assert.equal(path('estimated_slack .4ns').slack, 'N/A');
});

test('strict Memory removes no privacy boundary through nested fields and graph renders canonical path slack', () => {
  const report = parseReportLocally(header + 'Startpoint: a/Q\nEndpoint: b/D\nPath Type: max\nslack -.25ns', 'path.rpt');
  report.metrics.timing_paths![0].slack = '99ns';
  assert.throws(() => memory(report));
  const clean = parseReportLocally(header + 'WNS = -.25ns', 'clean.rpt');
  Object.assign(clean.observations![0].source, { rawContent: 'PRIVATE' });
  assert.throws(() => memory(clean));
  const canonical = parseReportLocally(header + 'Startpoint: a/Q\nEndpoint: b/D\nPath Type: max\nslack -250ps', 'canonical.rpt');
  const node = buildGraph(memory(canonical).runs[0]).nodes.find(item => item.type === 'path')!;
  assert.equal(node.properties.originalUnit, 'ps');
  assert.equal(typeof node.properties.sourceLine, 'number');
});

test('missing tenancy blocks mixed-domain correlation while issue-only evidence downgrades same context', () => {
  const localSetup = parseReportLocally(header + 'WNS = -.25ns', 'setup.rpt');
  const localIr = parseReportLocally(header.replace('Report: setup', 'Report: ir') + 'Worst IR Drop = 25mV', 'ir.rpt');
  assert.equal(correlateReports([localSetup, localIr]).correlations.length, 0);
});
