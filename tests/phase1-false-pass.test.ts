import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import { InMemoryReportRepository, publicRecord, ReportIngestionService } from '../server/ingestion';
import { parseReportLocally } from '../src/lib/parser';
import { resolveMetricEvidence } from '../src/lib/metricResolution';
import { correlateReports } from '../src/lib/correlation';
import type { ParsedReport } from '../src/types';

const context = { projectId: 'p', workspaceId: 'w', design: 'ibex', runId: 'verify', stage: 'finish', corner: 'ss', mode: 'func', scenario: 's' };
const valid = ['Report: setup\nWNS = .25ns\nTNS = 0ns', 'Report: hold\nWHS = .25ns\nTHS = 0ns'];
const unsupported = 'Report: setup\nUnits: ms\nWNS = .1';
const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

// Execute the actual dashboard calculation and API client, rather than a copy
// of their decision logic. Only HTTP transport is replaced by the local service.
const app = readFileSync('src/App.tsx', 'utf8');
const start = app.indexOf('let timingPass: ValidationStatus');
const end = app.indexOf('let irPass: ValidationStatus', start);
assert.ok(start >= 0 && end > start);
const dashboardCode = transpileModule(app.slice(start, end) + '\nresult = timingPass;', { compilerOptions: { target: ScriptTarget.ES2022 } }).outputText;
const clientCode = transpileModule(readFileSync('src/lib/reportIngestionClient.ts', 'utf8'), { compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.CommonJS } }).outputText;

function dashboard(reports: ParsedReport[]) {
  const scope = { newMetrics: correlateReports(reports).metrics, result: undefined as string | undefined };
  runInNewContext(dashboardCode, scope, { timeout: 1000 });
  return scope;
}

async function pipeline(bodies: string[]) {
  const service = new ReportIngestionService(new InMemoryReportRepository());
  const wire: ParsedReport[] = [];
  const exports: Record<string, unknown> = {};
  runInNewContext(clientCode, { exports, require: (id: string) => {
    assert.equal(id, './apiClient');
    return { apiFetch: async (url: string, init: { body: string }) => {
      assert.equal(url, '/api/reports/ingest');
      const request = JSON.parse(init.body);
      const result = await service.ingest('verifier', request.fileName, request.content, request.context);
      const response = json({ duplicate: result.duplicate, record: publicRecord(result.record) });
      assert.equal(response.record.report.content, '');
      wire.push(response.record.report);
      return { ok: true, status: result.duplicate ? 200 : 201, json: async () => response };
    } };
  } }, { timeout: 1000 });
  const client = exports.ingestReportsOnServer as (files: { name: string; content: string }[], inputContext: typeof context) => Promise<ParsedReport[]>;
  const reports = json(await client(bodies.map((content, i) => ({ name: `case${i}.rpt`, content })), context));
  return { reports, wire, stored: (await service.list('verifier')).map(record => json(publicRecord(record).report)) };
}

function assertIssueRetained(report: ParsedReport, expected: ParsedReport) {
  assert.equal(report.type, expected.type, 'issue must retain its measurement domain');
  assert.deepEqual(report.metricIssues, expected.metricIssues, 'safety-relevant issues must survive ingestion and transport');
  assert.equal(report.metrics.wns, 'N/A');
  assert.equal(report.metrics.tns, 'N/A');
  assert.equal(report.observations.length, 0);
}

