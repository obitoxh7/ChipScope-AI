import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReportLocally } from '../src/lib/parser';
import { createRun, emptyMemory, readMemory, writeMemory } from '../src/lib/engineering';

const memoryStorage = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) };
};

test('synthetic timing paths inherit the unit active at each path slack and preserve canonical provenance', () => {
  const report = parseReportLocally([
    'Report: setup', 'Design: synthetic-core', 'Time Unit: ps',
    'Startpoint: U1/CP', 'Endpoint: U2/D', 'Path Type: max', 'slack (VIOLATED) -100',
    'Time Unit: ns',
    'Startpoint: U3/CP', 'Endpoint: U4/D', 'Path Type: max', 'slack (VIOLATED) -0.1',
  ].join('\n'), 'synthetic-local-units.rpt');
  const paths = report.metrics.timing_paths || [];
  assert.deepEqual(paths.map(path => path.slack), ['-0.100ns', '-0.100ns']);
  assert.deepEqual(paths.map(path => path.provenance?.timeUnitContext), ['ps', 'ns']);
  assert.deepEqual(paths.map(path => path.provenance?.canonicalSlack), [{ value: -0.1, unit: 'ns' }, { value: -0.1, unit: 'ns' }]);
  assert.deepEqual(paths.map(path => path.provenance?.originalSlack?.unit), [null, null]);
});

test('synthetic setup path boundaries exclude clock and capture requirement rows and retain path provenance through memory', () => {
  const report = parseReportLocally([
    'Report: setup', 'Units: ps', 'Startpoint: LAUNCH/FF (rising edge-triggered clocked by CLK)',
    'Endpoint: CAPTURE/FF (rising edge-triggered clocked by CLK)', 'Path Group: CLK', 'Path Type: max',
    '--------------------------------', 'clock CLK (in) 0.00 0.00', 'U1/CP (DFF) 0.10 0.10', 'U1/Q (DFF) 0.20 0.30',
    'data arrival time 0.30', '--------------------------------', 'clock CLK (in) 0.10 0.10', 'library setup time 0.05 0.15',
    'data required time 0.15', 'slack (VIOLATED) -130',
    'Recommendations:', 'Startpoint: PROPOSED/FF', 'Endpoint: NOT_EVIDENCE/D', 'slack (VIOLATED) -999',
  ].join('\n'), 'synthetic-boundary.rpt');
  const path = report.metrics.timing_paths?.[0];
  assert.equal(report.metrics.timing_paths?.length, 1);
  assert.equal(path?.slack, '-0.130ns');
  assert.equal(path?.pathType, 'Setup');
  assert.deepEqual(path?.pathElements?.map(element => element.pin), ['U1/CP', 'U1/Q']);
  assert.equal(path?.provenance?.timingScope, 'setup');
  assert.equal(path?.provenance?.slackSourceLine, 16);
  assert.ok(path?.provenance?.excerpt.includes('U1/Q'));
  assert.equal(path?.provenance?.excerpt.includes('PROPOSED'), false);

  const run = createRun([report], { design: 'synthetic-core', stage: 'route', corner: 'ss', mode: 'func' }, 'path-boundary', 'synthetic path boundary', '2026-09-23T00:00:00.000Z');
  const storage = memoryStorage();
  writeMemory(storage, { ...emptyMemory(), runs: [run] });
  assert.deepEqual(readMemory(storage).runs[0].reports[0].metrics.timing_paths?.[0]?.provenance, path?.provenance);

  const malformed = structuredClone(report);
  malformed.metrics.timing_paths![0].provenance!.canonicalSlack!.unit = 'ps' as never;
  const malformedRun = createRun([malformed], { design: 'synthetic-core', stage: 'route', corner: 'ss', mode: 'func' }, 'invalid-path-boundary', 'invalid path boundary', '2026-09-23T00:00:00.000Z');
  assert.throws(() => writeMemory(memoryStorage(), { ...emptyMemory(), runs: [malformedRun] }), /canonical path slack/);
});

test('generic timing with min evidence is hold-scoped, while mixed scopes remain explicitly partial', () => {
  const hold = parseReportLocally('Report: timing\nUnits: ps\nStartpoint: U1/CP\nEndpoint: U2/D\nPath Type: min\nslack (VIOLATED) -100', 'setup-name-does-not-win.rpt');
  assert.equal(hold.type, 'hold');
  assert.equal(hold.metrics.whs, 'N/A');
  assert.equal(hold.metrics.wns, 'N/A');
  assert.equal(hold.metrics.timing_paths?.[0]?.pathType, 'Hold');
  assert.equal(hold.metrics.timing_paths?.[0]?.provenance?.timingScope, 'hold');
  const holdSummary = parseReportLocally('Report: timing\nWHS = -0.02\nTHS = -0.15', 'hold-name-does-not-win.rpt');
  assert.equal(holdSummary.type, 'hold');
  assert.equal(holdSummary.metrics.whs, '-0.020ns');
  assert.equal(holdSummary.metrics.wns, 'N/A');
  const mixed = parseReportLocally('Report: timing\nStartpoint: U1/CP\nEndpoint: U2/D\nPath Type: max\nslack -0.1\nStartpoint: U3/CP\nEndpoint: U4/D\nPath Type: min\nslack -0.1', 'mixed.rpt');
  assert.equal(mixed.type, 'timing');
  assert.equal(mixed.status, 'partial');
  assert.equal(mixed.metrics.timing_paths?.length, 0);
  const mixedSummaries = parseReportLocally('Report: timing\nWNS = -0.1\nWHS = -0.02', 'mixed-summaries.rpt');
  assert.equal(mixedSummaries.type, 'timing');
  assert.equal(mixedSummaries.status, 'partial');
  assert.equal(mixedSummaries.metrics.wns, 'N/A');
});
