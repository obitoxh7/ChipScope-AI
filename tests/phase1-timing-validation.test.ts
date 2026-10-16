/** Synthetic OpenSTA-shaped regressions; not an EDA capture or vendor qualification. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReportLocally } from '../src/lib/parser';

const header = ['Report: timing', 'Tool: OpenSTA', 'Tool Version: synthetic-test-only', 'Design: phase1-synthetic', 'Time Unit: ps'];

test('synthetic OpenSTA-shaped multiple paths preserve negative and positive slack with line provenance, without deriving summary totals', () => {
  const report = parseReportLocally([...header,
    'Startpoint: launch_a/CK (rising edge-triggered flip-flop clocked by clk)', 'Endpoint: capture_a/D (rising edge-triggered flip-flop clocked by clk)', 'Path Group: clk', 'Path Type: max',
    'Point Incr Path', '----------------', 'launch_a/Q (DFF) 10 10', 'comb_a/Y (BUF) 20 30', 'data arrival time 30', 'slack (VIOLATED) -130',
    'Startpoint: launch_b/CK (rising edge-triggered flip-flop clocked by clk)', 'Endpoint: capture_b/D (rising edge-triggered flip-flop clocked by clk)', 'Path Group: clk', 'Path Type: max',
    'Point Incr Path', '----------------', 'launch_b/Q (DFF) 10 10', 'comb_b/Y (BUF) 20 30', 'data arrival time 30', 'slack (MET) 80',
  ].join('\n'), 'synthetic-opensta-multiple-paths.rpt');
  const paths = report.metrics.timing_paths || [];
  assert.equal(report.type, 'setup');
  assert.equal(report.metrics.wns, 'N/A');
  assert.equal(report.metrics.tns, 'N/A');
  assert.deepEqual(paths.map(path => [path.startpoint, path.endpoint, path.pathType, path.slack]), [
    ['launch_a/CK', 'capture_a/D', 'Setup', '-0.130ns'], ['launch_b/CK', 'capture_b/D', 'Setup', '0.080ns'],
  ]);
  assert.deepEqual(paths.map(path => path.provenance?.canonicalSlack), [{ value: -0.13, unit: 'ns' }, { value: 0.08, unit: 'ns' }]);
  assert.ok(paths.every(path => path.provenance?.slackSourceLine && path.provenance.excerpt.includes('Startpoint:')));
  assert.ok(paths.every(path => path.pathElements?.every(element => Number.isFinite(element.incr) && Number.isFinite(element.path))));
});

test('synthetic OpenSTA-shaped summaries remain observed facts only when explicit and preserve unit normalization', () => {
  const report = parseReportLocally([...header, 'WNS = -130', 'TNS = -4250'].join('\n'), 'synthetic-opensta-summary.rpt');
  assert.equal(report.metrics.wns, '-0.130ns');
  assert.equal(report.metrics.tns, '-4.250ns');
  assert.deepEqual(report.observations?.map(item => [item.metric, item.value, item.unit, item.state, item.kind]), [
    ['wns', -0.13, 'ns', 'observed', 'OBSERVED_FACT'], ['tns', -4.25, 'ns', 'observed', 'OBSERVED_FACT'],
  ]);
});

test('synthetic malformed, missing, truncated, and unrelated timing text cannot manufacture facts', () => {
  const malformed = parseReportLocally([...header, 'WNS = -1e-', 'TNS = NaN'].join('\n'), 'synthetic-malformed.rpt');
  assert.equal(malformed.metrics.wns, 'N/A');
  assert.equal(malformed.metrics.tns, 'N/A');
  assert.ok(malformed.metricIssues?.every(issue => issue.state === 'rejected'));

  const truncated = parseReportLocally([...header, 'Startpoint: launch/CK', 'Endpoint: capture/D', 'Path Type: max'].join('\n'), 'synthetic-truncated.rpt');
  assert.equal(truncated.metrics.timing_paths?.[0]?.slack, 'N/A');
  assert.notEqual(truncated.metrics.timing_paths?.[0]?.slack, '0.000ns');

  const unrelated = parseReportLocally([...header, 'WNS = -130', 'Recommendations:', 'WNS = -999', 'Startpoint: imagined/CK', 'Endpoint: imagined/D', 'Path Type: max', 'slack -999'].join('\n'), 'synthetic-unrelated-text.rpt');
  assert.equal(unrelated.metrics.wns, '-0.130ns');
  assert.equal(unrelated.metrics.timing_paths?.length, 0);
});

test('synthetic ORFS finish transcript isolates primary max evidence and preserves multi-word path groups', () => {
  const report = parseReportLocally([
    'finish report_tns', 'tns max -2.50', 'finish report_wns', 'wns max -0.50',
    'finish report_checks -path_delay min',
    'Startpoint: hold_launch', 'Endpoint: hold_capture', 'Path Group: hold clock', 'Path Type: min', '0.10 slack (MET)',
    'finish report_checks -path_delay max',
    'Startpoint: setup_launch', 'Endpoint: setup_capture', 'Path Group: gated clock', 'Path Type: max', '-0.50 slack (VIOLATED)',
    'finish report_checks -unconstrained',
    'Startpoint: unconstrained_launch', 'Endpoint: unconstrained_capture', 'Path Group: unrelated clock', 'Path Type: max', '-9.00 slack (VIOLATED)',
  ].join('\n'), 'synthetic-orfs-finish.rpt');

  assert.equal(report.type, 'setup');
  assert.equal(report.metrics.wns, '-0.500ns');
  assert.equal(report.metrics.tns, '-2.500ns');
  assert.deepEqual(report.metrics.timing_paths?.map(path => [path.startpoint, path.endpoint, path.group, path.pathType, path.slack]), [
    ['setup_launch', 'setup_capture', 'gated clock', 'Setup', '-0.500ns'],
  ]);
  assert.ok(report.warnings.some(warning => warning.includes('primary report_checks -path_delay max')));
});