test('Phase 1: unsupported-unit WNS survives ingestion, API, client and resolution and prevents dashboard PASS', async () => {
  const parsed = parseReportLocally(unsupported, 'bad.rpt');
  assert.deepEqual(parsed.metricIssues?.map(issue => [issue.metric, issue.state, issue.line]), [['wns', 'unsupported', 3]]);
  const { reports, wire, stored } = await pipeline([...valid, unsupported]);
  const bad = reports.find(report => report.content === unsupported)!;
  assert.ok(bad);
  for (const stage of [bad, wire[2], stored.find(report => report.id === bad.id)!]) assertIssueRetained(stage, parsed);
  const alone = resolveMetricEvidence([bad]);
  assert.deepEqual(alone.map(r => [r.metric, r.state, r.value]), [['wns', 'unsupported', null]]);
  const resolved = resolveMetricEvidence(reports).find(r => r.metric === 'wns')!;
  assert.equal(resolved.state, 'partial');
  assert.equal(resolved.value, .25, 'valid observation remains available with its qualification');
  assert.ok(resolved.evidence.some(ref => ref.observationIndex === -1 && ref.reportId === bad.id));
  const view = dashboard(reports);
  assert.equal(view.newMetrics.wns, 'N/A');
  assert.equal(view.result, 'NO_DATA');
});

test('Phase 1: rejected and unsupported issue-only variants survive aliases and retries', async () => {
  for (const body of [unsupported.replace('ms', 'fs'), 'Report: setup\nWNS = NaN']) {
    const expected = parseReportLocally(body, 'bad.rpt');
    assert.equal(expected.metricIssues?.length, 1);
    const result = await pipeline([...valid, body, body]);
    const bad = result.reports.find(report => report.content === body)!;
    assert.equal(result.reports.length, 3, 'alias retry deduplicates');
    for (const stage of [bad, ...result.wire.slice(2)]) assertIssueRetained(stage, expected);
    assert.notEqual(dashboard(result.reports).result, 'PASS');
  }
});

test('Phase 1: valid controls stay PASS; missing evidence stays unavailable; opaque aliases retain identity', async () => {
  const control = await pipeline(valid);
  assert.equal(dashboard(control.reports).result, 'PASS');
  const setupOnly = dashboard((await pipeline([valid[0]])).reports);
  assert.equal(setupOnly.result, 'NO_DATA');
  assert.equal(setupOnly.newMetrics.whs, 'N/A');
  assert.equal(setupOnly.newMetrics.ths, 'N/A');
  const service = new ReportIngestionService(new InMemoryReportRepository());
  const a = await service.ingest('verifier', 'mystery.rpt', 'Opaque artifact', context);
  const b = await service.ingest('verifier', 'power.rpt', 'Opaque artifact', context);
  assert.equal(b.duplicate, true);
  assert.deepEqual(a.record.report, b.record.report);
});

test('Phase 1: conflicting observations and mixed valid/unsupported evidence cannot pass after ingestion', async () => {
  const conflict = (await pipeline([...valid, 'Report: setup\nWNS = -.25ns'])).reports;
  assert.equal(resolveMetricEvidence(conflict).find(r => r.metric === 'wns')?.state, 'conflicting');
  assert.notEqual(dashboard(conflict).result, 'PASS');
  const mixed = (await pipeline([...valid, 'Report: setup\nWNS = .25ns\nUnits: ms\nWNS = .1'])).reports;
  assert.equal(resolveMetricEvidence(mixed).find(r => r.metric === 'wns')?.state, 'partial');
  assert.notEqual(dashboard(mixed).result, 'PASS');
});

test('Phase 1: regression detects deliberate loss of the safety issue in an API report', async () => {
  const { reports } = await pipeline([...valid, unsupported]);
  const bad = reports.find(report => report.content === unsupported)!;
  const expected = parseReportLocally(unsupported, 'bad.rpt');
  assertIssueRetained(bad, expected);
  assert.notEqual(dashboard(reports).result, 'PASS');
  // Self-attack only an in-memory copy: the preservation assertion must fail
  // even though the remaining valid reports would otherwise produce PASS.
  const stripped = json(reports);
  const strippedBad = stripped.find(report => report.id === bad.id)!;
  strippedBad.metricIssues = [];
  assert.throws(() => assertIssueRetained(strippedBad, expected), /safety-relevant issues/);
  assert.throws(() => assert.notEqual(dashboard(stripped).result, 'PASS'));
});
