import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { correlateReports } from "../src/lib/correlation";
import { detectReportType, parseMultipleReports, parseReportLocally } from "../src/lib/parser";

const sample = (name: string) => readFileSync(`sample_reports/${name}`, "utf8");

test("routes each bundled report to exactly one primary engineering domain", () => {
  assert.equal(detectReportType(sample("timing_signoff.rpt"), "timing_signoff.rpt"), "setup");
  assert.equal(detectReportType(sample("congestion_summary.rpt"), "congestion_summary.rpt"), "congestion");
  assert.equal(detectReportType(sample("ir_drop_analysis.rpt"), "ir_drop_analysis.rpt"), "ir");
  assert.equal(detectReportType(sample("drc_violations.rpt"), "drc_violations.rpt"), "drc");
});

test("IR, DRC, and congestion reports do not manufacture timing facts", () => {
  for (const name of ["ir_drop_analysis.rpt", "drc_violations.rpt", "congestion_summary.rpt"]) {
    const result = parseReportLocally(sample(name), name);
    assert.equal(result.metrics.wns, "N/A", `${name} must not provide WNS`);
    assert.equal(result.metrics.tns, "N/A", `${name} must not provide TNS`);
    assert.equal(result.metrics.timing_paths?.length, 0, `${name} must not provide timing paths`);
    assert.equal(result.metrics.violating_paths, "N/A", `${name} must not provide timing violations`);
  }
  const ir = parseReportLocally(sample("ir_drop_analysis.rpt"), "ir_drop_analysis.rpt");
  assert.equal(ir.metrics.ir_drop, "22.45mV");
  assert.equal(ir.metrics.congestion, "N/A");
});

test("timing parser retains reported timing evidence and missing values stay explicit", () => {
  const signoff = parseReportLocally(sample("timing_signoff.rpt"), "timing_signoff.rpt");
  assert.equal(signoff.metrics.wns, "-0.130ns");
  assert.equal(signoff.metrics.tns, "-4.250ns");
  assert.equal(signoff.metrics.violating_paths, "18");
  assert.equal(signoff.metrics.timing_paths?.length, 2);
  assert.equal(signoff.metrics.congestion, "N/A");
  assert.equal(signoff.metrics.ir_drop, "N/A");
});

test("empty and oversized reports fail safely without inferred values", () => {
  const empty = parseReportLocally("", "empty.rpt");
  assert.equal(empty.type, "unknown");
  assert.equal(empty.metrics.wns, "N/A");
  assert.equal(empty.metrics.violating_paths, "N/A");

  const oversized = parseReportLocally("x".repeat(10 * 1024 * 1024 + 1), "large.rpt");
  assert.equal(oversized.type, "unknown");
  assert.equal(oversized.metrics.ir_drop, "N/A");
});

test("aggregation is order independent, conservative, and provenance preserving", async () => {
  const files = readdirSync("sample_reports").map((name) => ({ name, content: sample(name) }));
  const reports = await parseMultipleReports(files);
  // Parser-only files have no tenant identity. Even matching design headers
  // must not authorize a cross-file dashboard rollup.
  const sameContext = reports.filter(report => report.designName === "cpu_core_top_3nm");
  const forward = correlateReports(sameContext);
  const reverse = correlateReports([...sameContext].reverse());

  for (const snapshot of [forward, reverse]) {
    assert.equal(snapshot.metrics.wns, "N/A");
    assert.equal(snapshot.metrics.tns, "N/A");
    assert.equal(snapshot.metrics.congestion, "N/A");
    assert.equal(snapshot.metrics.ir_drop, "N/A");
    assert.equal(snapshot.metrics.drc_count, "N/A");
    assert.equal(snapshot.metrics.metric_sources?.wns, undefined);
    assert.ok(snapshot.metrics.parser_logs?.some(log => log.includes("Excluded automatic aggregation")));
  }

  assert.deepEqual(
    forward.correlations.map((item) => item.relationship),
    reverse.correlations.map((item) => item.relationship),
  );
  assert.equal(forward.correlations.some((item) => item.relationship === "Timing → IR Drop"), false);
  assert.equal(forward.rootCauses.some((item) => item.confidence === "VERIFIED"), false);
  const mixed = correlateReports(reports);
  assert.ok(mixed.metrics.parser_logs?.some(log => log.includes("Excluded")), "mixed design/run reports must be disclosed, not merged");
});
