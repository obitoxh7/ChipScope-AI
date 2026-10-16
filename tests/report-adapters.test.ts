import assert from "node:assert/strict";
import test from "node:test";
import { parseEvidenceReport } from "../src/lib/reportAdapters";
import { parseMultipleReports, parseReportLocally, parseTimingReport } from "../src/lib/parser";

test("summary adapters preserve units, evidence lines, and report identity", () => {
  const text = ["Report: timing", "Design: demo", "Run ID: r17", "Units: ps", "WNS = -130", "TNS = -4250", "Violating Paths = 18"].join("\n");
  const report = parseReportLocally(text, "summary.rpt");
  assert.equal(report.type, "setup");
  assert.equal(report.metrics.wns, "-0.130ns");
  assert.equal(report.metrics.tns, "-4.250ns");
  assert.equal(report.runId, "r17");
  assert.equal(report.observations?.find(item => item.metric === "wns")?.source.line, 5);
  assert.equal(report.status, "parsed");
});

test("conflicting summaries, mixed boundaries, and recommendations fail safely", () => {
  const conflict = parseReportLocally("Report: IR\nWorst IR Drop: 12mV\nWorst IR Drop: 13mV", "ir.rpt");
  assert.equal(conflict.metrics.ir_drop, "N/A");
  assert.ok(conflict.warnings?.some(item => item.includes("Conflicting")));
  const mixed = parseReportLocally("Report: timing\nReport: IR\nWNS = -0.1", "mixed.rpt");
  assert.equal(mixed.status, "rejected");
  const recommendation = parseReportLocally("Report: timing\nRecommendations:\nWNS = -9.9", "recommendation.rpt");
  assert.equal(recommendation.metrics.wns, "N/A");
});

test("domain boundaries and malformed values never become unrelated engineering facts", () => {
  const ir = parseReportLocally("Report: IR\nWorst IR Drop: 0.02245V\nWNS = -9.99", "ir.rpt");
  assert.equal(ir.metrics.ir_drop, "22.45mV");
  assert.equal(ir.metrics.wns, "N/A");
  const malformed = parseReportLocally("Report: timing\nWNS = -10bananas\nTNS = NaN", "bad.rpt");
  assert.equal(malformed.metrics.wns, "N/A");
  assert.equal(malformed.metrics.tns, "N/A");
});

test("partial paths remain structural evidence and do not invent slack", () => {
  const report = parseReportLocally("Report: timing\nStartpoint: U1/CP\nEndpoint: U2/D", "partial-path.rpt");
  assert.equal(report.metrics.wns, "N/A");
  assert.equal(report.metrics.tns, "N/A");
  assert.equal(report.metrics.timing_paths?.[0]?.slack, "N/A");
  assert.equal(report.metrics.timing_paths?.[0]?.status, "UNKNOWN");
});

test("physical locations require literal source coordinates and exclude recommendations", () => {
  const report = parseReportLocally("Report: congestion\nTotal overflow (max) = 4.2%\n(10, 20) - (30, 40) : observed hotspot\nRecommendations:\n(90, 90) - (99, 99) : proposed move", "physical.rpt");
  assert.deepEqual(report.metrics.coordinates?.[0]?.bbox, [10, 20, 30, 40]);
  assert.equal(report.metrics.coordinates?.length, 1);
  assert.equal(report.metrics.coordinates?.[0]?.source, "PARSED_COORDINATE");
});

test("report IDs and batch de-duplication are deterministic", async () => {
  const content = "Report: DRC\nTotal DRC Errors = 4";
  const once = parseReportLocally(content, "drc.rpt");
  const twice = parseReportLocally(content, "drc.rpt");
  assert.equal(once.id, twice.id);
  const reports = await parseMultipleReports([{ name: "drc.rpt", content }, { name: "drc.rpt", content }]);
  assert.equal(reports.length, 1);
});

test("adapter rejects oversized batches before parsing", async () => {
  await assert.rejects(() => parseMultipleReports(Array.from({ length: 21 }, (_, index) => ({ name: `${index}.rpt`, content: "Report: DRC" }))), /Upload limit/);
  const rejected = parseEvidenceReport("\u0000", "binary.rpt", parseTimingReport);
  assert.equal(rejected.status, "rejected");
});
