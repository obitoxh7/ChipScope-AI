/** Synthetic attacks unless explicitly reading the immutable real capture. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseReportLocally } from '../src/lib/parser';
import { resolveMetricEvidence } from '../src/lib/metricResolution';
import { compareGroundTruth, parseOracle, verifyLocalArtifact } from './support/phase1GroundTruth';
import { createRun, emptyMemory, readMemory, writeMemory } from '../src/lib/engineering';

const dir = 'tests/fixtures/real-eda/';
const source = readFileSync(dir + 'ibex-sky130hd/6_finish.rpt');
const raw = source.toString('utf8');
const oracleText = readFileSync(dir + 'openroad-opensta-timing.oracle.json', 'utf8');
const provenanceText = readFileSync(dir + 'openroad-opensta-timing.provenance.json', 'utf8');
const parse = (text: string) => parseReportLocally(text, 'unrelated-filename.rpt');
const summary = 'finish report_wns\nwns max -100\nfinish report_tns\ntns max -200\n';
const path = (scope: 'max' | 'min', name: string = scope) => `finish report_checks -path_delay ${scope}\nStartpoint: ${name}/Q\nEndpoint: cap/D\nPath Group: gated clock\nPath Type: ${scope}\nslack (VIOLATED) -100\n`;
const unconstrained = 'finish report_checks -unconstrained\nStartpoint: ignored/Q\nEndpoint: ignored/D\nPath Type: max\nslack -999\n';
const permutations = <T,>(values: T[]): T[][] => values.length ? values.flatMap((v, i) => permutations(values.filter((_, j) => j !== i)).map(rest => [v, ...rest])) : [[]];

test('command permutation, missing terminator, and truncated next command never merge scopes', () => {
  for (const sections of permutations([path('max'), path('min'), unconstrained])) {
    const report = parse(summary + sections.join(''));
    assert.equal(report.type, 'setup');
    assert.deepEqual(report.metrics.timing_paths?.map(p => [p.startpoint, p.pathType]), [['max/Q', 'Setup']]);
  }
  for (const tail of ['', path('min'), 'finish report_checks', 'finish report_power\nWNS -999\nTNS -888']) {
    const report = parse(summary + path('max') + tail);
    assert.equal(report.metrics.timing_paths?.length, 1);
    assert.equal(report.metrics.wns, '-100.000ns');
  }
  for (const middle of [path('min'), unconstrained, 'finish report_power\n']) {
    const report = parse(summary + path('max') + middle + path('max', 'second'));
    assert.equal(report.metrics.timing_paths?.length, 0);
    assert.ok(report.warnings.some(w => w.includes('repeated')));
  }
  const hold = parse('finish report_wns\nwns min -100\n' + path('min') + unconstrained);
  assert.equal(hold.type, 'hold'); assert.equal(hold.metrics.wns, 'N/A'); assert.equal(hold.metrics.whs, '-100.000ns');
});

test('summary source command and population control eligibility in every ordering', () => {
  for (const sections of permutations([path('max'), path('min') + 'WNS -999ns\nTNS -888ns\n', 'finish report_power\nwns max -777ns\ntns max -666ns\n'])) {
    const report = parse(summary + sections.join(''));
    assert.deepEqual(report.observations.map(o => [o.metric, o.value]), [['wns', -100], ['tns', -200]]);
  }
  const report = parse(path('max') + 'finish report_power\nwns max -7\ntns max -8\nnotes mention report_checks -path_delay min');
  assert.equal(report.metrics.wns, 'N/A'); assert.equal(report.metrics.tns, 'N/A');
  assert.equal(report.metrics.timing_paths?.length, 1);
  for (const values of [[-100, -101], [-101, -100], [-100, -100]]) {
    const report = parse(values.map(v => `finish report_wns\nwns max ${v}\n`).join('') + path('max'));
    assert.equal(report.observations.length, 2);
    assert.equal(resolveMetricEvidence([report])[0].state, values[0] === values[1] ? 'partial' : 'conflicting');
    if (values[0] !== values[1]) assert.equal(report.metrics.wns, 'N/A');
  }
});

test('command unit context is retained once, absent stays partial, contradictions and unsupported units refuse values', () => {
  for (const [unit, expected] of [['ps', -0.1], ['ns', -100], ['us', -100000]] as const) {
    for (const sections of permutations([path('max'), path('min'), unconstrained])) {
      const report = parse(`Time Unit: ${unit}\n` + summary + sections.join(''));
      assert.equal(report.observations[0].value, expected);
      assert.equal(report.metrics.timing_paths?.[0].provenance?.canonicalSlack?.value, expected);
      assert.equal(report.metrics.timing_paths?.[0].provenance?.timeUnitContext, unit);
    }
  }
  const absent = parse(summary + path('max'));
  assert.equal(absent.observations[0].measurement?.unitBasis, 'documented_convention');
  assert.equal(absent.observations[0].measurement?.quality, 'partial');
  assert.equal(absent.metrics.timing_paths?.[0].provenance?.timeUnitContext, null);
  for (const preamble of ['Units: ms\n', 'Units: ps\nUnits: ns\n', 'Units: ms\nUnits: ns\n', 'Units: ps junk\n', 'Units:\n']) {
    const report = parse(preamble + summary + path('max'));
    assert.equal(report.observations.length, 0);
    assert.equal(report.metrics.wns, 'N/A');
    assert.equal(report.metrics.timing_paths?.length, 0);
  }
  const local = parse(summary + path('min').replace('Startpoint:', 'Units: ms\nStartpoint:') + path('max').replace('Startpoint:', 'Units: ps\nStartpoint:'));
  assert.equal(local.metrics.timing_paths?.[0].provenance?.canonicalSlack?.value, -0.1);
  assert.equal(local.observations[0].value, -100);
});

test('ground-truth comparison rejects every incompatible witness and malformed summary, independently of checksum', () => {
  const oracle = parseOracle(oracleText);
  for (const token of ['-9', 'NaN', '-0.69junk']) {
    for (const text of [raw + `\nfinish report_wns\nwns max ${token}\n`, `finish report_wns\nwns max ${token}\n` + raw]) {
      assert.throws(() => compareGroundTruth(parse(text), text, oracle));
    }
  }
  for (const metric of ['wns', 'tns'] as const) {
    const report = parse(raw);
    const observation = report.observations.find(o => o.metric === metric)!;
    report.observations.push({ ...structuredClone(observation), value: -999 });
    assert.throws(() => compareGroundTruth(report, raw, oracle));
  }
  const missing = parse(raw); missing.metrics.whs = '0.000ns';
  assert.throws(() => compareGroundTruth(missing, raw, oracle));
});

test('real capture is bound to reviewed original bytes, local origin, and oracle expectations', () => {
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  assert.doesNotThrow(() => verifyLocalArtifact(source, source, oracleText, provenanceText));
  const modified = Buffer.concat([source, Buffer.from('\n')]);
  const oracle = JSON.parse(oracleText); const provenance = JSON.parse(provenanceText);
  oracle.artifact.sha256 = provenance.artifact.sha256 = hash(modified);
  assert.throws(() => verifyLocalArtifact(modified, source, JSON.stringify(oracle), JSON.stringify(provenance)), /canonical/);
  assert.throws(() => verifyLocalArtifact(modified, modified, JSON.stringify(oracle), JSON.stringify(provenance)), /reviewed intake/);
  const external = JSON.parse(readFileSync(dir + 'archive/openroad-opensta-timing.external-tutorial.provenance.json', 'utf8'));
  external.artifact.sha256 = hash(source);
  assert.throws(() => verifyLocalArtifact(source, source, oracleText, JSON.stringify(external)), /origin/);
  for (const kind of ['wns', 'tns', 'slack', 'endpoint', 'oracleSha', 'provenanceSha', 'missingZero']) {
    const o = JSON.parse(oracleText); const p = JSON.parse(provenanceText);
    if (kind === 'wns' || kind === 'tns') o.expected.summary[kind].value = -999;
    if (kind === 'slack') o.expected.paths[0].slack.value = -999;
    if (kind === 'endpoint') o.expected.paths[0].endpoint = 'invented/D';
    if (kind === 'oracleSha') o.artifact.sha256 = '0'.repeat(64);
    if (kind === 'provenanceSha') p.artifact.sha256 = '0'.repeat(64);
    if (kind === 'missingZero') o.expected.summary.whs = { value: 0, unit: 'ns' };
    assert.throws(() => verifyLocalArtifact(source, source, JSON.stringify(o), JSON.stringify(p)), kind);
  }
});

test('real ORFS cell rows match independently inspected counts, ordering, values and path provenance through memory', () => {
  // Read directly from raw source before parser execution: counts stop at
  // the first data-arrival row, excluding capture-clock tables and net rows.
  const expected = [
    { group: 'asynchronous', count: 9, line: 290, first: 'input164/A', type: 'sky130_fd_sc_hd__buf_2', delay: 0, time: 2.70, last: 'gen_regfile_ff.register_file_i.rf_reg[442]$_DFFE_PN0P_/RESET_B' },
    { group: 'gated clock', count: 15, line: 350, first: 'delaybuf_0_core_clock/A', type: 'sky130_fd_sc_hd__clkbuf_16', delay: 0, time: 4, last: '_17071_/B' },
    { group: 'core_clock', count: 87, line: 408, first: 'clkbuf_0_clk_i/A', type: 'sky130_fd_sc_hd__clkbuf_16', delay: 0.01, time: 0.01, last: 'gen_regfile_ff.register_file_i.rf_reg[474]$_DFFE_PN0P_/D' },
    { group: 'vclk_core_clock', count: 68, line: 585, first: 'clkbuf_0_clk_i/A', type: 'sky130_fd_sc_hd__clkbuf_16', delay: 0.01, time: 0.01, last: 'output261/X' },
  ];
  const report = verifyLocalArtifact(source, source, oracleText, provenanceText);
  for (const e of expected) {
    assert.ok(raw.split(/\r?\n/)[e.line - 1].includes(e.first + ' (' + e.type + ')'));
    const p = report.metrics.timing_paths!.find(p => p.group === e.group)!;
    assert.equal(p.pathElements?.length, e.count);
    assert.deepEqual(p.pathElements?.[0], { pin: e.first, type: e.type, incr: e.delay, path: e.time });
    assert.equal(p.pathElements?.at(-1)?.pin, e.last);
    assert.ok(p.pathElements?.every(row => row.pin.includes('/') && !/\s/.test(row.pin)));
    assert.ok(p.provenance!.sourceLineStart <= e.line && p.provenance!.sourceLineEnd >= e.line);
  }
  const run = createRun([report], { design: 'ibex', stage: 'finish', corner: 'unknown', mode: 'unknown' }, 'phase1-memory', 'capture roundtrip', '2026-09-29T00:00:00Z');
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  writeMemory(storage, { ...emptyMemory(), runs: [run] });
  // JSON storage omits optional undefined properties; compare its defined
  // representation without changing any engineering value or provenance.
  assert.deepEqual(readMemory(storage).runs[0].reports[0].metrics.timing_paths, JSON.parse(JSON.stringify(run.reports[0].metrics.timing_paths)));
});

test('table column parsing rejects descriptions and malformed rows; truncation cannot fabricate numeric paths', () => {
  const header = 'Fanout     Cap    Slew   Delay    Time   Description';
  const row = '                  0.02    0.01    0.01 ^ real/A (BUF)';
  const prefix = 'Report: setup\nUnits: ps\nStartpoint: U/Q\nEndpoint: V/D\nPath Type: max\n';
  for (const broken of [row.replace('0.01', '1e--'), row.replace('    0.01 ^', '         ^'), row.replace('real/A (BUF)', 'clock source latency'), 'garbage real/A (BUF)', '']) {
    const report = parse(prefix + header + '\n--------\n' + broken + '\n' + row + '\n0.00 0.00 clock CLK\nslack -1');
    assert.equal(report.metrics.timing_paths?.[0].pathElements?.length, 1);
    assert.deepEqual(report.metrics.timing_paths?.[0].pathElements?.[0], { pin: 'real/A', type: 'BUF', incr: 0.00001, path: 0.00001 });
  }
  const truncated = parse(prefix + header + '\n--------\n' + row);
  assert.equal(truncated.metrics.timing_paths?.[0].slack, 'N/A');
  assert.equal(truncated.metrics.timing_paths?.[0].status, 'UNKNOWN');
});

test('combined unit, boundary, status and provenance attacks refuse manufactured facts', () => {
  for (const sections of permutations([path('max'), path('min').replace('Startpoint:', 'Units: ms\nStartpoint:'), unconstrained])) {
    const report = parse('Units: ps\n' + summary + sections.join(''));
    assert.equal(report.metrics.timing_paths?.[0].provenance?.canonicalSlack?.value, -0.1);
    assert.equal(report.observations[0].value, -0.1);
  }
  for (const status of ['slack (MET) -100', '-100 slack (MET)']) {
    const report = parse(summary + path('max').replace('slack (VIOLATED) -100', status));
    assert.equal(report.metrics.timing_paths?.[0].slack, 'N/A');
    assert.equal(report.metrics.timing_paths?.[0].status, 'UNKNOWN');
  }
  const report = parse(summary + path('max').replace('Path Type: max', 'Path Type: min'));
  assert.equal(report.metrics.timing_paths?.length, 0);
  const o = JSON.parse(oracleText); delete o.expected.summary.wns;
  assert.throws(() => verifyLocalArtifact(source, source, JSON.stringify(o), provenanceText), /classify every/);
  const p = JSON.parse(provenanceText); p.artifact.toolVersion = 'invented version';
  assert.throws(() => verifyLocalArtifact(source, source, oracleText, JSON.stringify(p)));
});

test('new self-attacks: summary-only commands, malformed path scopes, empty groups and absent declared units', () => {
  const summaryOnly = parse('Units: ps\n' + summary);
  assert.equal(summaryOnly.metrics.wns, '-0.100ns');
  assert.equal(summaryOnly.metrics.tns, '-0.200ns');
  assert.equal(summaryOnly.metrics.timing_paths?.length, 0);
  for (const badType of ['max min', '', 'maximum', 'max;']) {
    const report = parse(summary + path('max').replace('Path Type: max', 'Path Type: ' + badType));
    assert.equal(report.metrics.timing_paths?.length, 0);
  }
  const missingGroup = parse(path('max').replace('Path Group: gated clock', 'Path Group:'));
  assert.equal(missingGroup.metrics.timing_paths?.[0].group, 'Unavailable');
  const absent = parse(summary + path('max'));
  assert.equal(absent.observations[0].measurement?.declaredUnit, null);
  const prose = parse(summary + path('max') + 'finish report_power\nExplanation: finish report_wns\nwns max -999');
  assert.equal(prose.observations.length, 2);
  assert.equal(prose.metrics.wns, '-100.000ns');
});

test('final self-attack: identical unconstrained source text and contradictory report scope cannot validate', () => {
  const report = parse(raw);
  for (const p of report.metrics.timing_paths!) {
    p.provenance!.sourceLineStart += 429;
    p.provenance!.sourceLineEnd += 429;
    p.provenance!.slackSourceLine! += 429;
  }
  assert.throws(() => compareGroundTruth(report, raw, parseOracle(oracleText)), /another command/);
  for (const [heading, section] of [['hold', path('max')], ['setup', path('min')], ['setup hold', path('max')]]) {
    const r = parse(`Report: ${heading}\n` + summary + section);
    assert.equal(r.observations.length, 0);
    assert.equal(r.metrics.timing_paths?.length, 0);
  }
  for (const scope of ['max min', 'max;', '', 'minimum']) {
    const r = parse(`Report: setup\nStartpoint: u/Q\nEndpoint: v/D\nPath Type: ${scope}\nslack -1`);
    assert.equal(r.metrics.timing_paths?.length, 0);
  }
});
