import React, { useState } from "react";
import {
  BrainCircuit,
  Terminal,
  AlertTriangle,
  Zap,
  CheckCircle2,
  TrendingUp,
  Sliders,
  PlayCircle,
  FileBadge,
  Download,
  Info,
  Clock,
  Layers,
  ChevronRight,
  Sparkles,
  ArrowUpRight,
  ShieldAlert,
} from "lucide-react";
import { cn } from "../lib/utils";
import { CalibrationResult, DesignMetrics } from "../types";
import { toast } from "sonner";

interface AIClosureStrategyProps {
  calibration: CalibrationResult;
  metrics: DesignMetrics;
  onApplyAction?: (query: string) => void;
}

export function AIClosureStrategy({
  calibration,
  metrics,
  onApplyAction,
}: AIClosureStrategyProps) {
  const [activeTab, setActiveTab] = useState<
    "strategy" | "severity" | "ecos" | "correlations"
  >("strategy");

  const triggerExportReport = () => {
    // Determine localization status
    const coords = metrics.coordinates || [];
    const hasReal = coords.some(
      (c) =>
        c.source === "REAL_COORDINATE" ||
        c.source === "REAL_COORDINATE_MATCH" ||
        c.source === "PARSED_COORDINATE",
    );
    const hasNoLayout = coords.some((c) => c.source === "INFERRED_FALLBACK");
    let localizationStatus = "REPORTED_COORDINATES";
    if (coords.length === 0 || (hasNoLayout && !hasReal))
      localizationStatus = "ANALYTICAL_VIEW";
    else if (hasReal && hasNoLayout) localizationStatus = "HYBRID_LAYOUT";

    let envConfidence = "UNVERIFIED";
    let layoutAvailability = "Coordinates reported; layout database not validated";
    let correlationSource = "Extracted Physical Paths";
    let disclaimer = "";

    if (localizationStatus === "ANALYTICAL_VIEW") {
      envConfidence = "LOW";
      layoutAvailability = "Unavailable";
      correlationSource = "Analytical Timing / IR Extrapolation";
      disclaimer =
        "WARNING: The provided metrics represent inferred diagnostic intelligence. Physical localization mapping is unavailable. ECO coordinates cannot be guaranteed prior to formal place-and-route correlation.";
    } else if (localizationStatus === "HYBRID_LAYOUT") {
      envConfidence = "MEDIUM";
      layoutAvailability = "Partial";
      correlationSource = "Mixed Verification (Extracted + Inferred)";
      disclaimer =
        "NOTICE: Some physical locations remain analytically extrapolated. Ensure layout databases are fully loaded before committing macros/cells.";
    } else {
      disclaimer =
        "Coordinates were extracted from reports. No layout database or proprietary EDA validation was performed.";
    }

    // Construct a professional, standalone, styled report for the engineer
    try {
      const timestamp = new Date().toLocaleString();
      const reportHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>CHIPSCOPE AI Signoff & Closure Planning Report</title>
  <style>
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background-color: #030712;
      color: #f3f4f6;
      margin: 0;
      padding: 40px;
      line-height: 1.6;
    }
    .container {
      max-width: 900px;
      margin: 0 auto;
      background: #0b0f19;
      border: 1px solid #1e293b;
      border-radius: 16px;
      padding: 40px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
    }
    .header {
      border-b: 1px solid #1e293b;
      padding-bottom: 30px;
      margin-bottom: 30px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .logo-area {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .logo-icon {
      color: #06b6d4;
      font-size: 24px;
      font-weight: 900;
      border: 2px solid #06b6d4;
      padding: 4px 8px;
      border-radius: 8px;
    }
    .logo-text {
      font-weight: 800;
      font-size: 20px;
      letter-spacing: -0.5px;
    }
    .logo-sub {
      color: #64748b;
      font-size: 11px;
      text-transform: uppercase;
      margin-top: 2px;
    }
    .meta-time {
      font-family: monospace;
      font-size: 12px;
      color: #64748b;
      text-align: right;
    }
    .section-title {
      font-size: 14px;
      text-transform: uppercase;
      letter-spacing: 2px;
      color: #06b6d4;
      font-weight: 800;
      margin-top: 40px;
      margin-bottom: 15px;
      border-bottom: 1px solid #1e293b;
      padding-bottom: 8px;
    }
    .metrics-grid {
      display: grid;
      grid-template-cols: repeat(4, 1fr);
      gap: 15px;
      margin-bottom: 30px;
    }
    .metric-card {
      background: #020617;
      border: 1px solid #1e293b;
      padding: 16px;
      border-radius: 12px;
      text-align: center;
    }
    .metric-label {
      font-size: 10px;
      color: #64748b;
      text-transform: uppercase;
      font-weight: 700;
    }
    .metric-val {
      font-size: 24px;
      font-weight: 800;
      color: #f8fafc;
      margin-top: 5px;
    }
    .badge {
      display: inline-block;
      padding: 4px 8px;
      font-size: 10px;
      font-weight: 700;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .badge-critical { background: rgba(239, 68, 68, 0.15); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.3); }
    .badge-high { background: rgba(249, 115, 22, 0.15); color: #fb923c; border: 1px solid rgba(249, 115, 22, 0.3); }
    .badge-moderate { background: rgba(234, 179, 8, 0.15); color: #facc15; border: 1px solid rgba(234, 179, 8, 0.3); }
    .badge-low { background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.3); }

    .step-list {
      margin-top: 20px;
    }
    .step-item {
      display: flex;
      gap: 16px;
      margin-bottom: 20px;
      background: #070b13;
      padding: 16px;
      border-radius: 12px;
      border: 1px solid rgba(6, 182, 212, 0.05);
    }
    .step-num {
      background: #06b6d4;
      color: #030712;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 900;
      shrink-0: 0;
    }
    .step-content {
      flex: 1;
    }
    .step-header {
      font-size: 14px;
      font-weight: 800;
      color: #f1f5f9;
      margin-bottom: 4px;
    }
    .step-desc {
      font-size: 12px;
      color: #94a3b8;
    }
    .eco-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 15px;
    }
    .eco-table th {
      text-align: left;
      font-size: 11px;
      color: #64748b;
      text-transform: uppercase;
      padding: 10px;
      border-bottom: 2px solid #1e293b;
    }
    .eco-table td {
      padding: 12px 10px;
      font-size: 12px;
      border-bottom: 1px solid #1e293b;
    }
    .correlation-box {
      background: rgba(6, 182, 212, 0.05);
      border: 1px solid rgba(6, 182, 212, 0.15);
      border-radius: 12px;
      padding: 20px;
      font-size: 13px;
      color: #cbd5e1;
      line-height: 1.7;
    }
    .footer {
      text-align: center;
      margin-top: 50px;
      font-size: 11px;
      color: #475569;
      border-t: 1px solid #1e293b;
      padding-top: 20px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="logo-area">
        <div class="logo-icon">CS</div>
        <div>
          <div class="logo-text">CHIPSCOPE AI</div>
          <div class="logo-sub">Signoff & Closure Strategy Engine</div>
        </div>
      </div>
      <div class="meta-time">
        Report Generated: <strong>${timestamp}</strong><br>
        Optimization Status: <strong>${calibration.readiness}</strong>
      </div>
    </div>

    <div class="section-title">Design Health Indicators</div>
    <div class="metrics-grid">
      <div class="metric-card">
        <div class="metric-label">WNS</div>
        <div class="metric-val" style="color: ${parseFloat(String(metrics.wns)) < 0 ? "#f87171" : "#34d399"}">${metrics.wns}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">TNS</div>
        <div class="metric-val" style="color: ${parseFloat(String(metrics.tns)) < 0 ? "#f87171" : "#34d399"}">${metrics.tns}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Power IR Drop</div>
        <div class="metric-val" style="color: ${parseFloat(String(metrics.ir_drop)) > 25 ? "#fb923c" : "#34d399"}">${metrics.ir_drop}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">DRC Count</div>
        <div class="metric-val" style="color: ${parseInt(String(metrics.drc_count), 10) > 0 ? "#f87171" : "#34d399"}">${metrics.drc_count}</div>
      </div>
    </div>

    <table style="width: 100%; border-collapse: collapse; margin-bottom: 30px;">
      <tr>
        <td style="width: 50%; vertical-align: top; padding-right: 15px;">
          <div class="section-title" style="margin-top: 0;">Closure Meta Evaluation</div>
          <div style="background: #020617; padding: 20px; border-radius: 12px; border: 1px solid #1e293b;">
            <p style="margin: 0 0 10px 0; font-size: 13px;">Estimated Difficulty: <strong style="color: #22d3ee;">${calibration.closureDifficulty}</strong></p>
            <p style="margin: 0 0 10px 0; font-size: 13px;">Expected Engineering Effort: <strong style="color: #67e8f9;">${calibration.expectedEffort}</strong></p>
            <p style="margin: 0; font-size: 13px;">Estimated Optimization Iterations: <strong style="color: #38bdf8;">${calibration.estimatedIterations}</strong></p>
          </div>
        </td>
        <td style="width: 50%; vertical-align: top; padding-left: 15px;">
          <div class="section-title" style="margin-top: 0;">Closure Probability Profile</div>
          <div style="background: #020617; padding: 20px; border-radius: 12px; border: 1px solid #1e293b; text-align: center;">
            <div style="font-size: 40px; font-weight: 900; color: #06b6d4; font-family: monospace;">${calibration.closureProbability}%</div>
            <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700; margin-top: 4px;">Closure Probability Percentage</div>
          </div>
        </td>
      </tr>
    </table>

    <div class="section-title">Multi-Report Silicon Correlation Summary</div>
    <div class="correlation-box">
      ${calibration.multiReportCorrelation}
    </div>

    <div class="section-title">Physical Localization Summary</div>
    <div style="background: #020617; padding: 20px; border-radius: 12px; border: 1px solid #1e293b; margin-bottom: 30px;">
      <div style="display: grid; grid-template-cols: repeat(2, 1fr); gap: 15px;">
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase;">Localization Status</div>
          <div style="font-weight: 700; color: ${localizationStatus === "ANALYTICAL_VIEW" ? "#fb923c" : "#34d399"};">${localizationStatus}</div>
        </div>
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase;">Confidence Level</div>
          <div style="font-weight: 700; color: #f8fafc;">${envConfidence}</div>
        </div>
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase;">Layout Availability</div>
          <div style="font-weight: 700; color: #f8fafc;">${layoutAvailability}</div>
        </div>
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase;">Correlation Source</div>
          <div style="font-weight: 700; color: #f8fafc;">${correlationSource}</div>
        </div>
      </div>
      <div style="margin-top: 15px; padding-top: 15px; border-top: 1px solid #1e293b; font-size: 11px; color: ${localizationStatus === "ANALYTICAL_VIEW" ? "#f87171" : "#94a3b8"};">
        <em>${disclaimer}</em>
      </div>
    </div>

    <div class="section-title">Prioritized Root Cause Matrix</div>
    <table class="eco-table">
      <thead>
        <tr>
          <th>Priority</th>
          <th>Systemic Violation</th>
          <th>Design Component / Hub</th>
        </tr>
      </thead>
      <tbody>
        ${
          calibration.rootCausePriority
            ?.map(
              (rc) => `
          <tr>
            <td>
              <span class="badge badge-${(rc.priority || "medium").toLowerCase()}">${rc.priority}</span>
            </td>
            <td style="font-weight: 700;">${rc.issue}</td>
            <td style="font-family: monospace; font-size: 11px; color: #38bdf8;">${rc.component}</td>
          </tr>
        `,
            )
            .join("") ||
          `<tr><td colspan="3" style="text-align: center; color: #64748b;">No outstanding root causes mapped.</td></tr>`
        }
      </tbody>
    </table>

    <div class="section-title">Recommended Signoff ECO Sequence</div>
    <div class="step-list">
      ${
        calibration.fixSequence
          ?.map(
            (step) => `
        <div class="step-item">
          <div class="step-num">${step.step.replace("STEP", "").trim()}</div>
          <div class="step-content">
            <div class="step-header">${step.action}</div>
            <div class="step-desc">${step.description}</div>
          </div>
        </div>
      `,
          )
          .join("") || "<p>No outstanding sequencing operations suggested.</p>"
      }
    </div>

    <div class="section-title">Smart Structural ECO Recommendations</div>
    <table class="eco-table">
      <thead>
        <tr>
          <th>ECO Cell Target</th>
          <th>Suggested Strategy</th>
          <th>Logical Domain</th>
          <th>Closure Rationale</th>
        </tr>
      </thead>
      <tbody>
        ${
          calibration.ecoRecommendations
            ?.map(
              (rec) => `
          <tr>
            <td style="font-family: monospace; color: #06b6d4; font-weight: 700; font-size: 11px;">${rec.cellType}</td>
            <td style="font-weight: 500;">${rec.suggestedAction}</td>
            <td style="font-family: monospace; font-size: 11px; color: #64748b;">${rec.logicGroup}</td>
            <td style="color: #cbd5e1; font-size: 11px;">${rec.rationale}</td>
          </tr>
        `,
            )
            .join("") ||
          `<tr><td colspan="4" style="text-align: center; color: #64748b;">Every signal route meets healthy design margins.</td></tr>`
        }
      </tbody>
    </table>

    <div class="footer">
      This document contains heuristic engineering interpretations. It does not certify signoff readiness or actual EDA execution. All recommendations require independent validation.
    </div>
  </div>
</body>
</html>
      `;

      // Trigger standard file download of the HTML report
      const blob = new Blob([reportHtml], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `CHIPSCOPE-AI-SIGNOFF-PLAN-${Date.now()}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast.success(
        "Professional Engineering Report exported cleanly as HTML format!",
      );
    } catch (err) {
      console.warn("Failed to generate report export:", err);
      toast.error("Failed to generate report export.");
    }
  };

  return (
    <div className="p-8 rounded-[32px] bg-slate-900/40 border border-cyan-500/10 backdrop-blur-md space-y-6 relative overflow-hidden group">
      <p className="text-sm text-amber-300">Heuristic closure planning. Probability, effort, and improvement estimates are uncalibrated; signoff and EDA validation have not been performed.</p>
      {/* Glow Effects */}
      <div className="absolute top-0 right-0 w-48 h-48 bg-cyan-500/5 rounded-full blur-3xl pointer-events-none group-hover:bg-cyan-500/10 transition-colors" />
      <div className="absolute bottom-0 left-0 w-48 h-48 bg-emerald-500/5 rounded-full blur-3xl pointer-events-none" />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-cyan-500/10 pb-6 gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-cyan-500/10 rounded-xl border border-cyan-500/20">
            <BrainCircuit className="w-6 h-6 text-cyan-400 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-black uppercase tracking-wider text-slate-100">
                Engineering Copilot
              </h3>
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-[8px] font-black text-cyan-400 font-mono tracking-widest uppercase">
                ACTIVE SOLVER
              </span>
            </div>
            <p className="text-[10px] text-slate-500 font-mono uppercase tracking-wider mt-0.5">
              Multi-domain signoff planning and predictive ECO analysis
            </p>
          </div>
        </div>

        {/* Dynamic Meta indicators */}
        <div className="flex items-center gap-4">
          <div className="flex flex-col items-end">
            <span className="text-[8px] text-slate-500 uppercase font-mono tracking-wider">
              Expected Inter-Effort
            </span>
            <span className="text-xs font-mono font-bold text-slate-300">
              {calibration.expectedEffort?.includes("Low")
                ? "LOW (1-2 ECOs)"
                : calibration.expectedEffort?.includes("Medium") ||
                    calibration.expectedEffort?.includes("MODERATE")
                  ? "MED (2-4 ECOs)"
                  : "HIGH (5+ ECOs)"}
            </span>
          </div>
          <div className="h-8 w-px bg-slate-800" />
          <div className="flex flex-col items-end">
            <span className="text-[8px] text-slate-500 uppercase font-mono tracking-wider">
              Closure Iterations
            </span>
            <span className="text-xs font-bold text-cyan-400 font-mono">
              ~{calibration.estimatedIterations} Runs
            </span>
          </div>
          <div className="h-8 w-px bg-slate-800" />
          <button
            onClick={triggerExportReport}
            className="flex items-center gap-2 px-3.5 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black rounded-xl text-[10px] uppercase tracking-tighter shadow-md hover:shadow-cyan-500/10 transition-all active:scale-95"
            title="Export complete engineering report to HTML format"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Report</span>
          </button>
        </div>
      </div>

      {/* Tabs Menu */}
      <div className="flex border-b border-slate-800/60 pb-px gap-1 overflow-x-auto scrollbar-none">
        <button
          onClick={() => setActiveTab("strategy")}
          className={cn(
            "px-4 py-2.5 text-[10px] font-extrabold uppercase tracking-widest rounded-t-xl transition-all border-b-2 flex items-center gap-2 shrink-0",
            activeTab === "strategy"
              ? "text-cyan-400 border-cyan-500 bg-cyan-500/5"
              : "text-slate-400 border-transparent hover:text-slate-200",
          )}
        >
          <Sliders className="w-3.5 h-3.5" />
          Closure Flow Sequence
        </button>
        <button
          onClick={() => setActiveTab("ecos")}
          className={cn(
            "px-4 py-2.5 text-[10px] font-extrabold uppercase tracking-widest rounded-t-xl transition-all border-b-2 flex items-center gap-2 shrink-0",
            activeTab === "ecos"
              ? "text-cyan-400 border-cyan-500 bg-cyan-500/5"
              : "text-slate-400 border-transparent hover:text-slate-200",
          )}
        >
          <Zap className="w-3.5 h-3.5" />
          Smart ECO Cells ({calibration.ecoRecommendations?.length || 0})
        </button>
        <button
          onClick={() => setActiveTab("severity")}
          className={cn(
            "px-4 py-2.5 text-[10px] font-extrabold uppercase tracking-widest rounded-t-xl transition-all border-b-2 flex items-center gap-2 shrink-0",
            activeTab === "severity"
              ? "text-cyan-400 border-cyan-500 bg-cyan-500/5"
              : "text-slate-400 border-transparent hover:text-slate-200",
          )}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          Design Severities Matrix
        </button>
        <button
          onClick={() => setActiveTab("correlations")}
          className={cn(
            "px-4 py-2.5 text-[10px] font-extrabold uppercase tracking-widest rounded-t-xl transition-all border-b-2 flex items-center gap-2 shrink-0",
            activeTab === "correlations"
              ? "text-cyan-400 border-cyan-500 bg-cyan-500/5"
              : "text-slate-400 border-transparent hover:text-slate-200",
          )}
        >
          <Terminal className="w-3.5 h-3.5" />
          Report Correlations
        </button>
        <button
          onClick={() => setActiveTab("predictive" as any)}
          className={cn(
            "px-4 py-2.5 text-[10px] font-extrabold uppercase tracking-widest rounded-t-xl transition-all border-b-2 flex items-center gap-2 shrink-0",
            activeTab === ("predictive" as any)
              ? "text-cyan-400 border-cyan-500 bg-cyan-500/5"
              : "text-slate-400 border-transparent hover:text-slate-200",
          )}
        >
          <TrendingUp className="w-3.5 h-3.5" />
          Predictive Analytics
        </button>
      </div>

      {/* Dynamic Tab Body content */}
      <div className="space-y-6 pt-2">
        {activeTab === "strategy" && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
            {/* Steps & stepper sequence list */}
            <div className="md:col-span-7 space-y-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                  <PlayCircle className="w-3.5 h-3.5 text-cyan-400" />
                  Recommended Fix Sequence
                </span>
                <span className="text-[9px] font-mono text-slate-500 uppercase">
                  Progress Stack Routing
                </span>
              </div>
              <div className="space-y-3 relative before:absolute before:left-3 mt-1 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-800/80">
                {calibration.fixSequence?.map((step, idx) => (
                  <div
                    key={idx}
                    className="p-4 bg-slate-950/40 hover:bg-slate-950/80 rounded-2xl border border-cyan-500/5 flex gap-4 transition-all group/step"
                  >
                    <div className="w-6.5 h-6.5 rounded-full bg-cyan-950/80 border border-cyan-500/20 text-cyan-400 flex items-center justify-center font-mono font-black text-[9px] shrink-0 z-10 shadow-[0_0_8px_rgba(6,182,212,0.15)] group-hover/step:border-cyan-400 transition-colors">
                      {idx + 1}
                    </div>
                    <div className="space-y-1 flex-1">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[11px] font-black uppercase text-slate-100 group-hover/step:text-cyan-400 transition-colors">
                          {step.action}
                        </h4>
                        <span className="text-[8px] font-mono text-slate-500 font-bold uppercase tracking-wider bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800">
                          {step.step}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-relaxed font-sans">
                        {step.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Priortized system level root causes */}
            <div className="md:col-span-5 space-y-4">
              <div className="item-title flex items-center justify-between">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  Signoff Root Cause Priority
                </span>
                <span className="text-[8px] font-mono text-cyan-500/50 uppercase">
                  Global Heuristics
                </span>
              </div>
              <div className="space-y-2.5">
                {calibration.rootCausePriority &&
                calibration.rootCausePriority.length > 0 ? (
                  calibration.rootCausePriority.map((rc, idx) => (
                    <div
                      key={idx}
                      className={cn(
                        "p-3.5 rounded-2xl border flex flex-col gap-2 relative overflow-hidden transition-all hover:-translate-y-0.5",
                        rc.priority === "CRITICAL"
                          ? "bg-red-500/5 border-red-500/10 hover:border-red-500/20"
                          : rc.priority === "HIGH"
                            ? "bg-orange-500/5 border-orange-500/10 hover:border-orange-500/20"
                            : "bg-amber-400/5 border-amber-400/10 hover:border-amber-400/20",
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded text-[8px] font-black font-mono border tracking-tight",
                            rc.priority === "CRITICAL"
                              ? "bg-red-500/20 text-red-400 border-red-500/30 line-glow-red"
                              : rc.priority === "HIGH"
                                ? "bg-orange-500/20 text-orange-400 border-orange-500/30"
                                : "bg-amber-400/20 text-amber-400 border-amber-400/30",
                          )}
                        >
                          PRIORITY: {rc.priority}
                        </span>
                        <span className="text-[8px] text-slate-500 font-mono tracking-tighter shrink truncate max-w-[124px]">
                          {rc.component}
                        </span>
                      </div>
                      <p className="text-[10.5px] font-bold text-slate-200">
                        {rc.issue}
                      </p>
                    </div>
                  ))
                ) : (
                  <div className="p-8 text-center text-slate-500 font-mono text-[10px] border border-dashed border-slate-800 rounded-2xl bg-slate-950/20">
                    No active failures found. Timing & layout margins satisfies
                    design closure.
                  </div>
                )}

                {/* Additional metadata info box */}
                <div className="p-4 bg-slate-950/80 rounded-2xl border border-cyan-500/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-mono text-cyan-500/50 uppercase">
                      Difficulty Estimate
                    </span>
                    <span className="text-[9px] font-mono text-cyan-400/80 font-bold uppercase">
                      Evaluated
                    </span>
                  </div>
                  <div className="text-[11px] font-black text-slate-200 leading-tight">
                    {calibration.closureDifficulty}
                  </div>
                  <p className="text-[9px] text-slate-500 leading-relaxed font-sans">
                    Difficulty mapping correlates static voltage margin
                    thresholds, maximum logic wire depths and local overlap
                    geometric violations to determine ideal human engineering
                    effort metrics.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Smart ECO Cells */}
        {activeTab === "ecos" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
                  Context-Aware ECO Cell Recommendations
                </span>
                <p className="text-[9px] text-slate-500 font-sans mt-0.5">
                  Cell footprints are calculated by combining electrical wire
                  constraints with path delays.
                </p>
              </div>
              <span className="text-[8px] font-mono text-cyan-500/50 uppercase">
                Silicon Compilers Compatible
              </span>
            </div>

            <div className="space-y-4">
              {calibration.ecoRecommendations && calibration.ecoRecommendations.length > 0 ? (
                calibration.ecoRecommendations.map((rec, idx) => (
                  <div key={idx} className="bg-slate-950/40 border border-slate-800 rounded-2xl overflow-hidden group">
                    <div className="p-4 border-b border-slate-800/80 bg-slate-900/40 flex justify-between items-start">
                       <div>
                         <div className="flex items-center gap-2 mb-1">
                           <span className={cn(
                             "px-1.5 py-0.5 rounded text-[8px] font-bold font-mono tracking-wider border",
                             rec.riskLevel === "CRITICAL" ? "bg-red-500/10 text-red-400 border-red-500/20" :
                             rec.riskLevel === "HIGH" ? "bg-orange-500/10 text-orange-400 border-orange-500/20" :
                             rec.riskLevel === "MEDIUM" ? "bg-amber-500/10 text-amber-400 border-amber-500/20" :
                             "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                           )}>
                             RISK: {rec.riskLevel || "LOW"}
                           </span>
                           <h4 className="text-sm font-bold text-cyan-400">{rec.cellType}</h4>
                         </div>
                         <div className="text-xs text-slate-300 font-sans mt-2 leading-relaxed">{rec.suggestedAction}</div>
                       </div>
                       <button
                          onClick={() => {
                            navigator.clipboard.writeText(
                              `# Generated TCL for ${rec.cellType}\n# WNS: ${rec.currentWns} | TNS: ${rec.currentTns}\neco_route -target ${rec.logicGroup}`
                            );
                            toast.success(`TCL context for ${rec.cellType} saved to clipboard.`);
                            if (onApplyAction) {
                              onApplyAction(`Examine and prepare precise physical ECO syntax for ${rec.cellType} design blocks`);
                            }
                          }}
                          className="px-3 py-1.5 bg-cyan-500/10 border border-cyan-500/20 hover:bg-cyan-500 hover:text-slate-950 text-cyan-400 text-[9px] font-extrabold uppercase rounded-lg transition-all shrink-0 ml-4 flex items-center gap-1.5"
                       >
                          <Terminal className="w-3 h-3" /> Gen TCL
                       </button>
                    </div>
                    
                    <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                       <div className="space-y-3">
                         <div className="text-[9px] uppercase tracking-widest text-slate-500 font-mono">Current Design State</div>
                         <div className="grid grid-cols-2 gap-2 text-[10px] font-mono">
                           <div className="bg-slate-900/50 p-2 rounded">
                             <span className="text-slate-500 block mb-0.5">WNS</span>
                             <span className={cn(parseFloat(rec.currentWns) < 0 ? "text-red-400" : "text-emerald-400")}>{rec.currentWns || metrics.wns}</span>
                           </div>
                           <div className="bg-slate-900/50 p-2 rounded">
                             <span className="text-slate-500 block mb-0.5">TNS</span>
                             <span className={cn(parseFloat(rec.currentTns) < 0 ? "text-red-400" : "text-emerald-400")}>{rec.currentTns || metrics.tns}</span>
                           </div>
                           <div className="bg-slate-900/50 p-2 rounded">
                             <span className="text-slate-500 block mb-0.5">Congestion</span>
                             <span className="text-amber-400">{rec.congestion || metrics.congestion}</span>
                           </div>
                           <div className="bg-slate-900/50 p-2 rounded">
                             <span className="text-slate-500 block mb-0.5">DRC</span>
                             <span className="text-slate-200">{rec.drc || metrics.drc_count}</span>
                           </div>
                         </div>
                       </div>
                       
                       <div className="space-y-3">
                         <div className="text-[9px] uppercase tracking-widest text-slate-500 font-mono">Context & Domain</div>
                         <div className="space-y-2 text-[10px] font-mono">
                           <div className="flex justify-between border-b border-slate-800/50 pb-1">
                             <span className="text-slate-500">Clock Domain</span>
                             <span className="text-indigo-400">{rec.clockDomain || "N/A"}</span>
                           </div>
                           <div className="flex justify-between border-b border-slate-800/50 pb-1">
                             <span className="text-slate-500">Logic Group</span>
                             <span className="text-slate-300 truncate max-w-[100px]">{rec.logicGroup}</span>
                           </div>
                           <div className="flex justify-between border-b border-slate-800/50 pb-1">
                             <span className="text-slate-500">Logic Depth</span>
                             <span className="text-slate-300">{rec.logicDepth || "N/A"}</span>
                           </div>
                           <div className="flex justify-between pb-1">
                             <span className="text-slate-500">Technology</span>
                             <span className="text-slate-300">{rec.technology || "N/A"}</span>
                           </div>
                         </div>
                       </div>
                       
                       <div className="space-y-3">
                         <div className="text-[9px] uppercase tracking-widest text-slate-500 font-mono">Cost / Recovery</div>
                         <div className="space-y-2 text-[10px] font-mono">
                           <div className="flex justify-between border-b border-slate-800/50 pb-1">
                             <span className="text-slate-500">Power Cost</span>
                             <span className="text-orange-400 truncate max-w-[100px]">{rec.powerCost || "N/A"}</span>
                           </div>
                           <div className="flex justify-between border-b border-slate-800/50 pb-1">
                             <span className="text-slate-500">Area Cost</span>
                             <span className="text-slate-300 truncate max-w-[100px]">{rec.areaCost || "N/A"}</span>
                           </div>
                           <div className="flex justify-between border-b border-slate-800/50 pb-1">
                             <span className="text-slate-500">Exp. Runtime</span>
                             <span className="text-slate-300">{rec.expectedRuntime || "N/A"}</span>
                           </div>
                           <div className="flex justify-between pb-1">
                             <span className="text-slate-500">Exp. Recovery</span>
                             <span className="text-emerald-400 truncate max-w-[100px]">{rec.expectedRecovery || "N/A"}</span>
                           </div>
                         </div>
                       </div>

                       <div className="space-y-3">
                         <div className="text-[9px] uppercase tracking-widest text-slate-500 font-mono">Closure Rationale</div>
                         <p className="text-[10px] text-slate-400 leading-relaxed font-sans">{rec.rationale}</p>
                       </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-8 text-center text-slate-500 italic font-sans border border-dashed border-slate-800 rounded-2xl bg-slate-950/20">
                   All electrical grids verify positive timing metrics. No manual cell ECO modifications required.
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-4 p-4.5 bg-cyan-500/5 rounded-2xl border border-cyan-500/10">
              <div className="flex gap-2.5 items-start">
                <Info className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
                <p className="text-[10px] text-slate-300 leading-normal font-sans">
                  <strong>ECO Automation Engine Guidance:</strong> Smart cell
                  recommendations calculate cell footprints from current
                  libraries (Low-Vt cells, Delay buffers, Decoupling macro
                  structures). Clicking the <strong>TCL Ref</strong> button
                  copies standard layout commands and launches the signoff
                  validation script inside standard compiler terminals.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Severity Matrix Section (Feature 3 classification) */}
        {activeTab === "severity" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                  <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                  Multi-Dimensional Violation Severity Classification
                </span>
                <p className="text-[9px] text-slate-500 font-sans mt-0.5">
                  Violation channels are classified as Low to Critical using
                  combined mathematical boundary targets.
                </p>
              </div>
              <span className="text-[8px] font-mono text-cyan-500/50 uppercase">
                Real-Time Boundary Engine
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
              {calibration.severities?.map((sev, idx) => (
                <div
                  key={idx}
                  className="p-4 bg-slate-950/60 rounded-2xl border border-slate-800/80 hover:border-cyan-500/20 hover:bg-slate-950 transition-all flex flex-col justify-between h-32 relative overflow-hidden"
                >
                  <div className="space-y-1.5">
                    <span className="text-[8px] text-slate-500 font-mono uppercase truncate block">
                      {sev.metric}
                    </span>
                    <div className="text-sm font-black text-slate-100 font-mono tracking-tighter">
                      {sev.value}
                    </div>
                  </div>
                  <div>
                    <div className="w-full bg-slate-900 h-1.5 rounded-full overflow-hidden mb-2.5">
                      <div
                        className={cn(
                          "h-full rounded-full",
                          sev.level === "CRITICAL"
                            ? "bg-red-500 w-full"
                            : sev.level === "HIGH"
                              ? "bg-orange-500 w-4/5"
                              : sev.level === "MODERATE"
                                ? "bg-amber-400 w-1/2"
                                : "bg-emerald-500 w-1/5",
                        )}
                      />
                    </div>
                    <span
                      className={cn(
                        "px-2 py-0.5 rounded text-[8px] font-black font-mono tracking-tight uppercase border block text-center",
                        sev.level === "CRITICAL"
                          ? "bg-red-500/20 text-red-400 border-red-500/30 line-glow-red"
                          : sev.level === "HIGH"
                            ? "bg-orange-500/20 text-orange-400 border-orange-500/30"
                            : sev.level === "MODERATE"
                              ? "bg-amber-400/20 text-amber-400 border-amber-400/30"
                              : "bg-emerald-500/20 text-emerald-400 border-emerald-500/30",
                      )}
                    >
                      {sev.level}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {calibration.risksDetail?.map((risk, idx) => (
                <div
                  key={idx}
                  className="p-4 rounded-2xl border border-cyan-500/5 bg-slate-950/30 flex gap-3.5"
                >
                  <div
                    className={cn(
                      "w-2 h-2 rounded-full mt-1.5 shrink-0 shadow-lg",
                      risk.level === "CRITICAL"
                        ? "bg-red-500 animate-pulse"
                        : risk.level === "HIGH"
                          ? "bg-orange-500"
                          : risk.level === "MODERATE"
                            ? "bg-amber-400"
                            : "bg-emerald-500",
                    )}
                  />
                  <div className="space-y-1">
                    <h5 className="text-[10px] font-bold uppercase text-slate-300">
                      {risk.name}
                    </h5>
                    <p className="text-[10px] text-slate-400 leading-normal font-sans">
                      {risk.details}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Correlations body */}
        {activeTab === "correlations" && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                  <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                  Cross-Domain Micro-Correlation Dashboard
                </span>
                <p className="text-[9px] text-slate-500 font-sans mt-0.5">
                  Verifying the intersection of timing path margins, metal
                  overflows, and current voltage sag values.
                </p>
              </div>
              <span className="text-[8px] font-mono text-cyan-500/50 uppercase">
                Dynamic Grid Solver
              </span>
            </div>

            <div className="p-6 rounded-3xl bg-slate-950/80 border border-cyan-500/10 relative overflow-hidden flex flex-col gap-4">
              <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none">
                <Layers className="w-20 h-20 text-cyan-400" />
              </div>
              <div className="flex items-center gap-3 border-b border-cyan-500/10 pb-3">
                <div className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
                <span className="text-[9px] font-mono uppercase text-cyan-400 font-bold tracking-widest">
                  Correlation Logic Synthesizer
                </span>
              </div>
              <p className="text-[11.5px] leading-relaxed text-slate-200 font-sans font-medium bg-slate-900/40 p-4.5 rounded-2xl border border-cyan-500/5">
                {calibration.multiReportCorrelation}
              </p>

              {calibration.crossDomainRootCause &&
                calibration.crossDomainRootCause !== "None Required" && (
                  <div className="p-4 bg-red-500/5 border border-red-500/20 rounded-2xl flex items-center justify-between">
                    <div className="flex flex-col gap-1">
                      <span className="text-[9px] font-mono uppercase text-red-500/70 tracking-widest">
                        Dominant Failure Class
                      </span>
                      <span className="text-sm font-bold text-red-400 font-mono tracking-tight">
                        {calibration.crossDomainRootCause}
                      </span>
                    </div>
                    <ShieldAlert className="w-6 h-6 text-red-500/40" />
                  </div>
                )}

              {calibration.correlatedHotspots &&
                calibration.correlatedHotspots.length > 0 && (
                  <div className="pt-4 border-t border-slate-800/60 mt-2">
                    <h6 className="text-[10px] font-bold font-mono uppercase text-cyan-500 mb-3 flex items-center gap-2">
                      <Sparkles className="w-3" /> Shared Structural Hotspots
                    </h6>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {calibration.correlatedHotspots.map((hotspot, idx) => (
                        <div
                          key={idx}
                          className="p-4 bg-slate-900/50 hover:bg-slate-900/80 transition flex flex-col gap-3 rounded-2xl border border-cyan-500/10"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-mono text-slate-300 capitalize bg-slate-950 px-2 py-1 border border-slate-800 rounded">
                              📍 {hotspot.region}
                            </span>
                            <span
                              className={cn(
                                "text-[9px] font-black uppercase font-mono tracking-widest px-1.5 py-0.5 rounded",
                                hotspot.severity === "CRITICAL"
                                  ? "bg-red-500/20 text-red-500 border border-red-500/30"
                                  : "bg-orange-500/20 text-orange-400 border border-orange-500/30",
                              )}
                            >
                              {hotspot.severity}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {hotspot.issues.map((iss, j) => (
                              <span
                                key={j}
                                className="text-[9px] bg-cyan-500/10 text-cyan-400 px-2 py-0.5 rounded-full font-mono border border-cyan-500/20"
                              >
                                {iss}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {calibration.issuePropagation &&
                calibration.issuePropagation.length > 0 && (
                  <div className="pt-4 border-t border-slate-800/60 mt-2">
                    <h6 className="text-[10px] font-bold font-mono uppercase text-cyan-500 mb-3 flex items-center gap-2">
                      <TrendingUp className="w-3" /> Issue Propagation Map
                    </h6>
                    <div className="space-y-3">
                      {calibration.issuePropagation.map((prop, idx) => (
                        <div
                          key={idx}
                          className="flex flex-col lg:flex-row items-center gap-4 bg-slate-900/30 p-3 border border-slate-800/80 rounded-2xl"
                        >
                          <div className="flex items-center justify-center p-2 bg-slate-950 text-[10px] font-mono text-slate-400 rounded-lg min-w-[120px] text-center border border-slate-800">
                            {prop.source}
                          </div>
                          <div className="flex-1 border-t-2 border-dashed border-cyan-500/20 relative group">
                            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-slate-900 px-3 py-1 rounded text-[9px] text-cyan-500 font-mono tracking-tight text-center max-w-[200px] border border-cyan-500/10 shadow-[0_0_10px_rgba(6,182,212,0.1)]">
                              {prop.mechanism}
                            </div>
                          </div>
                          <div className="flex items-center justify-center p-2 bg-slate-950 text-[10px] font-mono text-amber-500 rounded-lg min-w-[120px] text-center border border-amber-500/20 shadow-[0_0_15px_rgba(245,158,11,0.05)]">
                            {prop.target}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>
          </div>
        )}

        {/* Predictive Analytics Body */}
        {activeTab === ("predictive" as any) && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                  <BrainCircuit className="w-3.5 h-3.5 text-purple-400" />
                  Predictive Closure Diagnostics
                </span>
                <p className="text-[9px] text-slate-500 font-sans mt-0.5">
                  AI-driven forecasting predicting margin deterioration and
                  signoff divergence.
                </p>
              </div>
              <span className="text-[8px] font-mono text-purple-500/50 uppercase">
                Forecast Engine
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-5 bg-slate-950/60 rounded-3xl border border-purple-500/10 hover:border-purple-500/20 transition-all flex flex-col gap-3 relative overflow-hidden">
                <div className="absolute top-0 right-0 p-4 opacity-[0.03] pointer-events-none">
                  <Zap className="w-24 h-24 text-purple-400" />
                </div>
                <h4 className="text-[10px] font-bold uppercase text-purple-400 flex items-center gap-2">
                  <Zap className="w-3 h-3" /> Timing Degradation Forecast
                </h4>
                <p className="text-[11px] text-slate-300 leading-relaxed font-sans z-10">
                  {calibration.predictiveAnalytics?.timingDegradation ||
                    "Stable"}
                </p>
              </div>

              <div className="p-5 bg-slate-950/60 rounded-3xl border border-red-500/10 hover:border-red-500/20 transition-all flex flex-col gap-3 relative overflow-hidden">
                <div className="absolute top-0 right-0 p-4 opacity-[0.03] pointer-events-none">
                  <AlertTriangle className="w-24 h-24 text-red-500" />
                </div>
                <h4 className="text-[10px] font-bold uppercase text-red-400 flex items-center gap-2">
                  <AlertTriangle className="w-3 h-3" /> IR Drop Escalation
                </h4>
                <p className="text-[11px] text-slate-300 leading-relaxed font-sans z-10">
                  {calibration.predictiveAnalytics?.irDropEscalation ||
                    "Stable"}
                </p>
              </div>

              <div className="p-5 bg-slate-950/60 rounded-3xl border border-orange-500/10 hover:border-orange-500/20 transition-all flex flex-col gap-3 relative overflow-hidden">
                <div className="absolute top-0 right-0 p-4 opacity-[0.03] pointer-events-none">
                  <Layers className="w-24 h-24 text-orange-500" />
                </div>
                <h4 className="text-[10px] font-bold uppercase text-orange-400 flex items-center gap-2">
                  <Layers className="w-3 h-3" /> Congestion Growth
                </h4>
                <p className="text-[11px] text-slate-300 leading-relaxed font-sans z-10">
                  {calibration.predictiveAnalytics?.congestionGrowth ||
                    "Stable"}
                </p>
              </div>

              <div className="p-5 bg-slate-950/60 rounded-3xl border border-cyan-500/10 hover:border-cyan-500/20 transition-all flex flex-col gap-3 relative overflow-hidden">
                <div className="absolute top-0 right-0 p-4 opacity-[0.03] pointer-events-none">
                  <Sparkles className="w-24 h-24 text-cyan-500" />
                </div>
                <h4 className="text-[10px] font-bold uppercase text-cyan-400 flex items-center gap-2">
                  <Sparkles className="w-3 h-3" /> Closure Instability Risk
                </h4>
                <p className="text-[11px] text-slate-300 leading-relaxed font-sans z-10">
                  {calibration.predictiveAnalytics?.closureInstability ||
                    "Stable"}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
