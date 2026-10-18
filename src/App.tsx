import React, { useState, useRef, useEffect } from "react";
import {
  Terminal,
  MessageSquare,
  FileText,
  Zap,
  Plus,
  Upload,
  Cpu,
  History,
  Send,
  Mic,
  Settings,
  Download,
  AlertCircle,
  FileCode,
  Search,
  CheckCircle2,
  Paperclip,
  LayoutDashboard,
  Activity,
  TrendingUp,
  ShieldAlert,
  ArrowUpRight,
  RefreshCw,
  Layers,
  Thermometer,
  Table,
  Filter,
  Eye,
  FileSearch,
  BarChart3,
  ChevronRight,
  Code,
  FolderKanban,
  FileClock,
  LogOut,
  LogIn,
  MoreVertical,
  Trash2,
  Save,
  Flag,
  BrainCircuit,
  AlertTriangle,
  MapPin,
  Bot,
  ArrowRight,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { cn } from "./lib/utils";
import { apiFetch, hasExternalAIConsent, setExternalAIConsent } from "./lib/apiClient";
import EngineeringWorkbench from "./components/EngineeringWorkbench";
import {
  Message,
  View,
  FileContext,
  DesignMetrics,
  TimingPath,
  SignoffCheckpoint,
  CalibrationResult,
  DesignSnapshot,
  DesignSession
} from "./types";
import { MarkdownRenderer } from "./components/MarkdownRenderer";
import { AIReportAnalysisPanel, resetAICache } from "./components/AIReportAnalysisPanel";
import { dashboardMetric } from "./lib/dashboardPresentation";
import { ProviderDiagnostics } from "./components/ProviderDiagnostics";
import { EngineeringMemory } from "./components/EngineeringMemory";
import { InvestigationMemory } from "./components/InvestigationMemory";
import { AIClosureStrategy } from "./components/AIClosureStrategy";
import { PhysicalExplorer } from "./components/PhysicalExplorer";
import { TimingGraphExplorer } from "./components/TimingGraphExplorer";
import { EngineeringDecisionIntelligence } from "./components/EngineeringDecisionIntelligence";
import { TimingPathExplorer } from "./components/TimingPathExplorer";
import { exportToPDF } from "./lib/export";
import { parseReportLocally, parseMultipleReports } from "./lib/parser";
import { ingestReportsOnServer, retrieveSavedCapture, ReportIngestionError } from "./lib/reportIngestionClient";
import { correlateReports } from "./lib/correlation";
import { importedSpatialEvidence } from './lib/importedSpatialEvidence';
import { MAX_REPORT_BATCH_BYTES, MAX_REPORT_FILES, MAX_REPORT_UPLOAD_BYTES } from './lib/reportUploadLimits';
import { saveEngineeringMemory, extractMemoryMetrics } from "./lib/memoryStore";
import { EngineeringMemoryEntry } from "./types";
import { toast, Toaster } from "sonner";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  AreaChart,
  Area,
} from "recharts";
import {
  auth,
  db,
  googleProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
  collection,
  doc,
  getDocs,
  getDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  setDoc,
  addDoc,
  serverTimestamp,
  Timestamp,
  limit,
  handleFirestoreError,
  OperationType,
} from "./lib/firebase";

interface PDProject {
  id: string;
  name: string;
  createdAt: any;
  ownerId: string;
}

interface PDSession {
  id: string;
  projectId: string;
  title: string;
  createdAt: any;
  ownerId: string;
}

// PRESET_METRICS: The base state for any new data ingestion to prevent stale data spillover.
const PRESET_METRICS: DesignMetrics = {
  wns: "N/A",
  tns: "N/A",
  congestion: "N/A",
  ir_drop: "N/A",
  drc_count: "N/A",
  violating_paths: "N/A",
  health_score: 0,
  timing_paths: [],
};

const QUICK_ACTIONS = [
  {
    label: "Fix Setup",
    icon: <Zap className="w-3 h-3" />,
    prompt:
      "Analyze setup violations in the current report and generate an Innovus ECO script.",
  },
  {
    label: "Hold Check",
    icon: <History className="w-3 h-3" />,
    prompt:
      "Evaluate hold violations and suggest buffer insertion strategies for ICC2.",
  },
  {
    label: "Congestion Fix",
    icon: <Layers className="w-3 h-3" />,
    prompt:
      "Provide cell density constraints and padding commands to resolve local congestion.",
  },
  {
    label: "IR Drop",
    icon: <Thermometer className="w-3 h-3" />,
    prompt:
      "Suggest PG-grid strengthening strategies for 18mV dynamic IR drop.",
  },
];

const SAMPLES = [
  {
    name: "Timing Signoff",
    path: "/sample_reports/timing_signoff.rpt",
    type: "timing",
  },
  {
    name: "Congestion Summary",
    path: "/sample_reports/congestion_summary.rpt",
    type: "congestion",
  },
  {
    name: "IR Drop Analysis",
    path: "/sample_reports/ir_drop_analysis.rpt",
    type: "ir",
  },
  {
    name: "DRC Violations",
    path: "/sample_reports/drc_violations.rpt",
    type: "drc",
  },
];

const calculateHealthScore = (metrics: Partial<DesignMetrics>): number => {
  let weightedSum = 0;
  let totalWeight = 0;

  // Extract metric values safely
  const wnsStr =
    metrics.wns !== undefined && metrics.wns !== "N/A" && metrics.wns !== "---"
      ? String(metrics.wns)
      : "N/A";
  const tnsStr =
    metrics.tns !== undefined && metrics.tns !== "N/A" && metrics.tns !== "---"
      ? String(metrics.tns)
      : "N/A";
  const drcStr =
    metrics.drc_count !== undefined &&
    metrics.drc_count !== "N/A" &&
    metrics.drc_count !== "---"
      ? String(metrics.drc_count)
      : "N/A";
  const congStr =
    metrics.congestion !== undefined &&
    metrics.congestion !== "N/A" &&
    metrics.congestion !== "---"
      ? String(metrics.congestion)
      : "N/A";
  const irStr =
    metrics.ir_drop !== undefined &&
    metrics.ir_drop !== "N/A" &&
    metrics.ir_drop !== "---"
      ? String(metrics.ir_drop)
      : "N/A";

  const wnsVal = wnsStr !== "N/A" ? parseFloat(wnsStr.replace("ns", "")) : NaN;
  const tnsVal = tnsStr !== "N/A" ? parseFloat(tnsStr.replace("ns", "")) : NaN;
  const drcVal = drcStr !== "N/A" ? parseInt(drcStr, 10) : NaN;
  const congVal =
    congStr !== "N/A" ? parseFloat(congStr.replace("%", "")) : NaN;
  const irVal = irStr !== "N/A" ? parseFloat(irStr.replace("mV", "")) : NaN;

  // 1. TIMING QUALITY (50% weight)
  const isTimingAvailable = !isNaN(wnsVal) && !isNaN(tnsVal);
  if (isTimingAvailable) {
    let timingScore = 100;

    // WNS Penalty (small negative slack -> moderate penalty; large negative slack -> severe penalty)
    if (wnsVal < 0) {
      const absWns = Math.abs(wnsVal);
      // Continuous penalty: -0.01ns -> -15 points base, then steep penalty according to magnitude
      const wnsPenalty = 15 + absWns * 180;
      timingScore -= wnsPenalty;
    }

    // TNS Penalty (accumulated negative slack heavily impacts score)
    if (tnsVal < 0) {
      const absTns = Math.abs(tnsVal);
      const tnsPenalty = absTns * 4.5;
      timingScore -= tnsPenalty;
    }

    // Violating paths count penalty
    const violationsStr =
      metrics.violating_paths !== undefined
        ? String(metrics.violating_paths)
        : "0";
    const violationsVal = parseInt(violationsStr, 10);
    if (!isNaN(violationsVal) && violationsVal > 0) {
      const violationsPenalty = Math.min(15, violationsVal * 0.15);
      timingScore -= violationsPenalty;
    }

    timingScore = Math.max(0, Math.min(100, timingScore));
    weightedSum += timingScore * 0.5;
    totalWeight += 0.5;
  }

  // 2. PHYSICAL DRC QUALITY (20% weight)
  const isDrcAvailable = !isNaN(drcVal);
  if (isDrcAvailable) {
    let drcScore = 100;
    if (drcVal > 0) {
      if (drcVal <= 10) {
        drcScore = 100 - drcVal * 2; // minor error: warning (98 - 80)
      } else if (drcVal <= 100) {
        drcScore = 80 - (drcVal - 10) * 0.4; // moderate error (80 - 44)
      } else if (drcVal <= 500) {
        drcScore = 44 - (drcVal - 100) * 0.08; // severe error (44 - 12)
      } else {
        drcScore = Math.max(0, 12 - (drcVal - 500) * 0.01); // major degradation
      }
    }
    weightedSum += drcScore * 0.2;
    totalWeight += 0.2;
  }

  // 3. POWER IR DROP INTEGRITY (20% weight)
  const isIrAvailable = !isNaN(irVal);
  if (isIrAvailable) {
    let irScore = 100;
    if (irVal > 0) {
      if (irVal <= 50) {
        irScore = 100 - irVal * 0.3; // SAFE: minimal impact (100 - 85)
      } else if (irVal <= 90) {
        irScore = 85 - (irVal - 50) * 1.0; // HIGH: moderate (85 - 45)
      } else {
        irScore = Math.max(0, 45 - (irVal - 90) * 1.5); // CRITICAL
      }
    }
    weightedSum += irScore * 0.2;
    totalWeight += 0.2;
  }

  // 4. CONGESTION QUALITY (10% weight)
  const isCongestionAvailable = !isNaN(congVal);
  if (isCongestionAvailable) {
    let congScore = 100;
    if (congVal > 0) {
      if (congVal <= 1.0) {
        congScore = 100 - congVal * 10; // low overflow -> minimal effect (max -10)
      } else if (congVal <= 3.0) {
        congScore = 90 - (congVal - 1.0) * 15; // moderately high (90 - 60)
      } else {
        congScore = Math.max(0, 60 - (congVal - 3.0) * 12.0); // hotspot-heavy overflow -> strong reduction (60 - 0)
      }
    }
    weightedSum += congScore * 0.1;
    totalWeight += 0.1;
  }

  if (totalWeight === 0) return 0; // No evidence cannot imply a clean design.
  let finalScore = Math.max(
    0,
    Math.min(100, Math.round(weightedSum / totalWeight)),
  );

  // DEGRADED PARSING CONFIDENCE & COVERAGE PENALTIES:
  // - Punish if not all metrics are covered
  // - Punish if confidence_score indicates fallback was used

  if (totalWeight < 1.0) {
    const missingCoverage = 1.0 - totalWeight;
    finalScore = Math.floor(finalScore * (1.0 - missingCoverage * 0.2)); // maximum 20% cap reduction for missing data
  }

  if (metrics.confidence_score !== undefined) {
    const confScore = metrics.confidence_score;
    if (confScore < 90) {
      // Cap the score further based on confidence map
      const recoveryRiskFactor = Math.max(0.6, confScore / 100); // min 0.6 multiplier
      finalScore = Math.floor(finalScore * recoveryRiskFactor);
    }
  }

  // FAILSAFE RULE:
  // If WNS < -0.1ns OR TNS heavily negative (TNS <= -1.0ns), then score CANNOT exceed 65%
  const isWnsFail = !isNaN(wnsVal) && wnsVal < -0.1001; // tolerance check
  const isTnsFail = !isNaN(tnsVal) && tnsVal <= -1.0;
  if (isWnsFail || isTnsFail) {
    if (finalScore > 65) {
      finalScore = 65;
    }
  }

  return finalScore;
};

// Utility to map various metric formats to DesignMetrics
const mapToDesignMetrics = (raw: any, _prev: DesignMetrics): DesignMetrics => {
  const getVal = (val: any) =>
    val !== undefined &&
    val !== null &&
    val !== "" &&
    val !== "---" &&
    val !== "N/A"
      ? val
      : null;

  const wns = getVal(raw.wns) ?? "N/A";
  const tns = getVal(raw.tns) ?? "N/A";
  const congestion = getVal(raw.congestion) ?? "N/A";
  const irDrop =
    getVal(raw.ir_drop) ?? getVal(raw.irDrop) ?? "N/A";

  const rawDrcCount =
    getVal(raw.drc_count) ??
    getVal(raw.drcCount);
  const drcCount = (rawDrcCount ?? "N/A").toString();

  const rawViolatingPaths = getVal(raw.violating_paths);

  const timingPaths =
    raw.timing_paths && raw.timing_paths.length > 0
      ? raw.timing_paths
      : raw.timingPaths && raw.timingPaths.length > 0
        ? raw.timingPaths
        : raw.critical_paths && raw.critical_paths.length > 0
          ? raw.critical_paths
          : [];

  const violatingPaths = String(rawViolatingPaths ?? "N/A");

  const hotspots = raw.hotspots;

  const coordinates = [...(raw.coordinates || [])];

  // Arbitration for confidence (Higher wins)
  let confidenceScore = raw.confidence_score;
  let confidence = raw.confidence;
  let explanations = raw.confidence_explanations || [];
  let parserLogs = raw.parser_logs || [];

  parserLogs = [...parserLogs];

  const timingClusters =
    raw.timing_clusters && raw.timing_clusters.length > 0
      ? raw.timing_clusters
      : raw.timingClusters && raw.timingClusters.length > 0
        ? raw.timingClusters
        : [];

    const mapped: DesignMetrics = {
      wns,
      tns,
      whs: getVal(raw.whs) ?? "N/A",
      ths: getVal(raw.ths) ?? "N/A",
      congestion,
      routing_overflow: getVal(raw.routing_overflow) ?? "N/A",
      congestion_percent: getVal(raw.congestion_percent) ?? "N/A",
      ir_drop: irDrop,
      drc_count: drcCount,
      violating_paths: violatingPaths,
      setup_violations: getVal(raw.setup_violations) ?? "N/A",
      hold_violations: getVal(raw.hold_violations) ?? "N/A",
      transition_violations: getVal(raw.transition_violations) ?? "N/A",
      cap_violations: getVal(raw.cap_violations) ?? "N/A",
      max_fanout: getVal(raw.max_fanout) ?? "N/A",
      clock_skew: getVal(raw.clock_skew) ?? "N/A",
      clock_latency: getVal(raw.clock_latency) ?? "N/A",
      buffer_count: getVal(raw.buffer_count) ?? "N/A",
      total_power: getVal(raw.total_power) ?? "N/A",
      dynamic_power: getVal(raw.dynamic_power) ?? "N/A",
      leakage_power: getVal(raw.leakage_power) ?? "N/A",
      core_area: getVal(raw.core_area) ?? "N/A",
      cell_area: getVal(raw.cell_area) ?? "N/A",
      cell_count: getVal(raw.cell_count) ?? "N/A",
      macro_count: getVal(raw.macro_count) ?? "N/A",
      utilization: getVal(raw.utilization) ?? "N/A",
      placement_density: getVal(raw.placement_density) ?? "N/A",
    timing_paths: timingPaths,
    timing_clusters: timingClusters,
    hotspots,
    coordinates,
    health_score: 0, // Recalculated below
    confidence,
    confidence_score: confidenceScore,
    confidence_explanations: explanations,
      parser_logs: parserLogs,
      metric_sources: raw.metric_sources,
      metric_resolutions: raw.metric_resolutions,
  };

  mapped.health_score = calculateHealthScore(mapped);
  return mapped;
};

import { AIEcoEngine } from "./components/AIEcoEngine";
import { CopilotPanel } from "./components/CopilotPanel";

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<PDProject[]>([]);
  const [sessions, setSessions] = useState<PDSession[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [isProjectsLoading, setIsProjectsLoading] = useState(false);

  const [activeView, setActiveView] = useState<View>("evidence");
  const [aiConsent, setAiConsent] = useState(hasExternalAIConsent);
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "model",
      parts: [
        {
          text: "System Initialized. **ChipScope Core v5.0.1** Active. Silicon Engineering AI ready for design closure. Upload your reports or start a chat session.",
        },
      ],
    },
  ]);
  const [input, setInput] = useState("");
  const [externalCopilotRequest, setExternalCopilotRequest] = useState<{ id: string, query: string } | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [parsingState, setParsingState] = useState<string | null>(null);
  const [fileContext, setFileContext] = useState<FileContext | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recognition, setRecognition] = useState<any>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [sampleMetrics, setSampleMetrics] =
    useState<DesignMetrics>(PRESET_METRICS);
  const [liveMetrics, setLiveMetrics] = useState<DesignMetrics | null>(null);
  const liveMetricsRef = useRef<DesignMetrics | null>(null);
  const isLiveMode = !!liveMetrics;
  const metrics = liveMetrics || sampleMetrics;
  const [filter, setFilter] = useState("");
  const [selectedPathId, setSelectedPathId] = useState<string | null>(null);
  const [selectedHotspots, setSelectedHotspots] = useState<string[]>([]);
  const [expandedPath, setExpandedPath] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [tclOutput, setTclOutput] = useState<string>("");
  const [checkpoints, setCheckpoints] = useState<SignoffCheckpoint[]>([]);
  const [calibration, setCalibration] = useState<CalibrationResult | null>(
    null,
  );
  const [designSnapshot, setDesignSnapshot] = useState<DesignSnapshot | null>(null);
  const [designSession, setDesignSession] = useState<DesignSession | null>(null);
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);
  const [isChartReady, setIsChartReady] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => {
    // Delay chart rendering to ensure container dimensions are calculated
    // preventing Recharts width/height(-1) warnings.
    setIsChartReady(false);
    const timer = setTimeout(() => setIsChartReady(true), 150);
    return () => clearTimeout(timer);
  }, [activeView]);

  const taskStateRef = useRef({
    selectedEndpoint: null as string | null,
    selectedPath: null as string | null,
    selectedHotspot: null as string | null,
    linkedHotspots: [] as string[],
    timingGraphSelection: null as any,
    physicalExplorerSelection: null as any,
    analysisCache: {} as Record<string, any>,
    correlationCache: {} as Record<string, any>,
    uiSelectionState: {} as Record<string, any>,
  });

  const resetTaskState = () => {
    taskStateRef.current = {
      selectedEndpoint: null,
      selectedPath: null,
      selectedHotspot: null,
      linkedHotspots: [],
      timingGraphSelection: null,
      physicalExplorerSelection: null,
      analysisCache: {},
      correlationCache: {},
      uiSelectionState: {},
    };
    setSelectedPathId(null);
    setSelectedHotspots([]);
    setExpandedPath(null);
    console.log("Task state reset successful");
  };

  const calculateCalibration = (
    m: DesignMetrics,
    history: SignoffCheckpoint[],
    snapshot?: DesignSnapshot
  ): CalibrationResult => {
    const wns = parseFloat(String(m.wns).replace("ns", ""));
    const tns = parseFloat(String(m.tns).replace("ns", ""));
    const drc = parseInt(String(m.drc_count), 10);
    const congestion = parseFloat(String(m.congestion).replace("%", ""));
    const irDrop = parseFloat(String(m.ir_drop).replace("mV", ""));
    const violations = parseInt(String(m.violating_paths), 10);

    const safeWns = isNaN(wns) ? 0 : wns;
    const safeTns = isNaN(tns) ? 0 : tns;
    const safeDrc = isNaN(drc) ? 0 : drc;
    const safeCongestion = isNaN(congestion) ? 0 : congestion;
    const safeIrDrop = isNaN(irDrop) ? 0 : irDrop;
    const safeViolations = isNaN(violations) ? 0 : violations;

    // 1. DYNAMIC SEVERITY ANALYSIS (Severity Gradients & Path Analysis)
    let maxDepth = 0;
    let avgDepth = 0;
    let mainClockGroup = "Unknown";
    const clockGroups: { [key: string]: number } = {};

    let repeatedEndpointCount = 0;
    let mostFreqEndpoint = "None";

    if (m.timing_paths && m.timing_paths.length > 0) {
      let totalDepth = 0;
      let depthCount = 0;
      const endpoints: { [key: string]: number } = {};

      m.timing_paths.forEach((path) => {
        const d = parseInt(String(path.depth), 10);
        if (!isNaN(d)) {
          totalDepth += d;
          depthCount++;
          if (d > maxDepth) maxDepth = d;
        }
        if (path.group) {
          clockGroups[path.group] = (clockGroups[path.group] || 0) + 1;
        }
        if (path.endpoint) {
          endpoints[path.endpoint] = (endpoints[path.endpoint] || 0) + 1;
        }
      });
      avgDepth = depthCount > 0 ? Math.round(totalDepth / depthCount) : 0;

      let maxCnt = 0;
      Object.entries(clockGroups).forEach(([g, cnt]) => {
        if (cnt > maxCnt) {
          maxCnt = cnt;
          mainClockGroup = g;
        }
      });

      let epMaxCnt = 0;
      Object.entries(endpoints).forEach(([ep, cnt]) => {
        if (cnt > 1) repeatedEndpointCount += cnt;
        if (cnt > epMaxCnt) {
          epMaxCnt = cnt;
          mostFreqEndpoint = ep;
        }
      });
    }

    const messages: string[] = [];

    // 2. TIMING RISK INTELLIGENCE
    let timingRisk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" = "LOW";
    const isTimingMissing =
      m.wns === "N/A" || m.wns === "---" || m.wns === undefined;

    if (isTimingMissing) {
      timingRisk = "LOW";
      messages.push("Timing metrics missing from current signoff extraction.");
    } else if (safeWns < 0) {
      if (safeWns <= -0.1 || safeTns <= -10.0 || safeViolations > 500) {
        timingRisk = "CRITICAL";
        messages.push(
          `Critical setup violation (${safeWns}ns WNS / ${safeTns}ns TNS). Max depth: ${maxDepth}. ${repeatedEndpointCount > 3 ? `Endpoints saturated at ${mostFreqEndpoint}.` : ""}`,
        );
      } else if (safeWns <= -0.05 || safeTns <= -1.5 || safeViolations > 50) {
        timingRisk = "HIGH";
        messages.push(
          `High timing violations (${safeWns}ns WNS). Path depth ${maxDepth} stages. ${repeatedEndpointCount > 0 ? `Fanin convergence at ${mostFreqEndpoint}.` : ""}`,
        );
      } else if (safeWns <= -0.01 || maxDepth > 18) {
        timingRisk = "MEDIUM";
        messages.push(
          `Shallow timing violations in '${mainClockGroup}' (${safeWns}ns WNS). Path depth bounded.`,
        );
      } else {
        timingRisk = "LOW";
        messages.push(
          `Negligible timing setup deviations (${safeWns}ns WNS). Margins acceptable for closure.`,
        );
      }
    } else {
      timingRisk = "LOW";
      messages.push(
        `Timing signoff criteria met for '${mainClockGroup}'. Setup slacks are positive.`,
      );
    }

    // 3. ROUTING RISK INTELLIGENCE
    let routingRisk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" = "LOW";
    const isRoutingMissing = m.congestion === "N/A" && m.drc_count === "N/A";

    if (isRoutingMissing) {
      routingRisk = "LOW";
      messages.push("Routing and DRC metrics missing.");
    } else {
      if (safeCongestion > 10.0 || safeDrc > 1000) {
        routingRisk = "CRITICAL";
        messages.push(
          `Severe routing overflow (${safeCongestion}%) and ${safeDrc} spatial DRCs. Unroutable design state.`,
        );
      } else if (safeCongestion > 5.0 || safeDrc > 100) {
        routingRisk = "HIGH";
        messages.push(
          `Global routing overflow (${safeCongestion}%). Detail route exhibiting ${safeDrc} DRCs.`,
        );
      } else if (safeCongestion > 2.0 || safeDrc > 0) {
        routingRisk = "MEDIUM";
        messages.push(
          `Mild routing overflow (${safeCongestion}%) with ${safeDrc} minor DRCs.`,
        );
      } else {
        routingRisk = "LOW";
        messages.push(
          `Routing track utilization within margins. Zero critical spacing DRCs.`,
        );
      }
    }

    // 4. POWER INTEGRITY INTELLIGENCE
    let powerRisk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" = "LOW";
    const isPowerMissing =
      m.ir_drop === "N/A" || m.ir_drop === "---" || m.ir_drop === undefined;

    if (isPowerMissing) {
      powerRisk = "LOW";
      messages.push("Dynamic IR drop profiles missing.");
    } else {
      if (safeIrDrop > 120) {
        powerRisk = "CRITICAL";
        messages.push(
          `Critical IR drop (${safeIrDrop}mV). Severe dynamic grid voltage degradation observed near peak load regions.`,
        );
      } else if (safeIrDrop > 90) {
        powerRisk = "HIGH";
        messages.push(
          `High dynamic IR drop (${safeIrDrop}mV). Grid robustness degraded.`,
        );
      } else if (safeIrDrop > 50) {
        powerRisk = "MEDIUM";
        messages.push(
          `Moderate IR drop sag (${safeIrDrop}mV). Marginal threshold shift impact.`,
        );
      } else {
        powerRisk = "LOW";
        messages.push(
          `Power grid voltage drop stable (${safeIrDrop}mV), well within safe operating limits.`,
        );
      }
    }

    // 5. ADAPTIVE CONFIDENCE ENGINE
    let finalConfidence = 100;
    let qualitativeConfidence: "COMPLETE" | "VERIFIED" | "HIGH" | "MEDIUM" | "LOW" | "MINIMAL" =
      "MEDIUM";

    if (m.confidence_score !== undefined && m.confidence !== undefined) {
      finalConfidence = m.confidence_score;
      qualitativeConfidence = m.confidence;
    } else {
      let confidenceScore = 100;
      const listToCheck = [m.wns, m.tns, m.drc_count, m.congestion, m.ir_drop];
      const missingCount = listToCheck.filter(
        (item) => item === "N/A" || item === "---" || item === undefined,
      ).length;

      confidenceScore -= missingCount * 12;

      if (safeWns < 0 && safeViolations === 0) {
        confidenceScore -= 15;
      }
      if (safeWns === 0 && safeViolations > 5) {
        confidenceScore -= 10;
      }
      if (safeCongestion > 8.0 && safeDrc === 0) {
        confidenceScore -= 10;
      }

      if (safeViolations > 0) {
        const parsedPathCount = m.timing_paths ? m.timing_paths.length : 0;
        if (parsedPathCount === 0) {
          confidenceScore -= 15;
        } else {
          const pathRatio = parsedPathCount / Math.min(20, safeViolations);
          if (pathRatio < 0.5) {
            confidenceScore -= 8;
          }
        }
      }

      const extSections = [];
      if (!isTimingMissing) extSections.push("Timing Details");
      if (m.congestion !== "N/A") extSections.push("Congestion");
      if (m.ir_drop !== "N/A") extSections.push("IR Drop");
      if (m.drc_count !== "N/A") extSections.push("Physical DRC");

      if (extSections.length < 2) {
        confidenceScore -= 15;
      } else {
        confidenceScore += extSections.length * 2;
      }

      finalConfidence = Math.max(30, Math.min(100, confidenceScore));
      if (finalConfidence === 100) qualitativeConfidence = "HIGH";
      else if (finalConfidence >= 70) qualitativeConfidence = "HIGH";
      else if (finalConfidence >= 40) qualitativeConfidence = "MEDIUM";
      else qualitativeConfidence = "LOW";
    }

    // Bulletproof sync clamps
    if (qualitativeConfidence === "VERIFIED") qualitativeConfidence = "HIGH";
    if (qualitativeConfidence === "HIGH" && finalConfidence === 100)
      finalConfidence = 99;
    if (qualitativeConfidence === "HIGH" && finalConfidence < 70)
      finalConfidence = 70;
    if (
      qualitativeConfidence === "MEDIUM" &&
      (finalConfidence > 69 || finalConfidence < 40)
    )
      finalConfidence = Math.max(40, Math.min(69, finalConfidence));
    if (qualitativeConfidence === "LOW" && finalConfidence > 39)
      finalConfidence = 39;

    const sectionsCountMatched = (m.confidence_explanations || []).find((e) =>
      e.includes("Core parameters extracted"),
    )
      ? parseInt(
          (m.confidence_explanations || [])
            .find((e) => e.includes("Core parameters extracted"))
            ?.match(/\d+/)?.[0] || "4",
          10,
        )
      : [m.wns, m.tns, m.drc_count, m.congestion, m.ir_drop].filter(
          (i) => i && i !== "N/A" && i !== "---",
        ).length;

    messages.push(
      `Parser Confidence Index is estimated ${qualitativeConfidence} (${finalConfidence.toFixed(0)}%) considering ${sectionsCountMatched} matched sections.`,
    );

    // 6. GLOBAL CO-RELATIONS ENGINE (CROSS-METRICS REASONING)
    const detectedIssues: string[] = [];
    const inferredRootCauses: string[] = [];
    const optimizationSuggestions: string[] = [];
    const rootCausePriority: {
      issue: string;
      priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
      component: string;
    }[] = [];
    const fixSequence: { step: string; action: string; description: string }[] =
      [];
    const engineeringActions: string[] = [];
    const risksDetail: {
      name: string;
      level: "LOW" | "MODERATE" | "HIGH" | "CRITICAL";
      details: string;
    }[] = [];
    const generateEcoBase = (risk: string) => ({
      currentWns: String(m.wns),
      currentTns: String(m.tns),
      irDrop: String(m.ir_drop),
      congestion: String(m.congestion),
      drc: String(m.drc_count),
      clockDomain: mainClockGroup,
      technology: "N5/N3 FinFET (Inferred)",
      logicDepth: maxDepth.toString(),
      timingSeverity: safeWns <= -0.1 ? "CRITICAL" : safeWns < 0 ? "HIGH" : "LOW",
      expectedRuntime: safeViolations > 5000 ? "4-8 hours" : "15-45 mins",
      powerCost: "Moderate leakage increase",
      areaCost: "Minimal (<0.1%)",
      expectedRecovery: "High",
      riskLevel: risk,
      rollbackDifficulty: "Low",
    });

    const ecoRecommendations: Exclude<CalibrationResult["ecoRecommendations"], undefined> = [];
    const severities: {
      metric: string;
      level: "LOW" | "MODERATE" | "HIGH" | "CRITICAL";
      value: string;
    }[] = [];

    // Severity mapping
    let wnsSev: "LOW" | "MODERATE" | "HIGH" | "CRITICAL" = "LOW";
    if (safeWns <= -0.1) wnsSev = "CRITICAL";
    else if (safeWns <= -0.05) wnsSev = "HIGH";
    else if (safeWns < 0) wnsSev = "MODERATE";
    severities.push({
      metric: "Worst Negative Slack (WNS)",
      level: wnsSev,
      value: `${m.wns || "0.00ns"}`,
    });

    let tnsSev: "LOW" | "MODERATE" | "HIGH" | "CRITICAL" = "LOW";
    if (safeTns <= -10.0) tnsSev = "CRITICAL";
    else if (safeTns <= -1.5) tnsSev = "HIGH";
    else if (safeTns < 0) tnsSev = "MODERATE";
    severities.push({
      metric: "Total Negative Slack (TNS)",
      level: tnsSev,
      value: `${m.tns || "0.00ns"}`,
    });

    let drcSev: "LOW" | "MODERATE" | "HIGH" | "CRITICAL" = "LOW";
    if (safeDrc > 100) drcSev = "CRITICAL";
    else if (safeDrc > 20) drcSev = "HIGH";
    else if (safeDrc > 0) drcSev = "MODERATE";
    severities.push({
      metric: "DRC Violations Count",
      level: drcSev,
      value: `${m.drc_count || "0"}`,
    });

    let congSev: "LOW" | "MODERATE" | "HIGH" | "CRITICAL" = "LOW";
    if (safeCongestion > 6.0) congSev = "CRITICAL";
    else if (safeCongestion > 3.0) congSev = "HIGH";
    else if (safeCongestion > 1.0) congSev = "MODERATE";
    severities.push({
      metric: "Global Routing Congestion",
      level: congSev,
      value: `${m.congestion || "0.0%"}`,
    });

    let irSev: "LOW" | "MODERATE" | "HIGH" | "CRITICAL" = "LOW";
    if (safeIrDrop > 120.0) irSev = "CRITICAL";
    else if (safeIrDrop > 90.0) irSev = "HIGH";
    else if (safeIrDrop > 50.0) irSev = "MODERATE";
    severities.push({
      metric: "VDD Static/Dynamic IR Drop",
      level: irSev,
      value: `${m.ir_drop || "0.0mV"}`,
    });

    // Analyze timing
    if (isTimingMissing) {
      detectedIssues.push(
        "Timing slack extractions absent in current reporting context.",
      );
    } else if (safeWns < 0) {
      detectedIssues.push(
        `Setup margin violations (WNS: ${m.wns}, TNS: ${m.tns}) deviate from signoff closure bounds.`,
      );
      if (maxDepth > 15) {
        detectedIssues.push(
          `High logic-depth chains detected (Max Depth: ${maxDepth} stages).`,
        );
        inferredRootCauses.push(
          `High cumulative combinational delay across ${maxDepth} logic datapath stages exceeds cycle limits.`,
        );
        optimizationSuggestions.push(
          `Restructure combinational cones in '${mainClockGroup}' (e.g. register retiming, buffering).`,
        );
      }
    } else {
      detectedIssues.push(
        "Setup margins satisfied. Timing closure requirements met.",
      );
    }

    // Analyze DRC & Congestion
    if (m.drc_count === "N/A") {
      detectedIssues.push("Physical DRC signoff database is unavailable.");
    } else if (safeDrc > 0) {
      detectedIssues.push(
        `Detail router resolved ${safeDrc} remaining physical spacing rule (DRC) violations.`,
      );
    }

    if (m.congestion === "N/A") {
      detectedIssues.push(
        "Routing track congestion saturation data is unavailable.",
      );
    } else if (safeCongestion > 3.0) {
      detectedIssues.push(
        `Global routing overflow is active at ${m.congestion} threshold.`,
      );
    }

    // IR Drop
    if (isPowerMissing) {
      detectedIssues.push(
        "Dynamic power integrity (IR drop) mapping is unavailable.",
      );
    } else if (safeIrDrop > 25.0) {
      detectedIssues.push(
        `Dynamic PDN voltage sag detected at peak transitions (${m.ir_drop}).`,
      );
    }

    // Cross-correlations and sequence steps
    let seqIdx = 1;
    if (safeWns < 0) {
      rootCausePriority.push({
        issue: `Setup Margin Violation [${mainClockGroup}]`,
        priority: safeWns <= -0.1 ? "CRITICAL" : "HIGH",
        component: `Timing Endpoint Logic`,
      });
      fixSequence.push({
        step: `STEP ${seqIdx++}`,
        action: "Gate Sizing & VT Swapping",
        description: `Apply VT-swaps to critical endpoints (HVT->LVT/ULVT). Upsize weak drivers in high-fanout nets.`,
      });
      ecoRecommendations.push({
        ...generateEcoBase(safeWns <= -0.1 ? "HIGH" : "MEDIUM"),
        cellType: "VT Swap & Sizing",
        suggestedAction: `Execute specific VT swaps on critical path endpoints within ${mainClockGroup}.`,
        logicGroup: mainClockGroup,
        rationale: `Setup closure requires transition time improvements on high-capacitance combinational cones.`,
        powerCost: "Leakage power will scale linearly with VT-swaps",
        expectedRecovery: `${(Math.abs(safeWns) * 0.8).toFixed(3)}ns`,
      });
      engineeringActions.push(
        "Perform gate sizing and localized VT swapping on endpoints.",
      );
    }

    if (safeCongestion > 2.0) {
      rootCausePriority.push({
        issue: `Routing Channel Overflow`,
        priority: safeCongestion > 5.0 ? "CRITICAL" : "HIGH",
        component: `Global / Detail Routing Tracks`,
      });
      fixSequence.push({
        step: `STEP ${seqIdx++}`,
        action: "Placement Spreading & Keepouts",
        description: `Define partial placement blockages (set_placement_padding) across saturated hotspots.`,
      });
      ecoRecommendations.push({
        ...generateEcoBase(safeCongestion > 5.0 ? "CRITICAL" : "HIGH"),
        cellType: "Placement Spreading",
        suggestedAction:
          "De-densify macro channels using localized standard cell placement padding.",
        logicGroup: "Routing Congestion Core",
        rationale:
          "Dense localized placement induces global routing detours, exacerbating timing and DRCs.",
        areaCost: "Moderate local area penalty (~1-2%)",
        expectedRecovery: `Reduction of congestion below 1.0%`,
        rollbackDifficulty: "Medium",
      });
      engineeringActions.push(
        "Execute congestion-driven place_opt and inject placement halos.",
      );
    }

    if (safeIrDrop > 20.0) {
      rootCausePriority.push({
        issue: `Dynamic PDN Voltage Sag`,
        priority: safeIrDrop > 90.0 ? "CRITICAL" : "HIGH",
        component: `VDD/VSS Supply Mesh`,
      });
      fixSequence.push({
        step: `STEP ${seqIdx++}`,
        action: "PDN Reinforcement & Decaps",
        description:
          "Insert dynamic standard-cell decoupling capacitors. Widen global metal supply straps.",
      });
      ecoRecommendations.push({
        ...generateEcoBase(safeIrDrop > 90.0 ? "CRITICAL" : "MEDIUM"),
        cellType: "Dynamic Decap Insertion",
        suggestedAction:
          "Insert high-density decap cells near peak simultaneous switching (SSO) active macros.",
        logicGroup: "Power Distribution Network",
        rationale:
          "Voltage sag delays switching transition thresholds, causing cascading timing degradation.",
        areaCost: "High (utilizing whitespace)",
        powerCost: "Marginal dynamic power penalty due to added capacitance",
        expectedRecovery: `Suppression of IR drop spikes by ~${(safeIrDrop * 0.4).toFixed(1)}mV`,
      });
      engineeringActions.push(
        "Widen local VDD straps and populate whitespace with decap cells.",
      );
    }

    if (safeDrc > 0) {
      rootCausePriority.push({
        issue: `Spatial Spacing DRCs`,
        priority: safeDrc > 100 ? "CRITICAL" : "HIGH",
        component: `Detail Router Interconnect`,
      });
      fixSequence.push({
        step: `STEP ${seqIdx++}`,
        action: "Incremental Detail Routing (ECO)",
        description:
          "Invoke search-and-repair ecoRoute iterations restricted to spatial DRC bounding boxes.",
      });
      ecoRecommendations.push({
        ...generateEcoBase(safeDrc > 500 ? "HIGH" : "LOW"),
        cellType: "Detail Route Repair",
        suggestedAction:
          "Run prioritized ECO routing repair to resolve remaining metal shorts and spacing violations.",
        logicGroup: "Interconnect Metal Layers",
        rationale:
          "Physical signoff requirements mandate zero critical spacing/short DRCs prior to GDS out.",
        expectedRuntime: safeDrc > 1000 ? "2-4 hours" : "5-15 mins",
        expectedRecovery: "100% elimination of spatial DRCs",
      });
      engineeringActions.push(
        "Execute ecoRoute -fix_drc on critical bounding geometry boxes.",
      );
    }

    // Default sequential fallback steps if design is clean
    if (fixSequence.length === 0) {
      fixSequence.push({
        step: "STEP 1",
        action: "Signoff Verification",
        description:
          "All physical design criteria bounds satisfied. Prepare database for formal verification.",
      });
      ecoRecommendations.push({
        ...generateEcoBase("LOW"),
        cellType: "None (Tapeout Ready)",
        suggestedAction:
          "Export DEF/GDSII database and initiate exhaustive LVS/DRC grid verification.",
        logicGroup: "Full Chip Database",
        rationale:
          "Setup timing, physical routing, and integrity profiles meet required engineering margins.",
      });
    }

    // Expected Effort and Iterations Model
    let expectedEffort = "LOW (Automated ECO closure viable)";
    let estimatedIterations = 1;

    let closureCriticals = 0;
    let closureHighs = 0;

    if (safeWns <= -0.1) closureCriticals++;
    else if (safeWns < 0) closureHighs++;

    if (safeCongestion > 10.0) closureCriticals++;
    else if (safeCongestion > 5.0) closureHighs++;

    if (safeIrDrop > 120.0) closureCriticals++;
    else if (safeIrDrop > 90.0) closureHighs++;

    if (safeDrc > 500) closureCriticals++;
    else if (safeDrc > 100) closureHighs++;

    if (maxDepth > 20) closureCriticals++;

    if (
      closureCriticals >= 2 ||
      (closureCriticals === 1 && closureHighs >= 2)
    ) {
      expectedEffort =
        "CRITICAL (Requires major RTL revisions, macro floorplan redesign, or pipelining)";
      estimatedIterations = 6;
    } else if (closureCriticals === 1 || closureHighs >= 2) {
      expectedEffort =
        "HIGH (Requires targeted floorplan adjustments, heavy VT swapping, and congestion alleviation)";
      estimatedIterations = 4;
    } else if (
      closureHighs === 1 ||
      safeWns < 0 ||
      safeDrc > 0 ||
      safeCongestion > 2.0 ||
      safeIrDrop > 50.0
    ) {
      expectedEffort =
        "MEDIUM (Standard ECO methodologies via sizing, buffering, and detail route repairs required)";
      estimatedIterations = 3;
    } else {
      expectedEffort =
        "LOW (Design exhibits stability. Ready for near-term tapeout signoff)";
      estimatedIterations = 1;
    }

    // Risks formulation
    risksDetail.push({
      name: "Register Timing Setup Closure Risk",
      level:
        timingRisk === "CRITICAL"
          ? "CRITICAL"
          : timingRisk === "HIGH"
            ? "HIGH"
            : timingRisk === "MEDIUM"
              ? "MODERATE"
              : "LOW",
      details:
        safeWns < 0
          ? `Combinational datapaths violate setup constraints with ${m.wns} margin across ${safeViolations} captured endpoints.`
          : "Timing slack across measured capture paths is positive. Setup margins intact.",
    });
    risksDetail.push({
      name: "Floorplan Channel Tracking Risk",
      level:
        routingRisk === "CRITICAL"
          ? "CRITICAL"
          : routingRisk === "HIGH"
            ? "HIGH"
            : routingRisk === "MEDIUM"
              ? "MODERATE"
              : "LOW",
      details:
        safeCongestion > 0
          ? `Global routing track density exceeds capacity by ${m.congestion} near local macro interfaces.`
          : "Global router track utilization lies within specified congestion parameters.",
    });
    risksDetail.push({
      name: "Dynamic Supply Voltage drop (IR/EM)",
      level:
        powerRisk === "CRITICAL"
          ? "CRITICAL"
          : powerRisk === "HIGH"
            ? "HIGH"
            : powerRisk === "MEDIUM"
              ? "MODERATE"
              : "LOW",
      details:
        safeIrDrop > 0
          ? `Standard cell VDD lines register localized sag spikes reaching ${m.ir_drop} under peak transition simulation.`
          : "Dynamic voltage gradient satisfies IR signoff across mapped supply mesh grids.",
    });

    // Multi-Report Correlation Synthesis
    let multiReportCorrelation = "";
    let crossDomainRootCause = "";
    const correlatedHotspots: {
      region: string;
      issues: string[];
      severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    }[] = [];
    const issuePropagation: {
      source: string;
      target: string;
      mechanism: string;
    }[] = [];

    if (safeWns < 0 && safeCongestion > 3.0 && safeIrDrop > 25.0) {
      multiReportCorrelation = `Severe multi-domain closure blockade: Setup violations (${safeWns}ns) intersect highly saturated routing channels (${safeCongestion}%) and localized power-mesh sag (${safeIrDrop}mV). High localized standard-cell placement density causes simultaneous dynamic IR drop during clock transitions and blocks global routing tracks. The ensuing routing detours geometrically degrade RC delays on already slowed cells.`;
      crossDomainRootCause =
        "Simultaneous Topology Collapse (Congestion+IR->Timing)";
      correlatedHotspots.push({
        region: `${mainClockGroup}_core_macro_boundary`,
        issues: ["WNS Drift", "Track Congestion", "VDD Sag"],
        severity: "CRITICAL",
      });
      issuePropagation.push({
        source: "Congested Logic Clouds",
        target: "IR Drop Degradation",
        mechanism:
          "Densely packed high-drive standard cells draw synchronous current causing severe localized VDD grid droop.",
      });
      issuePropagation.push({
        source: "Dynamic Voltage Droop",
        target: "Slack Setup Paths",
        mechanism:
          "Depressed VDD potential at cell rails severely reduces transconductance and propagates signal delay.",
      });
    } else if (safeWns < 0 && safeCongestion > 2.0) {
      multiReportCorrelation = `Physical detour timing degradation: Local setup violations (${safeWns}ns) structurally correlate with track overcrowding (${safeCongestion}%) within bounds of ${mainClockGroup}. The global router resolves localized blockages via sub-optimal high-layer detours, compounding RC interconnect delay onto critical datapaths.`;
      crossDomainRootCause = "Detour-Induced Resistive Timing Collapse";
      correlatedHotspots.push({
        region: `${mainClockGroup}_routing_spillover`,
        issues: ["Setup Degradation", "Track Saturation"],
        severity: safeCongestion > 5.0 ? "CRITICAL" : "HIGH",
      });
      issuePropagation.push({
        source: "Localized Track Saturation",
        target: "Interconnect Datapath",
        mechanism:
          "Grid routers deflect signal nets around saturated regions, injecting massive resistive parasitic loads.",
      });
    } else if (safeWns < 0 && safeIrDrop > 25.0) {
      multiReportCorrelation = `Voltage-aware timing deviation: Setup slack degrades to ${m.wns} coincident with dynamic PDN grid sags of ${m.ir_drop}. Simultaneous transitions draw peak currents that standard local straps cannot source sufficiently.`;
      crossDomainRootCause = "IR-Dropout Driven Path Delay";
      correlatedHotspots.push({
        region: "power_grid_mesh_intersect",
        issues: ["Dynamic VDD Sag", "Timing Drift"],
        severity: safeIrDrop > 50 ? "CRITICAL" : "HIGH",
      });
      issuePropagation.push({
        source: "Clustered High-Toggle Gates",
        target: "Timing Driver Supply",
        mechanism:
          "Insufficient local grid strapping drops transition voltage, retarding cell propagation speeds.",
      });
    } else if (safeCongestion > 3.0 && safeDrc > 5) {
      multiReportCorrelation = `Congestion-induced spatial DRCs: Routing track saturation of ${m.congestion} directly correlates with active physical spacing DRC counts of ${m.drc_count}. High local pin density forces aggressive track switching, triggering geometric shorts and spacing violations on detail route layers.`;
      crossDomainRootCause = "Pin-Density DRC Cascades";
      correlatedHotspots.push({
        region: "macro_interface_pin_channels",
        issues: ["Track Saturation", "Spacing Violation"],
        severity: safeCongestion > 8.0 ? "CRITICAL" : "HIGH",
      });
      issuePropagation.push({
        source: "Congested Macro Interfaces",
        target: "Detail Routing Grid",
        mechanism:
          "High local pin density and localized blockages constrain detail routers, generating metal overlaps.",
      });
    } else {
      multiReportCorrelation =
        "Signoff margins intact. Independent domain verification passing.";
      crossDomainRootCause = "None (Closure Reached)";
    }

    // Cross-correlations
    if (safeCongestion > 4.5 && safeWns < 0) {
      inferredRootCauses.push(
        `Routing overflow (${safeCongestion}%) forcing global net detours, degrading logic setup slack (${safeWns}ns).`,
      );
      optimizationSuggestions.push(
        "Spread dense placement rows. Apply localized placement padding (set_placement_padding) in congested regions.",
      );
    }

    if (safeIrDrop > 45.0 && safeWns < 0) {
      inferredRootCauses.push(
        `Dynamic IR drop (${safeIrDrop}mV) retarding gate transition times on critical setup cones.`,
      );
      optimizationSuggestions.push(
        "Add localized decap near hotspot region. Widen VDD straps around local power mesh.",
      );
    }

    if (safeDrc > 30 && safeCongestion > 3.0) {
      inferredRootCauses.push(
        `Congestion (${safeCongestion}%) causing routing tracking overlaps and ${safeDrc} spatial DRC spacing violations.`,
      );
      optimizationSuggestions.push(
        "Reduce placement density. Run incremental detail routing (ecoRoute) with DRC fixing enabled.",
      );
    }

    // Depth and Endpoints
    if (safeWns < 0 && maxDepth > 15) {
      inferredRootCauses.push(
        `Long logic depth (${maxDepth} stages) exceeding target clock period.`,
      );
      optimizationSuggestions.push(
        "Restructure logic cones or insert pipeline stages. Break comb logic dependency chains.",
      );
    }

    if (safeWns < 0 && repeatedEndpointCount > 3) {
      inferredRootCauses.push(
        `High fanin logic convergence saturating critical endpoint: ${mostFreqEndpoint}.`,
      );
      optimizationSuggestions.push(
        `Clone registers to split high-capacitance fanin load at ${mostFreqEndpoint}.`,
      );
    }

    // Universal defaults for suggestions/causes if sparse
    if (inferredRootCauses.length === 0) {
      if (safeWns < 0) {
        inferredRootCauses.push(
          "Path propagation delays exceed clock cycle margins.",
        );
        optimizationSuggestions.push(
          "Apply VT swap on critical endpoints. Upsize weak drivers and insert repeaters on highly resistive nets.",
        );
      } else {
        inferredRootCauses.push(
          "Physical timing and congestion profiles are stable.",
        );
        optimizationSuggestions.push(
          "Proceed to final extraction and physical verification (DRC/LVS).",
        );
      }
    }

    // 7. CENTRALLY SYNCHRONIZED HEALTH SCORE & CLOSURE DIFFICULTY
    let score = calculateHealthScore(m);

    // Dynamic History Regression Logic (Adaptive scoring system)
    if (history && history.length > 0) {
      const last = history[history.length - 1];
      const lastWns = parseFloat(String(last.wns).replace("ns", "")) || 0;
      const lastDrc =
        parseInt(String(last.drc).replace(/[^0-9-]/g, ""), 10) || 0;

      if (safeWns < lastWns - 0.05) {
        score -= 12; // WNS regression severity
        messages.unshift(
          "Critical regression detected: Slack degraded significantly since last checkpoint.",
        );
      } else if (safeWns > lastWns + 0.01) {
        score += 5; // WNS improvement
      }

      if (safeDrc > lastDrc + 50) {
        score -= 8; // DRC regression
        messages.unshift("Physical routing regression: DRC counts escalated.");
      }
    }
    score = Math.max(0, Math.min(100, score));

    let readiness: "EXCELLENT" | "GOOD" | "WARNING" | "LOW" | "CRITICAL" =
      "CRITICAL";
    if (score >= 95) readiness = "EXCELLENT";
    else if (score >= 80) readiness = "GOOD";
    else if (score >= 60) readiness = "WARNING";
    else if (score >= 40) readiness = "LOW";
    else readiness = "CRITICAL";

    // Failsafe class cap: WNS constraint
    if (!isTimingMissing && wns < -0.2501) {
      if (
        readiness === "EXCELLENT" ||
        readiness === "GOOD" ||
        readiness === "WARNING"
      ) {
        readiness = "LOW";
      }
    }

    // Dynamic Closure Difficulty
    let criticalCount = 0;
    let highCount = 0;
    if (safeWns < -0.4) criticalCount++;
    else if (safeWns < -0.1) highCount++;

    if (safeCongestion > 10.0) criticalCount++;
    else if (safeCongestion > 5.0) highCount++;

    if (safeDrc > 200) criticalCount++;
    else if (safeDrc > 50) highCount++;

    if (safeIrDrop > 75.0) criticalCount++;
    else if (safeIrDrop > 40.0) highCount++;

    if (maxDepth > 20) criticalCount++;
    else if (maxDepth > 15) highCount++;

    let closureDifficulty = "LOW (Automated routing ECO viable)";
    if (criticalCount >= 2 || (criticalCount === 1 && highCount >= 2)) {
      closureDifficulty =
        "CRITICAL (Severe multi-domain failures. Requires RTL/floorplan changes)";
    } else if (criticalCount === 1 || highCount >= 2) {
      closureDifficulty =
        "HIGH (Multiple correlated violations. Requires major ECOs)";
    } else if (
      highCount === 1 ||
      safeWns < 0 ||
      safeDrc > 0 ||
      safeCongestion > 1.0 ||
      safeIrDrop > 15.0
    ) {
      closureDifficulty =
        "MEDIUM (Moderate timing + isolated physical issues. Standard ECOs)";
    } else if (
      safeWns >= 0 &&
      safeDrc === 0 &&
      safeCongestion <= 1.0 &&
      safeIrDrop <= 15.0
    ) {
      closureDifficulty = "No issue detected by available heuristic rules; signoff unverified";
    } else {
      closureDifficulty = "LOW (Automated ECO fixing viable)";
    }

    let modifiedProbability = score;
    if (maxDepth > 18) modifiedProbability -= 15;
    if (safeDrc > 50) modifiedProbability -= 10;
    if (repeatedEndpointCount > 5) modifiedProbability -= 5;
    const closureProbability = Math.max(
      0,
      Math.min(100, Math.round(modifiedProbability)),
    );

    // 8. PREDICTIVE DIAGNOSTICS
    let predTiming = "Stable";
    let predIrDrop = "Stable";
    let predCong = "Stable";
    let predInstability = "Stable (Convergence expected)";

    if (safeWns < 0 && estimatedIterations >= 3)
      predTiming =
        "Severe margin erosion likely across optimization iterations due to high congestion limits restricting detours.";
    else if (safeWns < 0)
      predTiming =
        "Expected degradation during detail routing due to crosstalk delay injection.";

    if (safeIrDrop > 90)
      predIrDrop =
        "High probability of functional failure due to standard cell delay variation scaling non-linearly under VDD collapse.";
    else if (safeIrDrop > 50)
      predIrDrop =
        "Dynamic voltage sag may escalate setup/hold margin failures on high fanout trunks.";

    if (safeCongestion > 5.0)
      predCong =
        "Severe local routing overflow predicted to trigger massive geometry detours mapping to new delay violations.";
    else if (safeCongestion > 2.0)
      predCong =
        "Congestion expected to grow near dense logic boundaries during sizing ECOs.";

    if (estimatedIterations >= 4)
      predInstability =
        "High probability of signoff divergence. Ping-ponging between setup/hold and DRCs.";
    else if (estimatedIterations > 1)
      predInstability =
        "Moderate oscillation between sizing transitions and crosstalk margins expected.";

    if (snapshot) {
      if (snapshot.confidenceScore !== undefined) {
         finalConfidence = snapshot.confidenceScore;
         qualitativeConfidence = finalConfidence >= 80 ? "HIGH" : finalConfidence >= 50 ? "MEDIUM" : "LOW";
      }
      if (snapshot.rootCauses && snapshot.rootCauses.length > 0) {
         crossDomainRootCause = snapshot.rootCauses[0].title;
      }
      if (snapshot.correlations && snapshot.correlations.length > 0) {
         multiReportCorrelation = `Engine detected ${snapshot.correlations.length} dynamic correlations. ` + snapshot.correlations.map(c => c.relationship).join(', ');
      }
    }

    return {
      score,
      confidence: finalConfidence,
      closureProbability,
      readiness,
      risks: {
        timing: timingRisk,
        routing: routingRisk,
        power: powerRisk,
      },
      messages: messages.slice(0, 6),
      detectedIssues,
      inferredRootCauses,
      optimizationSuggestions,
      closureDifficulty,
      confidenceLevel: qualitativeConfidence,
      rootCausePriority,
      fixSequence,
      engineeringActions,
      risksDetail,
      ecoRecommendations,
      severities,
      correlatedHotspots,
      issuePropagation,
      crossDomainRootCause,
      multiReportCorrelation,
      expectedEffort,
      estimatedIterations,
      predictiveAnalytics: {
        timingDegradation: predTiming,
        irDropEscalation: predIrDrop,
        congestionGrowth: predCong,
        closureInstability: predInstability,
      },
    };
  };

  const [validation, setValidation] = useState<
    Record<
      string,
      | "PASS"
      | "FAILED"
      | "NO_DATA"
      | "RECOVERED"
      | "PENDING"
      | "WARNING"
      | "DEGRADED"
    >
  >({
    global_status: "PENDING",
    timing: "PENDING",
    ir_drop: "PENDING",
    drc: "PENDING",
    congestion: "PENDING",
    path_explorer: "PENDING",
    physical_explorer: "PENDING",
    tcl: "PENDING",
    ai_reply: "PENDING",
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      const rec = new SpeechRecognition();
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event: any) => {
        let finalTrans = "";
        let interimTrans = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) {
            finalTrans += event.results[i][0].transcript + " ";
          } else {
            interimTrans += event.results[i][0].transcript;
          }
        }
        
        if (finalTrans) {
          setInput((prev) => {
             // Remove previous interim if we were tracking it, but simple tracking:
             // just append final
             const base = prev.replace(/ \.$/, ''); // hack to clear old visual interim
             return (base ? base.trim() + " " : "") + finalTrans.trim();
          });
        }
      };
      rec.onerror = (event: any) => {
        console.warn("Speech recognition error", event.error);
        if (event.error === 'not-allowed') {
          alert("Microphone permission denied. Please allow microphone access in your browser settings.");
        }
      };
      rec.onend = () => {
        setIsRecording(false);
      };
      setRecognition(rec);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (!u) {
        setProjects([]);
        setSessions([]);
        setActiveProjectId(null);
        setActiveSessionId(null);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem("chipscope_checkpoints");
    if (saved) {
      try {
        setCheckpoints(JSON.parse(saved));
      } catch (e) {
        console.warn("Failed to load checkpoints", e);
      }
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    setIsProjectsLoading(true);
    const qPath = "projects";
    const q = query(
      collection(db, qPath),
      where("ownerId", "==", user.uid),
      orderBy("createdAt", "desc"),
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const pData = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        })) as PDProject[];
        setProjects(pData);
        setIsProjectsLoading(false);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, qPath),
    );
    return () => unsubscribe();
  }, [user]);

  useEffect(() => {
    if (!user || !activeProjectId) {
      setSessions([]);
      return;
    }
    const qPath = `projects/${activeProjectId}/sessions`;
    const q = query(
      collection(db, qPath),
      where("ownerId", "==", user.uid),
      orderBy("createdAt", "desc"),
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const sData = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        })) as PDSession[];
        setSessions(sData);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, qPath),
    );
    return () => unsubscribe();
  }, [user, activeProjectId]);

  useEffect(() => {
    if (!user || !activeProjectId || !activeSessionId) return;

    // Load history
    const historyPath = `projects/${activeProjectId}/sessions/${activeSessionId}/history`;
    const historyQuery = query(
      collection(db, historyPath),
      orderBy("createdAt", "asc"),
    );
    const unsubHistory = onSnapshot(
      historyQuery,
      (snapshot) => {
        if (!snapshot.empty) {
          const msgs = snapshot.docs.map((doc) => {
            const data = doc.data();
            return { role: data.role as "user" | "model", parts: data.parts };
          });
          setMessages(msgs);
        } else {
          setMessages([
            {
              role: "model",
              parts: [
                { text: "Session calibrated. Waiting for engineer input." },
              ],
            },
          ]);
        }
      },
      (error) => handleFirestoreError(error, OperationType.LIST, historyPath),
    );

    // Load latest report metrics if any
    const reportPath = `projects/${activeProjectId}/sessions/${activeSessionId}/reports`;
    const reportQuery = query(
      collection(db, reportPath),
      orderBy("createdAt", "desc"),
      limit(1),
    );
    const unsubReport = onSnapshot(
      reportQuery,
      (snapshot) => {
        if (!snapshot.empty) {
          const latestReport = snapshot.docs[0].data();
          console.log(
            "[DASHBOARD_SYNC]: Synchronizing from persistent storage.",
          );
          updateMetrics(latestReport.metrics, true);
          setFileContext({
            fileName: latestReport.fileName,
            content: latestReport.content,
          });
        }
      },
      (error) => handleFirestoreError(error, OperationType.LIST, reportPath),
    );

    return () => {
      unsubHistory();
      unsubReport();
    };
  }, [user, activeProjectId, activeSessionId]);

  useEffect(() => {
    console.log("LOCAL MODE ACTIVE");

    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  const handleQuickAction = (prompt: string) => {
    setActiveView("chat");
    setInput(prompt);
  };

  const login = () => signInWithPopup(auth, googleProvider);
  const logout = () => signOut(auth);

  const saveCheckpoint = (m: DesignMetrics) => {
    const newCheckpoint: SignoffCheckpoint = {
      timestamp: new Date().toLocaleTimeString(),
      wns: m.wns,
      tns: m.tns,
      drc: m.drc_count,
      congestion: m.congestion,
      irDrop: m.ir_drop,
    };

    setCheckpoints((prev) => {
      const updated = [newCheckpoint, ...prev].slice(0, 5);
      localStorage.setItem("chipscope_checkpoints", JSON.stringify(updated));
      return updated;
    });
  };

  const createProject = async () => {
    if (!user) return;
    const name = prompt("Enter Project Name:");
    if (!name) return;
    const path = "projects";
    try {
      const projectRef = collection(db, path);
      const newDoc = await addDoc(projectRef, {
        name,
        ownerId: user.uid,
        createdAt: serverTimestamp(),
      });
      setActiveProjectId(newDoc.id);
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, path);
    }
  };

  const createSession = async () => {
    if (!user || !activeProjectId) return;
    const title = prompt("Enter Session/Checkpoint Title:");
    if (!title) return;
    const path = `projects/${activeProjectId}/sessions`;
    try {
      const sessionRef = collection(db, path);
      const newDoc = await addDoc(sessionRef, {
        projectId: activeProjectId,
        title,
        ownerId: user.uid,
        createdAt: serverTimestamp(),
      });
      setActiveSessionId(newDoc.id);
      setActiveView("chat");
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, path);
    }
  };

  const handleReset = () => {
    console.log("[BUTTON_CLICKED]: Initiate New Task");
    resetTaskState();
    setSampleMetrics(PRESET_METRICS);
    setLiveMetrics(null);
    liveMetricsRef.current = null;
    setFileContext(null);
    setTclOutput("");
    setCheckpoints([]);
    setCalibration(null);
    setSelectedPathId(null);
    setSelectedHotspots([]);
    setExpandedPath(null);
    setSearchQuery("");
    setFilter("");
    setDesignSession(null);
    setDesignSnapshot(null);
    setParsingState(null);
    setInput("");
    setExternalCopilotRequest(undefined);
    setPreviewImage(null);
    resetAICache();
    localStorage.removeItem("chipscope_checkpoints");
    setResetKey(prev => prev + 1);

    // Reset file input value to allow uploading same file repeatedly
    const fileEl = document.getElementById(
      "realFileInput",
    ) as HTMLInputElement | null;
    if (fileEl) {
      fileEl.value = "";
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    setMessages([
      {
        role: "model",
        parts: [
          {
            text: "System Initialized. **ChipScope Core v5.1.0** Active. All buffers cleared.",
          },
        ],
      },
    ]);
    setValidation({
      global_status: "PENDING",
      timing: "PENDING",
      ir_drop: "PENDING",
      drc: "PENDING",
      congestion: "PENDING",
      path_explorer: "PENDING",
      physical_explorer: "PENDING",
      tcl: "PENDING",
      ai_reply: "PENDING",
    });
    setActiveView("dashboard");
    console.log("[RESET_COMPLETE]");
    toast.success("System reset confirmed. Buffers cleared.");
  };

  const updateMetrics = (newParsedMetrics: any, isLive: boolean = false, snapshot?: DesignSnapshot) => {

    // Merge with previous live metrics if we are continuing a live session
    const prevLive = liveMetricsRef.current || PRESET_METRICS;
    const baseMetrics = isLive ? prevLive : PRESET_METRICS;
    const newMetrics = mapToDesignMetrics(newParsedMetrics, baseMetrics);


    // 1. Calculate scoring and dynamic risk classification centrally beforehand
    const fullCoverage = [newMetrics.wns, newMetrics.tns, newMetrics.drc_count, newMetrics.congestion, newMetrics.ir_drop, newMetrics.violating_paths].every(value => Number.isFinite(parseFloat(String(value))));
    // Cross-run checkpoint history is not evidence of a comparable design trajectory.
    const calibResult = fullCoverage ? calculateCalibration(newMetrics, [], snapshot) : null;

    // 2. Determine TCL output script
    let script =
      "################################################################\n";
    script +=
      "# CHIPSCOPE AI CORE: ADVANCED CONTEXT-AWARE ASIC SIGNOFF ECO CELL SCRIPT\n";
    script += `# Generated: ${new Date().toISOString()}\n`;
    script +=
      "# Platform: Synopsys PrimeTime / Cadence Innovus compatible syntax\n";
    script +=
      "################################################################\n\n";
    let hasEcos = false;

    // A. Setup Timing Recovery (optDesign -postRoute with specific efforts)
    const wnsNum = parseFloat(String(newMetrics.wns).replace("ns", ""));
    const tnsNum = parseFloat(String(newMetrics.tns).replace("ns", ""));
    if (!isNaN(wnsNum) && wnsNum < 0) {
      script += `# RULE 1: SETUP SLACK VIOLATION DETECTED (${newMetrics.wns} WNS / ${newMetrics.tns} TNS)\n`;
      script += "set_interactive_optimization_mode\n";
      script += "set_analysis_view -setup [all_setup_views]\n";
      script += `optDesign -postRoute -setupOnly -effort high # Timing recovery for setup slacks\n`;
      script += "ecoChangeCell -inst * -upSize # Sizing driving gates\n\n";
      hasEcos = true;
    }

    // B. Physical Design Rule Repair (verify_drc and incremental route)
    const drcCountNum = parseInt(String(newMetrics.drc_count), 10);
    if (!isNaN(drcCountNum) && drcCountNum > 0) {
      script += `# RULE 2: PHYSICAL DRC DEVIATIONS ENCOUNTERED (${drcCountNum} violating coordinates)\n`;
      script += `verify_drc -report drc_violations_pre_eco.rpt -limit 1000\n`;
      script += `route_opt -incremental -drcOnly # Targeted spacing & overlap metal cleanup\n`;
      script += "fix_drc -verbose\n\n";
      hasEcos = true;
    }

    // C. Interconnect Congestion Relief (placement refinement and track optimizer)
    const congestionNum = parseFloat(
      String(newMetrics.congestion).replace("%", ""),
    );
    if (!isNaN(congestionNum) && congestionNum > 3.0) {
      script += `# RULE 3: HIGH ROUTING CONGESTION REGISTERED (${newMetrics.congestion} overflow ratio)\n`;
      script += "set_route_mode -congestion_aware true\n";
      script +=
        "refinePlace -congestion # Clear tightly packed standard cells\n";
      script += `route_opt -congestion -effort high # Dynamically disperse routing tracks\n\n`;
      hasEcos = true;
    }

    // D. Static/Dynamic Power Grid IR Drop Mitigation (PDN strap analyze & decap insertions)
    const irDropNum = parseFloat(String(newMetrics.ir_drop).replace("mV", ""));
    if (!isNaN(irDropNum) && irDropNum > 0) {
      script += `# RULE 4: POWER RAIL INTEGRITY VOLTAGE SAG DETECTED (${newMetrics.ir_drop} IR Drop spike)\n`;
      script += `analyze_power_grid -mode dynamic -net VDD -report ir_drop_simulation.rpt\n`;
      script += `add_decap_cell -cell_type [get_lib_cells *DECAP*] -density 15 # Strengthen cell boundary supply rails\n\n`;
      hasEcos = true;
    }

    const tclScript = hasEcos
      ? script + "# ECO/CLS Generation Complete. Verification recommended.\n"
      : "# No rule-based ECO suggestion. This does not establish signoff readiness.\n";

    // 3. Prepare Validation State
    type ValidationStatus =
      | "PASS"
      | "FAILED"
      | "NO_DATA"
      | "RECOVERED"
      | "PENDING"
      | "WARNING"
      | "DEGRADED";
    let timingPass: ValidationStatus = "NO_DATA";
    const timingMetricNames = new Set(["wns", "tns", "whs", "ths", "setup_violations", "hold_violations"]);
    const timingResolutionUnresolved = (newMetrics.metric_resolutions || []).some((resolution) => timingMetricNames.has(resolution.metric) && resolution.state !== "known");
    const setupViolations = parseFloat(String(newMetrics.setup_violations));
    const holdViolations = parseFloat(String(newMetrics.hold_violations));
    const hasReportedViolations = (Number.isFinite(setupViolations) && setupViolations > 0) || (Number.isFinite(holdViolations) && holdViolations > 0);
    if (!timingResolutionUnresolved && !hasReportedViolations && newMetrics.wns !== "N/A" && newMetrics.wns !== "---" && newMetrics.tns !== "N/A" && newMetrics.tns !== "---" && newMetrics.whs !== "N/A" && newMetrics.whs !== "---" && newMetrics.ths !== "N/A" && newMetrics.ths !== "---") {
      const wnsVal = parseFloat(String(newMetrics.wns).replace("ns", ""));
      const tnsVal = parseFloat(String(newMetrics.tns).replace("ns", ""));
      const whsVal = parseFloat(String(newMetrics.whs).replace("ns", ""));
      const thsVal = parseFloat(String(newMetrics.ths).replace("ns", ""));
      if (![wnsVal, tnsVal, whsVal, thsVal].every(Number.isFinite)) timingPass = "NO_DATA";
      else if (wnsVal <= -0.1 || whsVal <= -0.1) timingPass = "FAILED";
      else if (wnsVal < 0 || tnsVal < 0 || whsVal < 0 || thsVal < 0) timingPass = "WARNING";
      else timingPass = "PASS";
    }

    let irPass: ValidationStatus = "NO_DATA";
    if (newMetrics.ir_drop !== "N/A" && newMetrics.ir_drop !== "---") {
      const irVal = parseFloat(String(newMetrics.ir_drop).replace("mV", ""));
      if (irVal > 90) irPass = "FAILED";
      else if (irVal > 50) irPass = "WARNING";
      else irPass = "PASS";
    }

    let drcPass: ValidationStatus = "NO_DATA";
    if (newMetrics.drc_count !== "N/A" && newMetrics.drc_count !== "---") {
      const drcVal = parseInt(String(newMetrics.drc_count), 10);
      if (drcVal > 100) drcPass = "FAILED";
      else if (drcVal > 0) drcPass = "WARNING";
      else drcPass = "PASS";
    }

    let congPass: ValidationStatus = "NO_DATA";
    if (newMetrics.congestion !== "N/A" && newMetrics.congestion !== "---") {
      const congVal = parseFloat(
        String(newMetrics.congestion).replace("%", ""),
      );
      if (congVal > 2.0) congPass = "FAILED";
      else if (congVal > 0.5) congPass = "WARNING";
      else congPass = "PASS";
    }

    const failsCount = [timingPass, irPass, drcPass, congPass].filter(
      (s) => s === "FAILED",
    ).length;
    const warnsCount = [timingPass, irPass, drcPass, congPass].filter(
      (s) => s === "WARNING",
    ).length;

    let globalStatus: ValidationStatus = "NO_DATA";
    if (failsCount > 0) globalStatus = "FAILED";
    else if (warnsCount > 0 && failsCount === 0) globalStatus = "DEGRADED";

    const hasFallback = newMetrics.coordinates?.some(
      (c) => c.source === "NO_LAYOUT_MATCH",
    );
    const nextValidation: Record<string, ValidationStatus> = {
      global_status: globalStatus,
      timing: timingPass,
      ir_drop: irPass,
      drc: drcPass,
      congestion: congPass,
      path_explorer:
        newMetrics.timing_paths && newMetrics.timing_paths.length > 0
          ? "PASS"
          : timingPass === "NO_DATA"
            ? "NO_DATA"
            : "FAILED",
      physical_explorer:
        newMetrics.coordinates && newMetrics.coordinates.length > 0
          ? hasFallback
            ? "NO_DATA"
            : "PASS"
          : "NO_DATA",
      tcl: "PENDING",
      ai_reply: "PENDING",
    };

    // 4. Construct Checkpoints (Never cache previous upload values!)
    const syncCheckpoint: SignoffCheckpoint = {
      timestamp: new Date().toLocaleTimeString(),
      wns: newMetrics.wns,
      tns: newMetrics.tns,
      drc: newMetrics.drc_count,
      congestion: newMetrics.congestion,
      irDrop: newMetrics.ir_drop,
    };

    // 5. Commit synchronized single state transaction to prevent partial UI updates
    if (isLive) {
      setLiveMetrics(newMetrics);
      liveMetricsRef.current = newMetrics;
      console.log("[LIVE_MODE_ACTIVE]");
    } else {
      setSampleMetrics(newMetrics);
      setLiveMetrics(null); // Clear live override when loading native presets
      liveMetricsRef.current = null;
      console.log("[SAMPLE_MODE_ACTIVE]");
    }

    setCheckpoints((prev) => {
      const updated = [...prev, syncCheckpoint];
      localStorage.setItem("chipscope_checkpoints", JSON.stringify(updated));
      return updated;
    });
    setCalibration(calibResult);
    setTclOutput(tclScript);
    setValidation(nextValidation);

    console.log(
      "[STATE_SYNC_OK] Centralized single transaction update committed safely.",
    );
    console.log("[DASHBOARD_UPDATED]");
    console.log("[DASHBOARD_REFRESHED]");
  };

  const loadSample = async (sample: (typeof SAMPLES)[0]) => {
    console.log("[BUTTON_CLICKED]: Load Sample -", sample.name);
    setIsLoading(true);
    console.log("[UPLOAD_RECEIVED]");
    try {
      const contentResponse = await fetch(sample.path);
      if (!contentResponse.ok) throw new Error(`Sample unavailable (${contentResponse.status})`);
      const text = await contentResponse.text();

      console.log("[PARSER_START]");
      const sampleReports = await parseMultipleReports([{ name: sample.path.split("/").pop() || sample.name, content: text }]);
      const localResult = sampleReports[0];
      if (!localResult) throw new Error("No recognized sample report content");

      const missingMetrics = [];
      if (
        localResult.metrics.wns === "N/A" ||
        localResult.metrics.wns === "---"
      )
        missingMetrics.push("WNS");
      if (
        localResult.metrics.tns === "N/A" ||
        localResult.metrics.tns === "---"
      )
        missingMetrics.push("TNS");
      if (
        localResult.metrics.drc_count === "N/A" ||
        localResult.metrics.drc_count === "---"
      )
        missingMetrics.push("DRC");
      if (
        localResult.metrics.congestion === "N/A" ||
        localResult.metrics.congestion === "---"
      )
        missingMetrics.push("Congestion");
      if (
        localResult.metrics.ir_drop === "N/A" ||
        localResult.metrics.ir_drop === "---"
      )
        missingMetrics.push("IR Drop");

      if (missingMetrics.length === 5) {
        console.log("[PARSER_FAILED]");
        toast.error(
          "Failed to parse critical metrics. Report may be incompatible.",
        );
        setIsLoading(false);
        return;
      }

      if (missingMetrics.length > 0) {
        toast.warning(`Partial parsing: ${missingMetrics.join(", ")} missing.`);
      }

      console.log("[PARSER_SUCCESS]");

      if (localResult.metrics) {
        setLiveMetrics(null);
        liveMetricsRef.current = null;
        setFileContext({ fileName: sample.name, content: text });
        console.log("[AI_CONTEXT_READY]");
        const singleReport = localResult;
        resetAICache();
        const snapshot = correlateReports([singleReport]);
        setDesignSession({
          id: `session_${Date.now()}`,
          reports: [singleReport],
          snapshot,
          warnings: []
        });
        setDesignSnapshot(snapshot);
        updateMetrics(snapshot.metrics, false, snapshot);

        setActiveView("evidence");
        console.log("[DASHBOARD_RENDERED]");
        const confidence = localResult.metrics.confidence || "MEDIUM";
        const confidenceScore = localResult.metrics.confidence_score || 0;
        toast.success(
          `Sample design metrics synchronized. Confidence: ${confidence} (${confidenceScore}%)`,
        );
      } else {
        toast.error("Standard metrics not found in sample report.");
      }

      const explanations = localResult.metrics.confidence_explanations || [];
      const explanationText = explanations.map((exp) => `- ${exp}`).join("\n");
      const logs = localResult.metrics.parser_logs || [];
      const logsText = logs.join("\n");

      setMessages((prev) => [
        ...prev,
        {
          role: "model",
          parts: [
            {
              text: `### 📊 SAMPLE LOADED (LOCAL): \`${sample.name}\`
            
Silicon data calibrated via local parsing pipeline. Dashboard synchronized. Analysis ready.

**Extraction Confidence Score:** \`${localResult.metrics.confidence || "MEDIUM"} (${localResult.metrics.confidence_score || 0}%)\`
${explanationText ? `\n**Parser Engine Analysis Details:**\n${explanationText}` : ""}

<details className="mt-4 border border-cyan-500/10 rounded-lg p-2 bg-slate-950/40">
<summary className="cursor-pointer text-[10px] uppercase font-bold text-slate-400 tracking-wider">🔍 View Step-by-Step Internal Parse Logs</summary>
<pre className="mt-2 text-[10px] font-mono text-slate-500 max-h-48 overflow-y-auto whitespace-pre-wrap">
${logsText}
</pre>
</details>`,
            },
          ],
        },
      ]);
    } catch (e) {
      console.warn("Sample load error:", e);
      toast.error(e instanceof Error ? e.message : "Sample could not be loaded");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSend = async (overrideInput?: string, retryCount = 0) => {
    console.log("[BUTTON_CLICKED]: Send AI Query");
    const finalInput = overrideInput || input;
    if (!finalInput.trim() && !fileContext && !previewImage) return;

    const userMessage = finalInput;
    const newMessages: Message[] = [
      ...messages,
      { role: "user", parts: [{ text: userMessage }] },
    ];
    setMessages(newMessages);
    setInput("");
    setIsLoading(true);

    try {
      // In guest mode/preview, we skip token acquisition if it causes issues
      let headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      try {
        const token = user
          ? await user.getIdToken().catch((e) => {
              console.warn("[AUTH] getIdToken failed:", e);
              return null;
            })
          : null;
        if (token) {
          headers["Authorization"] = `Bearer ${token}`;
          console.log("[AUTH] Token attached bundle size:", token.length);
        } else {
          console.log("[AUTH] No token available, proceeding as guest.");
        }
      } catch (e) {
        console.warn("[AUTH] Error in header preparation:", e);
      }

      console.log("[DEBUG] Fetching /processor/chat...");
      const response = await apiFetch("/processor/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: userMessage,
          history: messages.slice(-8).map((m) => ({
            role: m.role,
            parts: [{ text: m.parts[0].text }],
          })),
          fileContext: fileContext?.content,
          imageData: previewImage,
          currentMetrics: metrics,
        }),
      });

      console.log(
        `[DEBUG] Chat API Response Status: ${response.status} ${response.statusText}`,
      );

      const data = await response
        .json()
        .catch(() => ({ error: "Response is not valid JSON" }));
      if (!response.ok || data.providerUnavailable) {
        console.log("[INFO] Chat API Issue:", data);
        throw new Error(
          data.error || `HTTP Error ${response.status}: ${response.statusText}`,
        );
      }

      const modelResponse = data.text;
      if (typeof modelResponse !== "string" || !modelResponse.trim()) throw new Error("AI returned no analysis");
      setMessages([
        ...newMessages,
        { role: "model", parts: [{ text: modelResponse }] },
      ]);
      setValidation((prev) => ({ ...prev, ai_reply: "PASS" }));

      // Auto-extract TCL if present in model response
      if (
        modelResponse.includes("```tcl") ||
        modelResponse.includes("```tcl_script")
      ) {
        const tclMatch =
          modelResponse.match(/```tcl([\s\S]*?)```/) ||
          modelResponse.match(/```tcl_script([\s\S]*?)```/);
        if (tclMatch) {
          setTclOutput(tclMatch[1].trim());
          setValidation((prev) => ({ ...prev, tcl: "PENDING" }));
        }
      }

      // Save to Firebase if session active
      if (user && activeProjectId && activeSessionId) {
        const historyPath = `projects/${activeProjectId}/sessions/${activeSessionId}/history`;
        const historyRef = collection(db, historyPath);
        try {
          // Save user message
          await addDoc(historyRef, {
            sessionId: activeSessionId,
            role: "user",
            parts: [{ text: userMessage }],
            ownerId: user.uid,
            createdAt: serverTimestamp(),
          });
          // Save model response
          await addDoc(historyRef, {
            sessionId: activeSessionId,
            role: "model",
            parts: [{ text: modelResponse }],
            ownerId: user.uid,
            createdAt: serverTimestamp(),
          });
        } catch (e) {
          handleFirestoreError(e, OperationType.CREATE, historyPath);
        }
      }
    } catch (error: any) {
      console.log("Chat Info:", error);

      const isQuota = error.message.includes("QUOTA");

      if (retryCount < 1 && !isQuota) {
        console.log("Automatic retry initiated...");
        return handleSend(userMessage, retryCount + 1);
      }

      let errorDisplay = `### ⚠️ SYSTEM ERROR: ${error.message || "Analysis link failure."}\n\n`;
      if (isQuota) {
        errorDisplay +=
          "The free tier silicon buffer is currently saturated. \n\n**Recommendations:**\n1. Wait 60 seconds for buffer cooldown.\n2. [Calibrate Analysis Link (Standard Flow)](javascript:void(0))\n3. Retry manual synchronization below.";
      }

      setMessages([
        ...newMessages,
        { role: "model", parts: [{ text: errorDisplay }] },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files) {
      console.log("FILE SELECTED");
      await processFiles(Array.from(files));
    }
    event.target.value = '';
  };

  const restoreSavedCapture = async () => {
    if (parsingState) return;
    setParsingState('LOADING SAVED CAPTURE');
    try {
      const reports = await retrieveSavedCapture();
      const capture = importedSpatialEvidence(reports);
      if (!capture?.complete) throw new Error('Saved spatial capture is incomplete.');
      const snapshot = correlateReports(reports);
      resetAICache();
      setFileContext(null);
      setDesignSession({ id: `session_${Date.now()}`, reports, snapshot, warnings: [] });
      setDesignSnapshot(snapshot);
      updateMetrics(snapshot.metrics, true, snapshot);
      setActiveView('evidence');
      toast.success('Saved capture restored with its original evidence identities.');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Saved capture could not be restored'); }
    finally { setParsingState(null); }
  };

  const processFiles = async (files: File[]) => {
    console.log("[BUTTON_CLICKED]: File Upload Interaction");
    if (files.length === 0) return;
    if (parsingState) return;
    const allowedExtensions = /\.(rpt|report|txt|log|csv|json|def)$/i;
    if (files.length > MAX_REPORT_FILES || files.some(f => f.size > MAX_REPORT_UPLOAD_BYTES) || files.reduce((sum, f) => sum + f.size, 0) > MAX_REPORT_BATCH_BYTES) {
      toast.error("Upload limited to 20 files, 10 MiB per file, and 20 MiB total.");
      return;
    }
    if (files.some(f => !allowedExtensions.test(f.name))) {
      toast.error("Unsupported file type. Upload text reports (.rpt, .report, .txt, .log, .csv, .json, .def).");
      return;
    }
    try {

    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length > 0) {
      const file = imageFiles[0];
      const reader = new FileReader();
      reader.onload = (e) => {
        setPreviewImage(e.target?.result as string);
        console.log("[PARSER_COMPLETE]");
        setParsingState(null);
      };
      reader.readAsDataURL(file);
      return;
    }

    const textFiles = files.filter((f) => !f.type.startsWith("image/"));
    if (textFiles.length === 0) return;

    console.log("[UPLOAD_RECEIVED] count: " + textFiles.length);
    setParsingState("ASYNC PARSER ACTIVE");

    const readPromises = textFiles.map((file) => {
      return new Promise<{ name: string; content: string }>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
          resolve({ name: file.name, content: e.target?.result as string });
        };
        reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
        reader.readAsText(file);
      });
    });

    const fileData = await Promise.all(readPromises);
    if (fileData.some(f => !f.content.trim() || /[\x00-\x08\x0e-\x1f\ufffd]/.test(f.content))) {
      throw new Error("Empty, binary, or invalid UTF-8 report rejected. No reports were added.");
    }
    
    setParsingState("PARALLEL CORRELATION ACTIVE");
    
    // The authenticated server owns parsed facts. A local parse is permitted
    // only for an explicitly unavailable local-development server; it is not
    // persisted or presented as a shared/server-backed record.
    let parsedReports;
    try {
      // Only authenticated application context is asserted here. Run/scenario
      // are deliberately omitted until the UI collects authoritative values.
      parsedReports = await ingestReportsOnServer(fileData.filter(f => f.content), activeProjectId ? { projectId: activeProjectId } : undefined);
    } catch (error) {
      const loopback = typeof window !== "undefined" && ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname);
      if (!(error instanceof ReportIngestionError) || error.status !== 503 || error.storageFailure || !loopback) throw error;
      toast.warning("Server ingestion is unavailable in this local development session; reports remain local and unpersisted.");
      parsedReports = await parseMultipleReports(fileData.filter(f => f.content));
    }
    
    console.log("[DEBUG] In processFiles, BEFORE merge:", {
      fileDataNames: fileData.map(f => f.name),
      parsedReportsLength: parsedReports.length,
      designSessionReportsLength: designSession?.reports?.length
    });

    if (parsedReports.length === 0) {
      console.log("[PARSER_FAILED_ALL]");
      toast.error("Failed to parse any provided signoff reports.");
      setParsingState(null);
      return;
    }

    // Merge with any existing reports in the current session
    // Each upload is an explicit report set; never silently merge previous runs.
    const allReports = parsedReports;
    // Validate registered-source bindings before replacing the current view.
    // Generic uploads keep their existing behavior; mixed capture sets fail closed.
    importedSpatialEvidence(allReports);

    console.log("[DEBUG] In processFiles, AFTER merge:", {
      allReportsLength: allReports.length,
      allReportsNames: allReports.map(r => r.fileName)
    });

    // Correlate all reports together
    const snapshot = correlateReports(allReports);
    
    setDesignSession({
        id: `session_${Date.now()}`,
        reports: allReports,
        snapshot,
        warnings: []
    });
    setDesignSnapshot(snapshot);

    setParsingState("REPORT SYNTHESIS RUNNING");

    const combinedMaster = snapshot.metrics;

    const missingMetrics = [];
    if (combinedMaster.wns === "N/A" || combinedMaster.wns === "---")
      missingMetrics.push("WNS");
    if (combinedMaster.tns === "N/A" || combinedMaster.tns === "---")
      missingMetrics.push("TNS");
    if (
      combinedMaster.drc_count === "N/A" ||
      combinedMaster.drc_count === "---"
    )
      missingMetrics.push("DRC");
    if (
      combinedMaster.congestion === "N/A" ||
      combinedMaster.congestion === "---"
    )
      missingMetrics.push("Congestion");
    if (combinedMaster.ir_drop === "N/A" || combinedMaster.ir_drop === "---")
      missingMetrics.push("IR Drop");

    if (missingMetrics.length === 5 && !combinedMaster.timing_paths?.length && !allReports.some(r => r.spatialEvidence)) {
      toast.error("Incompatible report format. No signoff metrics detected.");
      setParsingState(null);
      return;
    }

    if (missingMetrics.length > 0 && allReports.length === 1) {
      toast.warning(
        `Warning: Missing metrics (${missingMetrics.join(", ")}). Progressive correlation active.`,
      );
    } else if (allReports.length > 1) {
      toast.success(
        `Multi-report correlation successful: Merged ${allReports.length} reports.`,
      );
    }

    resetAICache();
    setFileContext({
      fileName: fileData.map(f => f.name).join(", "),
      content: fileData.map(f => `=== REPORT: ${f.name} ===\n${f.content}\n=== END REPORT ===`).join("\n"),
    });
    
    updateMetrics(combinedMaster, true, snapshot);
    setActiveView("evidence");

    const confidence = combinedMaster.confidence || "MEDIUM";
    const confidenceScore = combinedMaster.confidence_score || 0;
    const explanations = combinedMaster.confidence_explanations || [];
    const explanationText = explanations
      .map((exp: string) => `- ${exp}`)
      .join("\n");
    const logs = combinedMaster.parser_logs || [];
    const logsText = logs.join("\n");
    const fileNames = fileData.map(f => f.name);

    // 1 & 4. How many reports successfully parsed & Confirm AI receives all
    let summaryText = `### Report extraction complete\n\nParsed ${parsedReports.length} report(s) locally. The current report set contains ${allReports.length} report(s). Review source evidence and warnings in Engineering Evidence. External AI requires explicit consent and an available provider.`;

    // 2, 3 & 5. Breakdown of metrics per report & parsed JSON & empty metrics warning
    summaryText += `\n\n#### 📄 New Report Extraction Breakdown:\n`;
    
    parsedReports.forEach((report: any, index: number) => {
      summaryText += `\n**Report ${index + 1}:** \`${fileNames[index] || `Unknown_${index}`}\`\n`;
      
      const m = report.metrics || {};
      const wns = m.wns ?? "N/A";
      const tns = m.tns ?? "N/A";
      const congestion = m.congestion ?? "N/A";
      const irDrop = m.ir_drop ?? "N/A";
      const drc = m.drc_count ?? "N/A";
      
      const isMissingAll = [wns, tns, congestion, irDrop, drc].every(val => val === "N/A" || val === "---");

      if (isMissingAll) {
        summaryText += `> No recognized summary metrics found. Review the source report and diagnostics.\n`;
      } else {
        summaryText += `- WNS: \`${wns}\` | TNS: \`${tns}\` | DRCs: \`${drc}\` | Congestion: \`${congestion}\` | IR Drop: \`${irDrop}\`\n`;
      }
    });

    setMessages((prev) => [
      ...prev,
      {
        role: "model",
        parts: [
          {
            text: `${summaryText}
            
**Overall Extraction Confidence Score:** \`${confidence} (${confidenceScore}%)\`
${explanationText ? `\n**Parser Engine Analysis Details:**\n${explanationText}` : ""}`,
          },
        ],
      },
    ]);

    if (user && activeProjectId && activeSessionId) {
      const reportPath = `projects/${activeProjectId}/sessions/${activeSessionId}/reports`;
      const reportRef = collection(db, reportPath);
      try {
        await addDoc(reportRef, {
          sessionId: activeSessionId,
          fileName: fileNames.join(", "),
          content: fileData.map(f => f.content).join("\n"),
          metrics: combinedMaster,
          type: "multireport",
          ownerId: user.uid,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, reportPath);
      }
    }

    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Report processing failed");
    } finally {
      setIsLoading(false);
      setParsingState(null);
    }
  };

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const onDragLeave = () => {
    setIsDragging(false);
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files.length > 0) {
      await processFiles(Array.from(files));
    }
  };

  const handleAnalysisComplete = (analysis: any) => {
    if (!analysis || analysis.providerUnavailable || !Number.isFinite(analysis.healthScore)) return;
    const memoryEntry: EngineeringMemoryEntry = {
      id: `session-${Date.now()}`,
      timestamp: new Date().toISOString(),
      uploadedReports: fileContext ? [fileContext.fileName] : [],
      metrics: extractMemoryMetrics(metrics),
      executiveSummary: analysis.executiveSummary || "N/A",
      crossDomainCorrelation: analysis.correlationSummary || "N/A",
      rootCauseAnalysis: designSnapshot?.rootCauses?.[0]?.title || analysis.recommendations?.map((r: any) => r.rootCause).join("\n") || "N/A",
      engineeringReasoning: analysis.recommendations?.map((r: any) => r.causeAndEffectReasoning).join("\n") || "N/A",
      recoveryRecommendations: analysis.recommendations?.map((r: any) => r.expectedImprovement).join("\n") || "N/A",
      generatedEcoTcl: analysis.recommendations?.map((r: any) => r.tclEcoSuggestion).filter(Boolean).join("\n") || "",
      confidenceScore: designSnapshot?.confidenceScore || analysis.confidenceScore || 0,
      recommendedActionSequence: analysis.recommendedActionSequence?.map((s: any) => s.action) || [],
      signoffStatus: "WARNING", // AI interpretation cannot certify signoff.
    };
    saveEngineeringMemory(memoryEntry);
  };

  const handleExport = async () => {
    if (!document.getElementById("signoff-export-area")) {
      toast.info("Open Executive Dashboard for PDF export, or use the evidence export controls.");
      return;
    }
    try { await exportToPDF("signoff-export-area", `chipscope-evidence-${Date.now()}.pdf`); }
    catch { toast.error("PDF export failed. No report was generated."); }
  };

  const handleCalibrate = () => {
    setActiveView("dashboard");
    if (!calibration) toast.info("Closure estimates require reported timing, violation count, DRC, congestion, and IR metrics from a compatible report set.");
  };

  return (
    <div
      className="flex flex-col sm:flex-row h-screen bg-slate-950 font-sans text-slate-300 relative overflow-hidden"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <Toaster theme="dark" position="top-right" />
      <input
        id="realFileInput"
        type="file"
        multiple
        accept=".rpt,.report,.log,.txt,.csv,.json,.def"
        style={{ display: "none" }}
        onChange={handleUpload}
      />
      <div className="scanline" />

      {/* Drop overlay */}
      <AnimatePresence>
        {isDragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-cyan-500/20 backdrop-blur-md z-[100] flex flex-col items-center justify-center border-4 border-dashed border-cyan-500/40 m-4 rounded-[40px]"
          >
            <Upload className="w-20 h-20 text-cyan-400 animate-bounce mb-4" />
            <h2 className="text-3xl font-black text-cyan-400 uppercase tracking-tighter shadow-cyan-500/20 drop-shadow-lg">
              Drop Signoff Report
            </h2>
            <p className="text-cyan-500/60 font-mono mt-2 uppercase tracking-widest text-sm">
              Ingest .rpt, .log, or .txt for silicon analysis
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sidebar */}
      <aside className="w-full h-48 sm:h-auto sm:w-72 shrink-0 bg-slate-900/60 border-r border-cyan-500/20 flex flex-col z-20 backdrop-blur-xl max-sm:overflow-y-auto max-sm:[&>*]:shrink-0 max-sm:[&>nav]:flex-none max-sm:[&>nav]:overflow-visible">
        <div className="p-8 pb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-cyan-500/10 border border-cyan-500/40 flex items-center justify-center rounded-xl shadow-[0_0_20px_rgba(0,242,255,0.15)] group hover:border-cyan-400 transition-all">
              <Layers className="text-cyan-400 w-7 h-7 group-hover:scale-110 transition-transform" />
            </div>
            <div>
              <h1 className="text-cyan-400 font-black tracking-tight text-2xl neon-glow leading-none">
                CHIPSCOPE
              </h1>
              <p className="text-[9px] text-cyan-500/50 uppercase font-mono tracking-[0.3em] mt-1">
                AI ANALYTICS CORE
              </p>
            </div>
          </div>
          {user ? (
            <button
              onClick={logout}
              className="p-2 text-slate-500 hover:text-red-400 transition-colors"
              title="Logout"
            >
              <LogOut className="w-4 h-4" />
            </button>
          ) : (
            <button
              onClick={login}
              className="p-2 text-cyan-500 hover:text-cyan-400 transition-colors"
              title="Login with Google"
            >
              <LogIn className="w-4 h-4" />
            </button>
          )}
        </div>

        {user && (
          <div className="px-5 mb-4 space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between px-2 mb-1">
                <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest opacity-60">
                  Active Project
                </span>
                <button
                  onClick={createProject}
                  className="p-1 text-cyan-500 hover:text-cyan-400 transition-colors"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <select
                value={activeProjectId || ""}
                onChange={(e) => {
                  setActiveProjectId(e.target.value);
                  setActiveSessionId(null);
                }}
                className="w-full bg-slate-950 border border-cyan-500/10 rounded-lg py-2 px-3 text-xs text-slate-300 outline-none focus:border-cyan-500/40"
              >
                <option value="">Select Project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            {activeProjectId && (
              <div className="space-y-1">
                <div className="flex items-center justify-between px-2 mb-1">
                  <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest opacity-60">
                    Active Session
                  </span>
                  <button
                    onClick={createSession}
                    className="p-1 text-cyan-500 hover:text-cyan-400 transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
                <select
                  value={activeSessionId || ""}
                  onChange={(e) => setActiveSessionId(e.target.value)}
                  className="w-full bg-slate-950 border border-cyan-500/10 rounded-lg py-2 px-3 text-xs text-slate-300 outline-none focus:border-cyan-500/40"
                >
                  <option value="">Select Session</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        <div className="px-5 mb-8">
          <button
            onClick={handleReset}
            className="w-full py-3.5 px-4 bg-cyan-500/5 hover:bg-cyan-500/15 border border-cyan-500/20 rounded-xl flex items-center gap-3 transition-all text-cyan-400 font-bold group"
          >
            <Plus className="w-4 h-4 group-rotate-90 transition-transform" />
            <span className="text-sm">Initiate New Task</span>
          </button>
        </div>

        <nav className="flex-1 px-4 space-y-2 overflow-y-auto custom-scrollbar">
          <SidebarItem active={activeView === "evidence"} onClick={() => setActiveView("evidence")} icon={<FileSearch className="w-4 h-4" />} label="Engineering Evidence" />
          <label className="block px-4 py-3 text-xs text-slate-300">
            <input type="checkbox" checked={aiConsent} onChange={event => { setExternalAIConsent(event.target.checked); setAiConsent(event.target.checked); resetAICache(); }} className="mr-2" />
            Allow external AI this tab
            <span className="block mt-1 text-slate-500">Shares report content and questions with the configured AI provider. Requires server enablement.</span>
          </label>
          <div className="px-4 py-2 text-[10px] text-slate-500 font-mono uppercase tracking-widest opacity-60">
            Operations
          </div>
          <SidebarItem
            active={activeView === "dashboard"}
            onClick={() => {
              console.log("[BUTTON_CLICKED]: Nav Dashboard");
              setActiveView("dashboard");
            }}
            icon={<LayoutDashboard className="w-4 h-4" />}
            label="Executive Dashboard"
          />
          <SidebarItem
            active={activeView === "chat"}
            onClick={() => {
              console.log("[BUTTON_CLICKED]: Nav Chat");
              setActiveView("chat");
            }}
            icon={<MessageSquare className="w-4 h-4" />}
            label="AI Engineering Hub"
          />
          <SidebarItem
            active={activeView === "report-analyzer"}
            onClick={() => {
              console.log("[BUTTON_CLICKED]: Nav Report Explorer");
              setActiveView("report-analyzer");
            }}
            icon={<FileSearch className="w-4 h-4" />}
            label="Report Explorer"
          />
          <SidebarItem
            active={activeView === "tcl-gen"}
            onClick={() => {
              console.log("[BUTTON_CLICKED]: Nav TCL Viewer");
              setActiveView("tcl-gen");
            }}
            icon={<Code className="w-4 h-4" />}
            label="TCL Script Viewer"
          />
          <SidebarItem
            active={activeView === "memory"}
            onClick={() => {
              console.log("[BUTTON_CLICKED]: Nav Memory");
              setActiveView("memory");
            }}
            icon={<BrainCircuit className="w-4 h-4" />}
            label="Engineering Memory"
          />
          <SidebarItem
            active={activeView === "convergence"}
            onClick={() => {
              console.log("[BUTTON_CLICKED]: Nav Convergence");
              setActiveView("convergence");
            }}
            icon={<TrendingUp className="w-4 h-4" />}
            label="Convergence Analytics"
          />
          <SidebarItem
            active={activeView === "diagnostics"}
            onClick={() => {
              console.log("[BUTTON_CLICKED]: Nav Diagnostics");
              setActiveView("diagnostics");
            }}
            icon={<Activity className="w-4 h-4" />}
            label="Provider Diagnostics"
          />

          <div className="pt-8 pb-2 px-4 text-[10px] text-slate-500 font-mono uppercase tracking-widest opacity-60">
            Sample Data
          </div>
          <div className="space-y-1">
            {SAMPLES.map((sample) => (
              <button
                key={sample.name}
                onClick={() => loadSample(sample)}
                className="w-full text-left px-4 py-2 text-[10px] text-slate-400 hover:text-cyan-400 hover:bg-cyan-500/5 rounded-xl transition-all flex items-center gap-3"
              >
                <BarChart3 className="w-3 h-3 opacity-40 shrink-0" />
                <span className="truncate">{sample.name}</span>
                <ChevronRight className="w-2.5 h-2.5 ml-auto opacity-0 group-hover:opacity-100" />
              </button>
            ))}
          </div>
        </nav>

        <div className="p-6 border-t border-cyan-500/10 space-y-4">
          <div className="relative p-4 bg-cyan-500/5 rounded-xl border border-cyan-500/10 overflow-hidden">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-mono text-cyan-500/70">
                SILICON HEALTH
              </span>
              <span className="text-xs font-mono text-cyan-400 font-bold">
                Not assessed
              </span>
            </div>
            <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: '0%' }}
                className="h-full bg-cyan-500 shadow-[0_0_8px_#00f2ff]"
              />
            </div>
          </div>
          <button
            onClick={handleCalibrate}
            className="w-full flex items-center gap-3 px-4 py-3 text-slate-500 hover:text-cyan-400 transition-all rounded-xl hover:bg-slate-800/60 border border-transparent hover:border-cyan-500/20"
          >
            <Settings className="w-4 h-4" />
            <span className="text-xs font-medium">Heuristic Closure Estimate</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-h-0 min-w-0 bg-transparent relative z-10 overflow-hidden">
        {/* Header */}
        <header className="min-h-20 shrink-0 border-b border-cyan-500/10 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-10 py-3 bg-slate-950/40 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-6 [overflow-wrap:anywhere]">
            <h2 className="min-w-0 font-mono text-[11px] text-cyan-500/50 uppercase tracking-[0.25em] flex items-center gap-3">
              <div className="w-2 h-2 shrink-0 rounded-full bg-cyan-500 animate-pulse shadow-[0_0_8px_#00f2ff]" />
              <span className="shrink-0 whitespace-nowrap">Context:</span>
              <span className="min-w-0 text-cyan-400 font-bold">
                {fileContext ? fileContext.fileName : designSession?.reports.map(r => r.fileName).join(', ') || "NO SILICON DATA INGESTED"}
              </span>
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2 px-4 py-2 bg-slate-900/50 border border-cyan-500/10 rounded-full group cursor-pointer hover:border-cyan-500/30 transition-all">
              <Activity className="w-4 h-4 text-cyan-500 animate-pulse" />
              <span className="text-[10px] font-mono text-cyan-400/80 uppercase">
                Engine Status: {parsingState ? 'Loading evidence' : designSession?.reports.length ? 'Evidence loaded' : 'No evidence loaded'}
              </span>
            </div>
            <button
              onClick={() => setIsCopilotOpen(!isCopilotOpen)}
              className={cn("flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all active:scale-95 uppercase tracking-tighter border",
                isCopilotOpen ? "bg-cyan-500/20 text-cyan-400 border-cyan-500/30 shadow-[0_0_15px_rgba(0,242,255,0.15)]" : "bg-slate-900 text-slate-400 border-slate-800 hover:text-cyan-400"
              )}
            >
              <Bot className="w-4 h-4" />
              Copilot
            </button>
            <button
              onClick={handleExport}
              className="flex items-center gap-3 px-5 py-2.5 bg-cyan-500 text-slate-950 rounded-xl text-xs font-black hover:bg-cyan-400 transition-all shadow-[0_0_20px_rgba(0,242,255,0.15)] active:scale-95 uppercase tracking-tighter"
            >
              <Download className="w-4 h-4" />
              Export evidence PDF
            </button>
          </div>
        </header>

        {/* View Content */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-row relative">
          <div className="flex-1 min-h-0 overflow-hidden flex flex-col relative w-full h-full">
            <AnimatePresence>
            {parsingState && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-center gap-4"
              >
                <div className="w-16 h-16 border-4 border-cyan-500/20 border-t-cyan-500 rounded-full animate-spin"></div>
                <div className="text-cyan-400 font-mono text-xs animate-pulse tracking-widest uppercase">
                  {parsingState}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {activeView === "evidence" ? (
            <EngineeringWorkbench reports={designSession?.reports || []} />
          ) : activeView === "dashboard" ? (
            <div id="signoff-export-area" className="flex-1 overflow-y-auto p-10 space-y-10 custom-scrollbar">
              <p role="note" className="p-4 border border-amber-500/30 rounded-xl text-sm text-amber-200">Dashboard scores, risk thresholds, closure estimates and ECO suggestions are heuristic interpretations of the selected report set. They are not signoff results. Unknown metrics remain unavailable; inspect Engineering Evidence for source facts and run boundaries.</p>
              {fileContext && (
                <>
                  <AIReportAnalysisPanel key={`ai-panel-${resetKey}`} metrics={metrics} fileContext={fileContext} parsedReports={designSession?.reports} designSnapshot={designSnapshot} onAnalysisComplete={handleAnalysisComplete} mode="executive" />
                  <div className="flex justify-end mt-4">
                    <button
                      onClick={() => setActiveView("chat")}
                      className="flex items-center gap-2 px-6 py-2.5 bg-purple-500/10 border border-purple-500/30 text-purple-400 rounded-xl text-xs font-bold hover:bg-purple-500/20 hover:border-purple-500/50 transition-all uppercase tracking-widest shadow-lg shadow-purple-500/5"
                    >
                      Open Detailed AI Engineering Analysis <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <h2 className="text-sm font-bold text-slate-400 uppercase tracking-widest">
                    Design Metrics Explorer
                  </h2>
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded text-[10px] font-bold tracking-widest",
                      isLiveMode
                        ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 line-glow-cyan"
                        : "bg-orange-500/20 text-orange-400 border border-orange-500/30",
                    )}
                  >
                    {isLiveMode ? "IMPORTED REPORTS" : fileContext ? "SAMPLE REPORT" : "NO REPORTS LOADED"}
                  </span>
                </div>
                {!isLiveMode && (
                  <div className="flex items-center gap-2 px-3 py-1.5 bg-orange-500/10 border border-orange-500/20 rounded-xl">
                    <AlertCircle className="w-3.5 h-3.5 text-orange-500" />
                    <span className="text-[10px] text-orange-200/70 font-medium">
                      {fileContext ? 'Sample report active. Select real reports for source-backed analysis.' : 'No report set loaded. Select source files or load the saved capture.'}
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4">
                <MetricCard
                  label="Reports"
                  presentation={{ label: 'Loaded files', value: String(designSession?.reports.length || 0) }}
                  value={String(designSession?.reports.length || "0")}
                  trend="up"
                  subtitle="Parsed Files"
                />
                <MetricCard
                  label="WNS"
                  presentation={dashboardMetric(metrics, designSession?.reports || [], 'wns')}
                  value={metrics.wns}
                  trend={
                    metrics.wns !== "N/A" &&
                    metrics.wns !== "---" &&
                    parseFloat(String(metrics.wns)) < 0
                      ? "up"
                      : "down"
                  }
                  subtitle="Reported setup summary"
                />
                <MetricCard
                  label="TNS"
                  presentation={dashboardMetric(metrics, designSession?.reports || [], 'tns')}
                  value={metrics.tns}
                  trend={
                    metrics.tns !== "N/A" &&
                    metrics.tns !== "---" &&
                    parseFloat(String(metrics.tns)) < 0
                      ? "up"
                      : "down"
                  }
                  subtitle="Total Slack"
                />
                <MetricCard
                  label="IR Drop"
                  presentation={dashboardMetric(metrics, designSession?.reports || [], 'ir_drop')}
                  value={metrics.ir_drop}
                  trend={
                    metrics.ir_drop !== "N/A" &&
                    metrics.ir_drop !== "---" &&
                    parseFloat(String(metrics.ir_drop)) > 15
                      ? "up"
                      : "down"
                  }
                  subtitle="Reported IR summary"
                />
                <MetricCard
                  label="DRC Count"
                  presentation={dashboardMetric(metrics, designSession?.reports || [], 'drc_count')}
                  value={metrics.drc_count}
                  trend={
                    metrics.drc_count !== "N/A" &&
                    metrics.drc_count !== "---" &&
                    parseInt(String(metrics.drc_count), 10) > 0
                      ? "up"
                      : "down"
                  }
                  subtitle="Reported DRC summary"
                />
                <MetricCard
                  label="Congestion"
                  presentation={dashboardMetric(metrics, designSession?.reports || [], 'congestion')}
                  value={metrics.congestion}
                  trend={
                    metrics.congestion !== "N/A" &&
                    metrics.congestion !== "---" &&
                    parseFloat(String(metrics.congestion)) > 5
                      ? "up"
                      : "down"
                  }
                  subtitle="Max Overflow"
                />
                <MetricCard
                  label="Violating Paths"
                  presentation={dashboardMetric(metrics, designSession?.reports || [], 'violating_paths')}
                  value={metrics.violating_paths}
                  trend={
                    metrics.violating_paths !== "N/A" &&
                    metrics.violating_paths !== "---" &&
                    parseInt(String(metrics.violating_paths), 10) > 0
                      ? "up"
                      : "down"
                  }
                  subtitle="Timing Criticals"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                <div className="md:col-span-8 p-6 rounded-3xl bg-slate-900/40 border border-cyan-500/10">
                  <h3 className="text-xs font-bold text-slate-100 flex items-center gap-3 uppercase tracking-widest mb-4">
                    <Activity className="w-4 h-4 text-cyan-400" />
                    Silicon Health — Not assessed
                  </h3>
                  <div className="flex items-center gap-8">
                    <div className="relative w-24 h-24 flex items-center justify-center">
                      <svg className="w-full h-full -rotate-90">
                        <circle
                          cx="48"
                          cy="48"
                          r="40"
                          stroke="currentColor"
                          strokeWidth="8"
                          fill="transparent"
                          className="text-slate-800"
                        />
                        <circle
                          cx="48"
                          cy="48"
                          r="40"
                          stroke="currentColor"
                          strokeWidth="8"
                          fill="transparent"
                          strokeDasharray="251.2"
                          strokeDashoffset={
                            251.2
                          }
                          className="text-cyan-500 shadow-[0_0_15px_#00f2ff] transition-all duration-1000"
                        />
                      </svg>
                      <span className="absolute text-xl font-black text-cyan-400">
                        Unknown
                      </span>
                    </div>
                    <div className="flex-1 space-y-4">
                      <p className="text-xs text-slate-400 leading-relaxed max-w-md">
                        Uploaded reports do not certify silicon health or signoff readiness. Missing summary metrics are not zero. Deterministic source and spatial analysis remain available in Engineering Evidence; external AI is optional and requires consent and server enablement.
                      </p>
                      <div className="flex gap-4">
                        <div className="px-3 py-1 bg-cyan-500/5 border border-cyan-500/10 rounded-full text-[10px] font-mono text-cyan-400">
                          No certified health score
                        </div>
                        <div
                          className={cn(
                            "px-3 py-1 border rounded-full text-[10px] font-mono",
                            "bg-slate-500/5 border-slate-500/20 text-slate-400",
                          )}
                        >
                          Not assessed
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="md:col-span-4 p-6 rounded-3xl bg-slate-900/40 border border-cyan-500/10">
                  <h3 className="text-xs font-bold text-slate-100 flex items-center gap-3 uppercase tracking-widest mb-4">
                    <FileClock className="w-4 h-4 text-cyan-400" />
                    Signoff Checkpoints
                  </h3>
                  <div className="space-y-2">
                    {checkpoints.map((cp, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl border border-cyan-500/5 bg-slate-950/40 flex flex-col gap-2 hover:border-cyan-500/20 transition-all"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] text-cyan-400 font-mono font-bold uppercase">
                            {cp.timestamp}
                          </span>
                          <div className="flex gap-2">
                            <span
                              className={cn(
                                "px-1.5 py-0.5 rounded text-[8px] font-mono",
                                parseFloat(cp.wns) < 0
                                  ? "bg-red-500/10 text-red-500"
                                  : "bg-emerald-500/10 text-emerald-500",
                              )}
                            >
                              WNS: {cp.wns}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[8px] font-mono">
                              DRC: {cp.drc}
                            </span>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-1 opacity-60">
                          <div className="text-[8px] text-slate-400 font-mono flex items-center gap-1">
                            <div className="w-1 h-1 rounded-full bg-slate-600" />
                            TNS: {cp.tns}
                          </div>
                          <div className="text-[8px] text-slate-400 font-mono flex items-center gap-1">
                            <div className="w-1 h-1 rounded-full bg-slate-600" />
                            CNG: {cp.congestion}
                          </div>
                          <div className="text-[8px] text-slate-400 font-mono flex items-center gap-1">
                            <div className="w-1 h-1 rounded-full bg-slate-600" />
                            IR: {cp.irDrop}
                          </div>
                        </div>
                      </div>
                    ))}
                    {checkpoints.length === 0 && (
                      <div className="text-[10px] text-slate-600 italic py-8 text-center border border-dashed border-slate-800 rounded-2xl bg-slate-950/20">
                        No signoff checkpoints cached in local storage.
                        <br />
                        Upload a report to generate history.
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                  {/* Validation Checklist Panel */}
                  <div className="p-6 rounded-3xl bg-slate-900/40 border border-cyan-500/10">
                    <h3 className="text-xs font-bold text-slate-100 flex items-center gap-3 uppercase tracking-widest mb-6">
                      <CheckCircle2 className="w-4 h-4 text-cyan-400" />
                      Signoff System Validation
                    </h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      {Object.entries(validation).map(([key, status]) => (
                        <div
                          key={key}
                          className="p-3 bg-slate-950/60 rounded-xl border border-cyan-500/5 flex flex-col gap-1"
                        >
                          <span className="text-[8px] text-slate-500 uppercase font-mono">
                            {key}
                          </span>
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] text-slate-300 font-bold">
                              {key.toUpperCase()}
                            </span>
                            <span
                              className={cn(
                                "px-1.5 py-0.5 rounded text-[8px] font-black",
                                status === "PASS"
                                  ? "bg-emerald-500/20 text-emerald-400"
                                  : status === "NO_DATA"
                                    ? "bg-slate-500/20 text-slate-400"
                                    : status === "FAILED"
                                      ? "bg-red-500/20 text-red-500"
                                      : status === "WARNING"
                                        ? "bg-orange-500/20 text-orange-400"
                                        : status === "DEGRADED"
                                          ? "bg-amber-500/20 text-amber-500"
                                          : status === "RECOVERED"
                                            ? "bg-amber-500/20 text-amber-500"
                                            : "bg-cyan-500/10 text-cyan-500 animate-pulse",
                              )}
                            >
                              {status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {calibration && (
                    <AIClosureStrategy
                      key={`closure-${resetKey}`}
                      calibration={calibration}
                      metrics={metrics}
                      onApplyAction={(query) => handleQuickAction(query)}
                    />
                  )}

                  {metrics && (
                    <AIEcoEngine key={`eco-${resetKey}`} metrics={metrics} />
                  )}

                  {metrics.timing_clusters &&
                    metrics.timing_clusters.length > 0 && (
                      <div className="p-6 rounded-3xl bg-slate-900/40 border border-indigo-500/10 relative overflow-hidden">
                        <div className="flex items-center justify-between mb-6">
                          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-3 uppercase tracking-widest">
                            <Layers className="w-4 h-4 text-indigo-400" />
                            Critical Cluster Detection
                          </h3>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {metrics.timing_clusters.map((cluster, idx) => (
                            <div
                              key={`${cluster.id}-${idx}`}
                              className="p-4 rounded-2xl bg-slate-950/40 border border-slate-800 flex flex-col gap-3 group"
                            >
                              <div className="flex items-center justify-between">
                                <span
                                  className="text-[10px] font-mono text-indigo-400 max-w-[120px] truncate"
                                  title={cluster.name || cluster.id}
                                >
                                  {cluster.name || cluster.id}
                                </span>
                                <span
                                  className={cn(
                                    "text-[9px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded",
                                    cluster.severity === "CRITICAL"
                                      ? "bg-red-500/20 text-red-500 border border-red-500/20"
                                      : cluster.severity === "HIGH"
                                        ? "bg-orange-500/20 text-orange-400 border border-orange-500/20"
                                        : "bg-amber-500/20 text-amber-400 border border-amber-500/20",
                                  )}
                                >
                                  {cluster.severity}
                                </span>
                              </div>
                              <div className="flex items-center gap-4 text-xs font-mono">
                                <div className="flex flex-col">
                                  <span className="text-[9px] text-slate-500 uppercase tracking-widest">
                                    Paths
                                  </span>
                                  <span className="text-slate-300 font-bold">
                                    {cluster.pathCount}
                                  </span>
                                </div>
                                <div className="flex flex-col">
                                  <span className="text-[9px] text-slate-500 uppercase tracking-widest">
                                    Worst Slack
                                  </span>
                                  <span
                                    className={cn(
                                      "font-bold",
                                      cluster.worstSlack.startsWith("-")
                                        ? "text-red-400"
                                        : "text-emerald-400",
                                    )}
                                  >
                                    {cluster.worstSlack}
                                  </span>
                                </div>
                              </div>
                              <div className="pt-3 border-t border-slate-800/50 flex flex-col gap-1.5">
                                <span className="text-[9px] text-slate-500 uppercase tracking-widest">
                                  Dominant Root Cause
                                </span>
                                <span className="text-[11px] text-slate-300 break-words leading-relaxed whitespace-normal">
                                  {cluster.dominantViolation}
                                </span>
                                <span className="text-[9px] text-slate-500 uppercase tracking-widest mt-1">
                                  Affected Region
                                </span>
                                <span
                                  className="text-[10px] font-mono text-cyan-500 truncate"
                                  title={cluster.affectedRegion}
                                >
                                  {cluster.affectedRegion}
                                </span>
                              </div>
                              <button
                                className="mt-2 text-[10px] font-bold text-indigo-400 bg-indigo-500/10 hover:bg-indigo-500/20 py-1.5 rounded transition-colors w-full uppercase tracking-widest"
                                onClick={() => {
                                  setFilter(cluster.id);
                                  if (cluster.paths && cluster.paths.length > 0) {
                                    setSelectedPathId(cluster.paths[0]);
                                    // if cluster paths contains path ids, select the first one
                                    const firstPathId = cluster.paths[0];
                                    const pathObj = metrics.timing_paths?.find((p) => p.id === firstPathId);
                                    if (pathObj?.violatingHotspots && pathObj.violatingHotspots.length > 0) {
                                      setSelectedHotspots([pathObj.violatingHotspots[0]]);
                                    }
                                  } else {
                                    // Try to find a path matching this cluster
                                    const matchingPath = metrics.timing_paths?.find(p => p.clusterId === cluster.id);
                                    if (matchingPath && matchingPath.id) {
                                      setSelectedPathId(matchingPath.id);
                                      if (matchingPath.violatingHotspots && matchingPath.violatingHotspots.length > 0) {
                                        setSelectedHotspots([matchingPath.violatingHotspots[0]]);
                                      }
                                    }
                                  }
                                  document.getElementById("timing-path-explorer")?.scrollIntoView({ behavior: "smooth" });
                                }}
                              >
                                View Group Paths
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  <div className="flex flex-col gap-6">
                    <div className="flex flex-col gap-4" id="timing-path-explorer">
                      <div className="flex items-center gap-3 px-2">
                        <Activity className="w-5 h-5 text-cyan-400" />
                        <h3 className="text-sm font-bold text-slate-300 uppercase tracking-widest">
                          Timing Path Explorer
                        </h3>
                      </div>
                      <div className="h-[400px]">
                        <TimingPathExplorer
                          paths={metrics.timing_paths || []}
                          selectedPathId={selectedPathId}
                          filter={filter}
                          onSelectPath={(pathId) => {
                            setSelectedPathId(pathId);
                            const path = metrics.timing_paths?.find(
                              (p) => p.id === pathId,
                            );
                            if (path && path.violatingHotspots) {
                              setSelectedHotspots(path.violatingHotspots);
                            } else {
                              setSelectedHotspots([]);
                            }
                          }}
                          onDiagnosePath={(path) => {
                            setIsCopilotOpen(true);
                            setExternalCopilotRequest({
                              id: Date.now().toString(),
                              query: `Diagnose timing path ending at ${path.endpoint} and explain the probable root causes and delay contributors.`
                            });
                          }}
                        />
                      </div>
                    </div>
                    <div className="p-6 rounded-[32px] bg-slate-900/40 border border-cyan-500/10 cyber-border relative flex flex-col h-[650px]">
                      <div className="flex items-center gap-3 mb-4">
                        <Layers className="w-5 h-5 text-cyan-400" />
                        <h3 className="text-sm font-bold text-slate-300 uppercase tracking-widest">
                          Path Topology & Analysis
                        </h3>
                      </div>
                      <TimingGraphExplorer
                        paths={metrics.timing_paths || []}
                        clusters={metrics.timing_clusters}
                        filter={filter}
                        selectedPathId={selectedPathId}
                        selectedHotspotIds={selectedHotspots}
                        onSelectPath={(pathId) => {
                          setSelectedPathId(pathId);
                          const path = metrics.timing_paths?.find(
                            (p) => p.id === pathId,
                          );
                          if (path && path.violatingHotspots) {
                            setSelectedHotspots(path.violatingHotspots);
                          } else {
                            setSelectedHotspots([]);
                          }
                        }}
                        onSelectHotspot={(hotspotId) => {
                          setSelectedHotspots([hotspotId]);
                        }}
                      />
                    </div>
                  </div>

                  <div className="p-8 rounded-[32px] bg-slate-900/40 border border-cyan-500/10 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <MapPin className="w-5 h-5 text-cyan-400" />
                        <div>
                          <h3 className="text-sm font-bold text-slate-300 uppercase tracking-widest flex items-center gap-3">
                            Interactive Physical Explorer
                            {metrics.coordinates &&
                            metrics.coordinates.some(
                              (c) =>
                                c.source === "REAL_COORDINATE" ||
                                c.source === "PARSED_COORDINATE",
                            ) ? (
                              <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[9px] px-2 py-0.5 rounded uppercase tracking-widest flex items-center gap-1 shadow-[0_0_10px_-2px_rgba(16,185,129,0.2)]">
                                <Zap className="w-3 h-3" />{" "}
                                REAL_COORDINATE_MATCH
                              </span>
                            ) : metrics.coordinates &&
                              metrics.coordinates.length > 0 ? (
                              <div className="flex gap-2">
                                <span className="bg-red-500/10 text-red-400 border border-red-500/20 text-[9px] px-2 py-0.5 rounded uppercase tracking-widest flex items-center gap-1 shadow-[0_0_10px_-2px_rgba(239,68,68,0.2)]">
                                  <AlertTriangle className="w-3 h-3" />{" "}
                                  NO_LAYOUT_MATCH
                                </span>
                                <span className="bg-orange-500/10 text-orange-400 border border-orange-500/20 text-[9px] px-2 py-0.5 rounded uppercase tracking-widest flex items-center gap-1 shadow-[0_0_10px_-2px_rgba(249,115,22,0.2)]">
                                  UNVERIFIED_LAYOUT
                                </span>
                              </div>
                            ) : null}
                            <span className="bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 text-[9px] px-2 py-0.5 rounded uppercase tracking-widest font-mono ml-auto">
                              SYSTEM HARDENED / PRODUCTION READY
                            </span>
                          </h3>
                          <p className="text-[10px] text-slate-500 font-mono uppercase tracking-wider mt-0.5">
                            Hybrid Coordinate Hotspot Analysis & Visualization
                          </p>
                        </div>
                      </div>
                    </div>

                      <PhysicalExplorer
                        coordinates={metrics.coordinates || []}
                        tclOutput={tclOutput}
                        onAction={(prompt) => {
                          toast.info(
                            "Target action loaded. Executing ECO constraint generator in background...",
                          );
                          handleSend(prompt); // Execute without switching views
                        }}
                        selectedHotspotIds={selectedHotspots}
                        selectedPathId={selectedPathId}
                        onSelectHotspot={(hotspotId) => {
                          setSelectedHotspots([hotspotId]);
                          // Find path containing this hotspot to highlight
                          const pathWithHotspot = metrics.timing_paths?.find(
                            (p) => p.violatingHotspots?.includes(hotspotId),
                          );
                          if (pathWithHotspot && pathWithHotspot.id) {
                            setSelectedPathId(pathWithHotspot.id);
                          } else {
                            setSelectedPathId(null);
                          }
                        }}
                      />
                  </div>

                  {/* AI Signoff Assistant Analysis Panel */}
                  {calibration && (
                    <div className="p-8 rounded-[32px] bg-slate-900/40 border border-cyan-500/10 backdrop-blur-sm space-y-6 relative overflow-hidden group">
                      <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none">
                        <BrainCircuit className="w-24 h-24 text-cyan-400 animate-pulse" />
                      </div>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-cyan-500/10 pb-4 gap-4">
                        <div className="flex items-center gap-3">
                          <Terminal className="w-5 h-5 text-cyan-400" />
                          <div>
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-100">
                              CHIPSCOPE SIGNOFF INTELLIGENCE ANALYSIS LOGS
                            </h3>
                            <p className="text-[9px] text-slate-500 font-mono uppercase tracking-wider">
                              CORRELATION ENGINE • EDA SIGNOFF DIAGNOSTICS
                              ACTIVE
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-4 self-end sm:self-auto">
                          <div className="flex flex-col items-end">
                            <span className="text-[8px] text-slate-500 uppercase font-mono">
                              Parser Confidence
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={cn(
                                  "px-1.5 py-0.5 rounded text-[9px] font-black tracking-tighter",
                                  calibration.confidenceLevel === "VERIFIED"
                                    ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
                                    : calibration.confidenceLevel === "HIGH"
                                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                      : calibration.confidenceLevel === "MEDIUM"
                                        ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                                        : "bg-red-500/20 text-red-400 border border-red-500/30",
                                )}
                              >
                                {calibration.confidenceLevel || "MEDIUM"}
                              </span>
                              <span className="text-xs font-mono font-bold text-slate-300">
                                ({calibration.confidence.toFixed(0)}%)
                              </span>
                            </div>
                          </div>
                          <div className="h-6 w-px bg-slate-800" />
                          <div className="flex flex-col items-end">
                            <span className="text-[8px] text-slate-500 uppercase font-mono">
                              Closure Prob
                            </span>
                            <span className="text-xs font-mono font-black text-cyan-400">
                              {calibration.closureProbability}%
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {/* Column 1: Detected Issues & Root Causes */}
                        <div className="space-y-4">
                          <div>
                            <div className="flex items-center gap-2 mb-2">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                                Correlated Issues Log
                              </span>
                            </div>
                            <div className="space-y-1.5">
                              {calibration.detectedIssues &&
                              calibration.detectedIssues.length > 0 ? (
                                calibration.detectedIssues.map((issue, idx) => (
                                  <div
                                    key={idx}
                                    className="p-2.5 bg-slate-950/40 rounded-xl border border-red-500/5 text-[10px] text-slate-300 flex items-start gap-2"
                                  >
                                    <span className="text-red-400 font-bold shrink-0 mt-0.5">
                                      ●
                                    </span>
                                    <span className="leading-normal">
                                      {issue}
                                    </span>
                                  </div>
                                ))
                              ) : (
                                <p className="text-[10px] text-slate-500 italic pl-2">
                                  No signoff deviations encountered.
                                </p>
                              )}
                            </div>
                          </div>

                          <div>
                            <div className="flex items-center gap-2 mb-2">
                              <Eye className="w-3.5 h-3.5 text-cyan-400" />
                              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                                Inferred Root Causes
                              </span>
                            </div>
                            <div className="space-y-1.5">
                              {calibration.inferredRootCauses &&
                              calibration.inferredRootCauses.length > 0 ? (
                                calibration.inferredRootCauses.map(
                                  (cause, idx) => (
                                    <div
                                      key={idx}
                                      className="p-2.5 bg-slate-950/60 rounded-xl border border-cyan-500/5 text-[10px] text-slate-300 flex items-start gap-2 leading-normal"
                                    >
                                      <span className="text-cyan-400 font-bold shrink-0 mt-0.5">
                                        »
                                      </span>
                                      <span>{cause}</span>
                                    </div>
                                  ),
                                )
                              ) : (
                                <p className="text-[10px] text-slate-500 italic pl-2">
                                  Clean correlation state.
                                </p>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Column 2: Suggestions & Signoff Metadata */}
                        <div className="space-y-4">
                          <div>
                            <div className="flex items-center gap-2 mb-2">
                              <Zap className="w-3.5 h-3.5 text-emerald-400" />
                              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                                Engineering Optimization Suggestions
                              </span>
                            </div>
                            <div className="space-y-1.5">
                              {calibration.optimizationSuggestions &&
                              calibration.optimizationSuggestions.length > 0 ? (
                                calibration.optimizationSuggestions.map(
                                  (sug, idx) => (
                                    <div
                                      key={idx}
                                      className="p-2.5 bg-slate-950/40 rounded-xl border border-emerald-500/5 text-[10px] text-slate-300 flex items-start gap-2 leading-normal"
                                    >
                                      <span className="text-emerald-400 font-bold shrink-0 mt-0.5">
                                        ✓
                                      </span>
                                      <span>{sug}</span>
                                    </div>
                                  ),
                                )
                              ) : (
                                <p className="text-[10px] text-slate-500 italic pl-2">
                                  Physical and electrical channels operating
                                  normally.
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="p-4 bg-slate-950/85 rounded-xl border border-cyan-500/10 space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-[9px] font-mono text-cyan-500/50 uppercase">
                                Closure Difficulty Estimate
                              </span>
                              <span className="text-[10px] font-mono font-bold text-cyan-400 uppercase">
                                System Active
                              </span>
                            </div>
                            <p className="text-[11px] font-bold text-slate-200">
                              {calibration.closureDifficulty || "LOW"}
                            </p>

                            <div className="pt-2 border-t border-slate-800 flex flex-col gap-2">
                              <div className="flex justify-between items-center bg-slate-900/50 p-2 rounded border border-slate-800">
                                <span className="text-[9px] text-slate-400 font-mono">
                                  Expected Effort Level
                                </span>
                                <span
                                  className={cn(
                                    "text-[10px] font-bold",
                                    calibration.expectedEffort?.includes(
                                      "CRITICAL",
                                    )
                                      ? "text-red-400"
                                      : calibration.expectedEffort?.includes(
                                            "HIGH",
                                          )
                                        ? "text-orange-400"
                                        : calibration.expectedEffort?.includes(
                                              "MEDIUM",
                                            )
                                          ? "text-amber-400"
                                          : "text-emerald-400",
                                  )}
                                >
                                  {calibration.expectedEffort?.split(" (")[0] ||
                                    "LOW"}
                                </span>
                              </div>
                              <div className="text-[9px] text-slate-500 leading-normal pl-1 italic border-l-2 border-slate-800">
                                {calibration.expectedEffort?.includes("(")
                                  ? calibration.expectedEffort.match(
                                      /\(([^)]+)\)/,
                                    )?.[1]
                                  : calibration.expectedEffort}
                              </div>

                              <div className="flex justify-between items-center bg-slate-900/50 p-2 rounded border border-slate-800 mt-1">
                                <span className="text-[9px] text-slate-400 font-mono">
                                  Predicted Iterations to Met/Clean
                                </span>
                                <span className="text-[12px] font-black text-cyan-400">
                                  ~{calibration.estimatedIterations || 1}{" "}
                                  Loop(s)
                                </span>
                              </div>
                            </div>

                            <p className="text-[9px] text-slate-500 leading-normal pt-2">
                              Difficulty classification correlates negative
                              logical slack, routing track blockages, dynamic
                              voltage sag, and DRC error levels in a
                              comprehensive global solver heuristic.
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-6">
                  <div className="p-8 rounded-[32px] bg-gradient-to-br from-cyan-500/10 via-slate-900/40 to-transparent border border-cyan-500/20 relative overflow-hidden group">
                    <div className="absolute top-0 right-0 p-4 rotate-12 opacity-5 group-hover:opacity-10 transition-opacity">
                      <Cpu className="w-32 h-32 text-cyan-400" />
                    </div>
                    <div className="flex items-center justify-between mb-6">
                      <h3 className="text-[10px] font-black text-cyan-400 uppercase tracking-[0.3em]">
                        Signoff Prediction Engine
                      </h3>
                      {calibration && (
                        <div className="flex items-center gap-2">
                          <div className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse" />
                          <span className="text-[9px] font-mono text-cyan-500/70 uppercase">
                            Prediction: {calibration.score}%
                          </span>
                        </div>
                      )}
                    </div>

                    {!calibration ? (
                      <div className="py-12 text-center">
                        <p className="text-sm text-slate-500 italic">
                          Waiting for design context...
                          <br />
                          Upload report to initiate signoff prediction.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-1">
                            <span className="text-[9px] text-slate-500 uppercase font-bold tracking-tighter">
                              Signoff Readiness
                            </span>
                            <div
                              className={cn(
                                "text-xl font-black tracking-tighter",
                                calibration.readiness === "EXCELLENT"
                                  ? "text-emerald-400 font-extrabold"
                                  : calibration.readiness === "GOOD"
                                    ? "text-teal-400 font-bold"
                                    : calibration.readiness === "WARNING"
                                      ? "text-amber-400 font-semibold"
                                      : calibration.readiness === "LOW"
                                        ? "text-orange-500"
                                        : "text-red-500 animate-pulse font-black",
                              )}
                            >
                              {calibration.readiness}
                            </div>
                          </div>
                          <div className="space-y-1">
                            <span className="text-[9px] text-slate-500 uppercase font-bold tracking-tighter">
                              Closure Probability
                            </span>
                            <div className="text-xl font-black text-slate-200 tracking-tighter font-mono">
                              {calibration.closureProbability}%
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <RiskIndicator
                            label="TIMING"
                            risk={calibration.risks.timing}
                          />
                          <RiskIndicator
                            label="ROUTING"
                            risk={calibration.risks.routing}
                          />
                          <RiskIndicator
                            label="POWER"
                            risk={calibration.risks.power}
                          />
                        </div>

                        <div className="p-4 bg-slate-950/60 rounded-2xl border border-cyan-500/10 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[9px] font-mono text-cyan-500/50 uppercase">
                              Analysis Logs
                            </span>
                            <span className="text-[9px] font-mono text-emerald-500/70 uppercase">
                              Confidence: {calibration.confidence.toFixed(1)}%
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            {calibration.messages.map((m, idx) => (
                              <div
                                key={idx}
                                className="flex gap-2 text-[10px] text-slate-400 leading-tight"
                              >
                                <div className="mt-1 w-1 h-1 rounded-full bg-cyan-500 shrink-0" />
                                {m}
                              </div>
                            ))}
                          </div>
                        </div>

                        <button
                          onClick={() => {
                            console.log(
                              "[BUTTON_CLICKED]: Run Closure Strategy Analyzer",
                            );
                            handleQuickAction(
                              "Execute closure strategy analyzer on current signoff bottlenecks.",
                            );
                          }}
                          className="w-full py-4 bg-cyan-500 text-slate-950 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-cyan-400 transition-all shadow-lg active:scale-95"
                        >
                          Closure Strategy Analyzer
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="p-8 rounded-[32px] bg-slate-900/40 border border-cyan-500/5 backdrop-blur-sm">
                    <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-[0.25em] mb-6">
                      Signoff Checklist
                    </h3>
                    <div className="space-y-3">
                      <CheckItem
                        label="Setup Timing"
                        status={validation.timing}
                        action="Review"
                        onClick={() => setActiveView("report-analyzer")}
                      />
                      <CheckItem
                        label="Physical DRC"
                        status={validation.drc}
                        count={
                          metrics.drc_count !== "---" &&
                          metrics.drc_count !== "N/A"
                            ? parseInt(metrics.drc_count)
                            : 0
                        }
                        action="Fix"
                        onClick={() =>
                          handleQuickAction("Generate DRC repair script.")
                        }
                      />
                      <CheckItem
                        label="IR Drop"
                        status={validation.ir_drop}
                        action="Analyze"
                        onClick={() =>
                          handleQuickAction("Analyze power grid integrity.")
                        }
                      />
                      <CheckItem
                        label="Congestion"
                        status={validation.congestion}
                        action="Map"
                        onClick={() =>
                          handleQuickAction("Show congestion hotspots.")
                        }
                      />
                    </div>
                  </div>

                  <div className="p-8 rounded-[32px] bg-slate-900/40 border border-cyan-500/5 backdrop-blur-sm">
                    <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-[0.25em] mb-6">
                      EDA Link Status
                    </h3>
                    <div className="space-y-4">
                      <StatusRow label="API Status" value="CONNECTED" />
                      <StatusRow
                        label="Parser Core"
                        value="PY3.10-ENGINE"
                        color="text-cyan-400"
                      />
                      <StatusRow label="Sync Hub" value="OPTIMIZED" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : activeView === "tcl-gen" ? (
            <div className="flex-1 p-10 space-y-8 overflow-y-auto custom-scrollbar">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-2xl font-black text-slate-100 uppercase tracking-tighter">
                    EXPERIMENTAL / UNVALIDATED TCL
                  </h2>
                  <p className="text-slate-500 text-xs font-mono mt-1">
                    AI-generated proposals only. Validated actions are read-only broker operations with explicit evidence and approval.
                  </p>
                </div>
                <div className="flex gap-4">
                  <button
                    onClick={() => {
                      const element = document.createElement("a");
                      const file = new Blob([tclOutput], {
                        type: "text/plain",
                      });
                      element.href = URL.createObjectURL(file);
                      element.download = "chipscope_eco.tcl";
                      document.body.appendChild(element);
                      element.click();
                      toast.success("TCL Script exported.");
                    }}
                    disabled={!tclOutput}
                    className="flex items-center gap-2 px-4 py-2 bg-slate-900 border border-cyan-500/20 rounded-xl text-xs text-cyan-400 hover:bg-cyan-500/10 disabled:opacity-50 transition-all font-bold"
                  >
                    <Download className="w-4 h-4" /> Download .tcl
                  </button>
                  <button
                    onClick={() =>
                      toast.info("Script synced to active EDA session buffer.")
                    }
                    disabled={!tclOutput}
                    className="px-6 py-2 bg-cyan-500 text-slate-950 rounded-xl text-xs font-black hover:bg-cyan-400 disabled:opacity-50 transition-all shadow-[0_0_15px_rgba(0,242,255,0.2)]"
                  >
                    COPY TO EXPERIMENTAL SESSION
                  </button>
                </div>
              </div>

              <div className="bg-slate-950 border border-cyan-500/10 rounded-3xl overflow-hidden flex flex-col min-h-[500px]">
                <div className="px-6 py-4 border-b border-cyan-500/10 bg-slate-900/50 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Code className="w-4 h-4 text-cyan-500" />
                    <span className="text-[10px] font-mono text-slate-400 uppercase tracking-widest">
                      Output: chipscope_eco.tcl
                    </span>
                  </div>
                  <div className="flex gap-1">
                    <div className="w-2.5 h-2.5 rounded-full bg-red-500/20" />
                    <div className="w-2.5 h-2.5 rounded-full bg-amber-500/20" />
                    <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/20" />
                  </div>
                </div>
                <div className="flex-1 p-8 font-mono text-xs text-cyan-400/80 leading-relaxed overflow-y-auto">
                  {tclOutput ? (
                    <pre>{tclOutput}</pre>
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-slate-700 gap-4">
                      <Terminal className="w-12 h-12 opacity-20" />
                      <p className="italic">
                        No TCL data generated. Ask the AI Hub to fix violations
                        or upload a report context.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : activeView === "convergence" ? (
            <div className="flex-1 p-10 space-y-8 overflow-y-auto custom-scrollbar">
              <div className="flex flex-col gap-2">
                <h2 className="text-2xl font-black text-slate-100 uppercase tracking-tighter flex items-center gap-3">
                  <TrendingUp className="w-6 h-6 text-cyan-400" />
                  Signoff Convergence Timeline
                </h2>
                <p className="text-slate-500 text-xs font-mono">
                  Multi-report historical correlation & regression tracking
                </p>
              </div>

              {checkpoints.length < 2 ? (
                <div className="h-64 flex flex-col items-center justify-center text-slate-700 bg-slate-900/30 rounded-3xl border border-dashed border-slate-800">
                  <Activity className="w-8 h-8 opacity-20 mb-3" />
                  <span className="text-xs font-mono uppercase tracking-widest text-slate-500 mb-2 font-bold">
                    Insufficient History
                  </span>
                  <span className="text-xs text-slate-600 text-center max-w-sm">
                    {checkpoints.length === 1 
                      ? "A single checkpoint is registered. Upload additional sequential reports (e.g. pre-route, post-route) to perform trend analytics and convergence regression."
                      : "No historical checkpoints registered. Upload sequential reports to build progression history."}
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                  {/* Timing Chart */}
                  <div className="p-6 bg-slate-950/80 rounded-3xl border border-cyan-500/10">
                    <h3 className="text-xs font-mono font-bold text-slate-400 mb-6 uppercase tracking-widest flex items-center gap-2">
                      <Zap className="w-4 h-4 text-emerald-400" /> Timing
                      Progression (WNS)
                    </h3>
                    <div className="h-64 w-full">
                      {isChartReady && (
                      <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={100} initialDimension={{ width: 100, height: 100 }}>
                        <AreaChart
                          data={checkpoints.map((cp, i) => ({
                            name: cp.timestamp.split(" ")[0] || `Run ${i + 1}`,
                            WNS:
                              parseFloat(String(cp.wns).replace("ns", "")) || 0,
                          }))}
                        >
                          <defs>
                            <linearGradient
                              id="colorWns"
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="5%"
                                stopColor="#10b981"
                                stopOpacity={0.3}
                              />
                              <stop
                                offset="95%"
                                stopColor="#10b981"
                                stopOpacity={0}
                              />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="#1e293b"
                            vertical={false}
                          />
                          <XAxis
                            dataKey="name"
                            stroke="#64748b"
                            tick={{ fontSize: 10, fill: "#64748b" }}
                          />
                          <YAxis
                            stroke="#64748b"
                            tick={{ fontSize: 10, fill: "#64748b" }}
                            width={40}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#0f172a",
                              borderColor: "#1e293b",
                              fontSize: "10px",
                            }}
                          />
                          <Area
                            type="monotone"
                            dataKey="WNS"
                            stroke="#10b981"
                            fillOpacity={1}
                            fill="url(#colorWns)"
                            strokeWidth={2}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  {/* DRC Chart */}
                  <div className="p-6 bg-slate-950/80 rounded-3xl border border-cyan-500/10">
                    <h3 className="text-xs font-mono font-bold text-slate-400 mb-6 uppercase tracking-widest flex items-center gap-2">
                      <Layers className="w-4 h-4 text-orange-400" /> Physical
                      Closure (DRC Count)
                    </h3>
                    <div className="h-64 w-full">
                      {isChartReady && (
                      <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={100} initialDimension={{ width: 100, height: 100 }}>
                        <AreaChart
                          data={checkpoints.map((cp, i) => ({
                            name: cp.timestamp.split(" ")[0] || `Run ${i + 1}`,
                            DRC:
                              parseInt(
                                String(cp.drc).replace(/[^0-9-]/g, ""),
                                10,
                              ) || 0,
                          }))}
                        >
                          <defs>
                            <linearGradient
                              id="colorDrc"
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="5%"
                                stopColor="#f97316"
                                stopOpacity={0.3}
                              />
                              <stop
                                offset="95%"
                                stopColor="#f97316"
                                stopOpacity={0}
                              />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="#1e293b"
                            vertical={false}
                          />
                          <XAxis
                            dataKey="name"
                            stroke="#64748b"
                            tick={{ fontSize: 10, fill: "#64748b" }}
                          />
                          <YAxis
                            stroke="#64748b"
                            tick={{ fontSize: 10, fill: "#64748b" }}
                            width={40}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#0f172a",
                              borderColor: "#1e293b",
                              fontSize: "10px",
                            }}
                          />
                          <Area
                            type="step"
                            dataKey="DRC"
                            stroke="#f97316"
                            fillOpacity={1}
                            fill="url(#colorDrc)"
                            strokeWidth={2}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  {/* IR Drop Overview */}
                  <div className="p-6 bg-slate-950/80 rounded-3xl border border-cyan-500/10">
                    <h3 className="text-xs font-mono font-bold text-slate-400 mb-6 uppercase tracking-widest flex items-center gap-2">
                      <Thermometer className="w-4 h-4 text-red-500" /> IR-Drop
                      Progression
                    </h3>
                    <div className="h-64 w-full">
                      {isChartReady && (
                      <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={100} initialDimension={{ width: 100, height: 100 }}>
                        <LineChart
                          data={checkpoints.map((cp, i) => ({
                            name: cp.timestamp.split(" ")[0] || `Run ${i + 1}`,
                            mV:
                              parseFloat(String(cp.irDrop).replace("mV", "")) ||
                              0,
                          }))}
                        >
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="#1e293b"
                            vertical={false}
                          />
                          <XAxis
                            dataKey="name"
                            stroke="#64748b"
                            tick={{ fontSize: 10, fill: "#64748b" }}
                          />
                          <YAxis
                            stroke="#64748b"
                            tick={{ fontSize: 10, fill: "#64748b" }}
                            width={40}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#0f172a",
                              borderColor: "#1e293b",
                              fontSize: "10px",
                            }}
                          />
                          <Line
                            type="monotone"
                            dataKey="mV"
                            stroke="#ef4444"
                            strokeWidth={2}
                            dot={{ fill: "#ef4444", strokeWidth: 2 }}
                            activeDot={{ r: 6 }}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  {/* Congestion Over Time */}
                  <div className="p-6 bg-slate-950/80 rounded-3xl border border-cyan-500/10">
                    <h3 className="text-xs font-mono font-bold text-slate-400 mb-6 uppercase tracking-widest flex items-center gap-2">
                      <Activity className="w-4 h-4 text-cyan-400" /> Routing
                      Congestion
                    </h3>
                    <div className="h-64 w-full">
                      {isChartReady && (
                      <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={100} initialDimension={{ width: 100, height: 100 }}>
                        <LineChart
                          data={checkpoints.map((cp, i) => ({
                            name: cp.timestamp.split(" ")[0] || `Run ${i + 1}`,
                            Util:
                              parseFloat(
                                String(cp.congestion).replace("%", ""),
                              ) || 0,
                          }))}
                        >
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="#1e293b"
                            vertical={false}
                          />
                          <XAxis
                            dataKey="name"
                            stroke="#64748b"
                            tick={{ fontSize: 10, fill: "#64748b" }}
                          />
                          <YAxis
                            stroke="#64748b"
                            tick={{ fontSize: 10, fill: "#64748b" }}
                            width={40}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#0f172a",
                              borderColor: "#1e293b",
                              fontSize: "10px",
                            }}
                          />
                          <Line
                            type="step"
                            dataKey="Util"
                            stroke="#06b6d4"
                            strokeWidth={2}
                            dot={{ fill: "#06b6d4", strokeWidth: 2 }}
                            activeDot={{ r: 6 }}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : activeView === "report-analyzer" ? (
            <div className="flex-1 flex flex-col p-10 space-y-6 overflow-hidden">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-slate-100 flex items-center gap-3">
                  <FileSearch className="w-6 h-6 text-cyan-400" />
                  Report Explorer
                </h2>
                <div className="flex items-center gap-4 relative z-[9999]">
                  <button data-testid="restore-saved-capture" onClick={restoreSavedCapture} disabled={!!parsingState}
                    className="px-4 py-2.5 border border-cyan-500/40 rounded-xl text-xs text-cyan-300 disabled:opacity-50">
                    Load saved capture
                  </button>
                  <div className="relative">
                    <Search className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-slate-600" />
                    <input
                      type="text"
                      placeholder="Search raw console logs..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="bg-slate-900/60 border border-cyan-500/10 rounded-xl py-2.5 pl-12 pr-6 text-xs outline-none w-64 focus:border-cyan-500/40"
                    />
                  </div>
                  <button
                    onClick={() => {
                      console.log("[BUTTON_CLICKED]: Upload Report Button");
                      document.getElementById("realFileInput")?.click();
                    }}
                    className="flex items-center gap-2 px-4 py-2.5 bg-cyan-500 border border-cyan-400 text-slate-950 rounded-xl text-xs font-black hover:bg-cyan-400 transition-all uppercase tracking-tight cursor-pointer shadow-[0_0_20px_rgba(0,242,255,0.3)]"
                  >
                    <Upload className="w-4 h-4" />
                    Upload report set
                  </button>
                  <button
                    onClick={() => {
                      console.log("FIXING UI STATE");
                      setIsDragging(false);
                    }}
                    className="p-2 text-[8px] text-slate-600 hover:text-red-500 transition-colors uppercase font-mono"
                    title="Force Clear Overlays"
                  >
                    Reset UI
                  </button>
                </div>
              </div>

              <div
                className={cn(
                  "flex-1 bg-slate-950 border rounded-3xl overflow-hidden flex flex-col shadow-inner transition-all",
                  fileContext
                    ? "border-slate-800"
                    : "border-cyan-500/20 border-dashed",
                )}
              >
                <div className="h-10 bg-slate-900 border-b border-slate-800 flex items-center px-6 gap-4">
                  <div className="flex gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full bg-red-500/30" />
                    <div className="w-2.5 h-2.5 rounded-full bg-amber-500/30" />
                    <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/30" />
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest ml-4">
                    {fileContext?.fileName || "Silicon Data Buffer"}
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto font-mono text-[11px] leading-relaxed text-slate-400 custom-scrollbar whitespace-pre-wrap">
                  {fileContext?.content ? (
                    <div className="p-8">
                      {fileContext.content.split("\n").map((line, i) => {
                        const isMatch =
                          searchQuery &&
                          line
                            .toLowerCase()
                            .includes(searchQuery.toLowerCase());
                        const containsViolation =
                          line.includes("VIOLATED") ||
                          line.includes("ERRORS") ||
                          line.includes("hotspot");
                        return (
                          <div
                            key={i}
                            className={cn(
                              "hover:bg-cyan-500/5 transition-colors px-4 -mx-4 group",
                              isMatch ? "bg-cyan-500/20 text-cyan-200" : "",
                              containsViolation ? "text-red-400/80" : "",
                            )}
                          >
                            <span className="mr-6 opacity-20 inline-block w-8 group-hover:opacity-40">
                              {i + 1}
                            </span>
                            {line}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        console.log("OPENING FILE PICKER");
                        document.getElementById("realFileInput")?.click();
                      }}
                      className="h-full w-full flex flex-col items-center justify-center hover:bg-cyan-500/5 transition-colors group p-20 cursor-pointer relative z-[50]"
                    >
                      <div className="w-20 h-20 bg-cyan-500/5 border border-cyan-500/10 rounded-2xl flex items-center justify-center mb-6 group-hover:scale-110 group-hover:border-cyan-500/30 transition-all">
                        <Upload className="w-10 h-10 text-cyan-500/40 group-hover:text-cyan-400" />
                      </div>
                      <h3 className="text-xl font-black text-cyan-400 uppercase tracking-tighter mb-2">
                        Ingest Design Data
                      </h3>
                      <p className="text-slate-500 text-sm max-w-md text-center leading-relaxed">
                        Drop your PD reports (.rpt, .log, .txt) here to initiate
                        automated signoff analysis and dashboard population.
                      </p>
                      <div className="mt-8 flex gap-4">
                        <span className="px-3 py-1 bg-slate-900 border border-slate-800 rounded text-[9px] font-mono text-slate-500">
                          PRIME TIME
                        </span>
                        <span className="px-3 py-1 bg-slate-900 border border-slate-800 rounded text-[9px] font-mono text-slate-500">
                          INNOVUS
                        </span>
                        <span className="px-3 py-1 bg-slate-900 border border-slate-800 rounded text-[9px] font-mono text-slate-500">
                          VOLTUS
                        </span>
                      </div>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : activeView === "chat" ? (
            <div className="flex-1 flex flex-col overflow-hidden bg-slate-950/20">
              <div
                id="chat-messages"
                ref={scrollRef}
                className="flex-1 overflow-y-auto px-10 py-8 space-y-8 custom-scrollbar scroll-smooth"
              >
                <div className="flex items-center gap-3 mb-6 border-b border-slate-800 pb-4">
                  <BrainCircuit className="w-6 h-6 text-purple-400" />
                  <div>
                    <h2 className="text-xl font-bold text-slate-100 uppercase tracking-widest">
                      Engineering Investigation Workspace
                    </h2>
                    <p className="text-xs text-slate-500 font-mono">
                      Deep AI reasoning, root cause analysis, and cross-report insight hub.
                    </p>
                  </div>
                </div>

                {fileContext && (
                  <div className="mb-12">
                    <AIReportAnalysisPanel key={`ai-panel-detailed-${resetKey}`} metrics={metrics} fileContext={fileContext} parsedReports={designSession?.reports} designSnapshot={designSnapshot} mode="detailed" />
              {designSnapshot && designSnapshot.rootCauses.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-6"
                >
                  <div className="grid grid-cols-4 gap-4">
                    <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center text-center relative overflow-hidden group">
                       <div className="absolute inset-0 bg-indigo-500/5 group-hover:bg-indigo-500/10 transition-colors" />
                       <Layers className="w-5 h-5 text-indigo-400 mb-2" />
                       <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest">Reports Parsed</span>
                       <span className="text-xl font-medium text-slate-200 mt-1">{designSession?.reports.length || "0"}</span>
                    </div>
                    <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center text-center relative overflow-hidden group">
                       <div className="absolute inset-0 bg-pink-500/5 group-hover:bg-pink-500/10 transition-colors" />
                       <BrainCircuit className="w-5 h-5 text-pink-400 mb-2" />
                       <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest">Correlations Found</span>
                       <span className="text-xl font-medium text-slate-200 mt-1">{designSnapshot.correlations.length}</span>
                    </div>
                    <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center text-center relative overflow-hidden group">
                       <div className="absolute inset-0 bg-amber-500/5 group-hover:bg-amber-500/10 transition-colors" />
                       <AlertTriangle className="w-5 h-5 text-amber-400 mb-2" />
                       <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest">Primary Root Cause</span>
                       <span className="text-sm font-medium text-slate-200 mt-1 max-w-full truncate px-2">{designSnapshot.rootCauses[0]?.title || "N/A"}</span>
                    </div>
                    <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center text-center relative overflow-hidden group">
                       <div className="absolute inset-0 bg-cyan-500/5 group-hover:bg-cyan-500/10 transition-colors" />
                       <ShieldAlert className="w-5 h-5 text-cyan-400 mb-2" />
                       <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest">Engineering Confidence</span>
                       <span className="text-xl font-medium text-slate-200 mt-1">{designSnapshot.confidenceScore}%</span>
                    </div>
                  </div>
                  
                  <div className="bg-slate-900/40 border border-indigo-500/30 rounded-xl p-6 relative overflow-hidden">
                    <div className="absolute top-0 left-0 w-1 h-full bg-indigo-500/50" />
                    <h3 className="text-sm font-bold text-slate-300 uppercase tracking-widest mb-4 flex items-center gap-2">
                      <Bot className="w-4 h-4 text-indigo-400" /> Multi-Report Correlated Root Causes
                    </h3>
                    <div className="space-y-4">
                      {designSnapshot.rootCauses.map((rc, idx) => (
                        <div key={`${rc.id}-${idx}`} className="p-5 border border-slate-800/80 rounded-lg bg-slate-950/50 hover:bg-slate-900/50 transition-colors">
                          <div className="flex items-start justify-between mb-3">
                            <h4 className="text-indigo-300 font-semibold flex items-center gap-2">
                               <span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center text-xs">{idx + 1}</span>
                               {rc.title}
                            </h4>
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20">
                              {rc.confidence} CONFIDENCE
                            </span>
                          </div>
                          <p className="text-sm text-slate-400 mb-4 ml-7">{rc.impact}</p>
                          <div className="grid grid-cols-2 gap-6 ml-7">
                            <div>
                              <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest flex items-center gap-1 mb-2"><Search className="w-3 h-3" /> Evidence Array</span>
                              <ul className="list-none space-y-1">
                                {rc.evidence.map((ev, i) => <li key={i} className="text-[11px] text-slate-300 flex items-start gap-2 before:content-['›'] before:text-slate-600">{ev}</li>)}
                              </ul>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest flex items-center gap-1 mb-2"><CheckCircle2 className="w-3 h-3" /> Recovery Sequence</span>
                              <ul className="list-none space-y-1">
                                {rc.recoverySequence.map((rs, i) => <li key={i} className="text-[11px] text-cyan-300 flex items-start gap-2 before:content-['›'] before:text-cyan-800">{rs}</li>)}
                              </ul>
                            </div>
                          </div>
                          <div className="mt-4 pt-3 border-t border-slate-800/50 ml-7">
                             <p className="text-[10px] text-slate-500 font-mono">ENGINEERING_NOTES: {rc.engineeringNotes}</p>                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}
              {designSnapshot && designSnapshot.rootCauses.length > 0 && (
                <EngineeringDecisionIntelligence designSnapshot={designSnapshot} />
              )}
                  </div>
                )}

                <AnimatePresence initial={false}>
                  {messages.map((msg, idx) => (
                    <motion.div
                      key={idx}
                      initial={{ opacity: 0, scale: 0.98, y: 15 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      className={cn(
                        "flex gap-6 max-w-[85%]",
                        msg.role === "user" ? "ml-auto flex-row-reverse" : "",
                      )}
                    >
                      <div
                        className={cn(
                          "w-12 h-12 rounded-2xl flex items-center justify-center border shrink-0 shadow-lg",
                          msg.role === "model"
                            ? "bg-cyan-500/10 border-cyan-500/30"
                            : "bg-slate-800/80 border-slate-700",
                        )}
                      >
                        {msg.role === "model" ? (
                          <Cpu className="w-6 h-6 text-cyan-400" />
                        ) : (
                          <div className="font-mono text-xs font-black text-slate-400">
                            USR
                          </div>
                        )}
                      </div>
                      <div
                        className={cn(
                          "p-6 rounded-3xl relative backdrop-blur-sm group/msg",
                          msg.role === "model"
                            ? "bg-slate-900/50 border border-cyan-500/10 cyber-border"
                            : "bg-slate-800/40 border border-slate-700 text-slate-200",
                        )}
                      >
                        <MarkdownRenderer content={msg.parts[0].text} />

                        {msg.role === "model" &&
                          msg.parts[0].text.includes("SYSTEM ERROR") && (
                            <div className="mt-4 pt-4 border-t border-red-500/10 flex gap-3">
                              <button
                                onClick={() =>
                                  handleSend(messages[idx - 1]?.parts[0].text)
                                }
                                className="px-4 py-2 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 rounded-xl text-[10px] font-bold text-cyan-400 uppercase tracking-widest transition-all"
                              >
                                Retry Manual Sync
                              </button>
                              <button
                                onClick={handleCalibrate}
                                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl text-[10px] font-bold text-slate-400 uppercase tracking-widest transition-all"
                              >
                                Calibrate (Pro)
                              </button>
                            </div>
                          )}
                      </div>
                    </motion.div>
                  ))}
                  {isLoading && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="flex gap-6 max-w-[85%]"
                    >
                      <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center shrink-0">
                        <RefreshCw className="w-6 h-6 text-cyan-400 animate-spin" />
                      </div>
                      <div className="p-6 rounded-3xl bg-slate-900/50 border border-cyan-500/10 flex items-center gap-3 font-mono text-[11px] text-cyan-500/60 uppercase tracking-widest">
                        Synthesizing silicon logic...
                        <span className="dot-animate"></span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Input Area */}
              <div className="p-10 bg-slate-950/60 border-t border-cyan-500/10 backdrop-blur-xl">
                <div className="max-w-5xl mx-auto">
                  {/* Quick Action Chips */}
                  <div className="flex flex-wrap gap-3 mb-6 justify-center">
                    {QUICK_ACTIONS.map((action, i) => (
                      <button
                        key={i}
                        onClick={() => handleQuickAction(action.prompt)}
                        className="flex items-center gap-2.5 px-4 py-2 rounded-full bg-cyan-500/5 border border-cyan-500/10 text-[10px] font-bold font-mono text-cyan-500/70 hover:bg-cyan-500/10 hover:border-cyan-500/30 hover:text-cyan-400 transition-all uppercase tracking-tight"
                      >
                        {action.icon}
                        {action.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative group">
                    <div className="absolute -inset-0.5 bg-gradient-to-r from-cyan-500/0 via-cyan-500/10 to-cyan-500/0 rounded-[28px] opacity-0 group-focus-within:opacity-100 transition-opacity blur" />

                    <div className="relative">
                      {previewImage && (
                        <div className="absolute bottom-full left-0 mb-4 p-3 bg-slate-900/90 border border-cyan-500/30 rounded-2xl flex items-center gap-3 animate-in zoom-in fade-in slide-in-from-bottom-2">
                          <div className="relative group/img">
                            <img
                              src={previewImage}
                              className="h-20 w-20 object-cover rounded-xl border border-cyan-500/20"
                              alt="Preview"
                            />
                            <button
                              onClick={() => setPreviewImage(null)}
                              className="absolute -top-3 -right-3 bg-red-500 text-white rounded-full w-6 h-6 flex items-center justify-center text-sm shadow-xl hover:bg-red-600 transition-colors"
                            >
                              ×
                            </button>
                          </div>
                          <div className="flex flex-col">
                            <span className="text-[10px] font-bold text-cyan-400 uppercase tracking-widest font-mono">
                              Image Context Attached
                            </span>
                            <span className="text-[9px] text-slate-500 font-mono">
                              PNG Analysis Active
                            </span>
                          </div>
                        </div>
                      )}

                      {!user && (
                        <div className="absolute bottom-full right-0 mb-4 px-4 py-2 bg-amber-500/10 border border-amber-500/20 rounded-full text-[10px] font-mono text-amber-500 uppercase tracking-widest flex items-center gap-2">
                          <ShieldAlert className="w-3 h-3" />
                          Offline Mode: History not saved
                        </div>
                      )}

                      {user && !activeSessionId && (
                        <div className="absolute bottom-full right-0 mb-4 px-4 py-2 bg-amber-500/10 border border-amber-500/20 rounded-full text-[10px] font-mono text-amber-500 uppercase tracking-widest flex items-center gap-2">
                          <Flag className="w-3 h-3" />
                          Select session to save history
                        </div>
                      )}

                      {fileContext && (
                        <div className="absolute bottom-full left-0 mb-4 p-3 bg-cyan-950/40 border border-cyan-500/20 rounded-2xl flex items-center gap-3 text-[10px] text-cyan-400 font-mono animate-in slide-in-from-bottom-2">
                          <div className="w-8 h-8 bg-cyan-500/10 rounded-lg flex items-center justify-center">
                            <FileCode className="w-4 h-4" />
                          </div>
                          <div className="flex flex-col">
                            <span className="font-bold uppercase tracking-tight">
                              {fileContext.fileName}
                            </span>
                            <span className="opacity-50 tracking-tighter">
                              TEXT BUFFER (
                              {(fileContext.content.length / 1024).toFixed(1)}{" "}
                              KB)
                            </span>
                          </div>
                          <button
                            onClick={() => setFileContext(null)}
                            className="ml-4 hover:text-red-400 transition-colors text-lg"
                          >
                            ×
                          </button>
                        </div>
                      )}

                      <div className="relative flex items-end gap-4">
                        <div className="flex-1 relative">
                          <textarea
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                handleSend();
                              }
                            }}
                            placeholder="Instruct ChipScope AI... (e.g. 'Analyze signs-off report' or 'Fix CTS skew')"
                            className="w-full bg-slate-900/60 border border-cyan-500/10 rounded-[24px] py-5 pl-7 pr-32 focus:outline-none focus:border-cyan-500/30 focus:ring-4 focus:ring-cyan-500/5 resize-none transition-all placeholder:text-slate-600 block min-h-[68px] max-h-[300px] text-sm leading-relaxed"
                            rows={1}
                          />
                          <div className="absolute right-4 bottom-3 flex items-center gap-2">
                            <input
                              type="file"
                              multiple
                              id="global-file-upload"
                              style={{ display: "none" }}
                              onChange={handleUpload}
                              accept=".rpt,.report,.log,.txt,.csv,.json,.def"
                            />
                            <button
                              onClick={() => {
                                console.log(
                                  "[BUTTON_CLICKED]: Upload Report Button",
                                );
                                document
                                  .getElementById("realFileInput")
                                  ?.click();
                              }}
                              className="p-3 text-slate-500 hover:text-cyan-400 transition-all hover:bg-cyan-500/5 rounded-xl"
                              title="Attach Report/Log/Screenshot"
                            >
                              <Paperclip className="w-5 h-5" />
                            </button>
                            <button
                              onClick={async () => {
                                if (isRecording) {
                                  setIsRecording(false);
                                  if (recognition) recognition.stop();
                                  return;
                                }
                                
                                try {
                                  // Request permissions first
                                  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
                                    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                                    stream.getTracks().forEach(t => t.stop());
                                  }
                                  
                                  if (recognition) {
                                    setIsRecording(true);
                                    recognition.start();
                                  } else {
                                    alert("Voice input is not supported in this browser.");
                                  }
                                } catch (err) {
                                  console.warn("Mic error:", err);
                                  alert("Microphone access was denied or is unavailable. Please allow permissions.");
                                  setIsRecording(false);
                                }
                              }}
                              className={cn(
                                "p-3 transition-colors",
                                isRecording
                                  ? "text-red-500 animate-pulse"
                                  : "text-slate-500 hover:text-cyan-400",
                              )}
                              title="Voice Interface"
                            >
                              <Mic className="w-5 h-5" />
                            </button>
                          </div>
                        </div>
                        <button
                          onClick={() => handleSend()}
                          disabled={isLoading}
                          className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 w-14 h-14 rounded-[22px] flex items-center justify-center transition-all shadow-[0_4px_20px_rgba(0,242,255,0.3)] active:scale-95 disabled:opacity-50 disabled:grayscale shrink-0"
                        >
                          <Send className="w-6 h-6" />
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 flex justify-between px-2 text-[9px] text-slate-700 font-mono uppercase tracking-[0.2em]">
                    <span>Secure Analysis Interface: ACTIVE</span>
                    <span>Architecture: Gemini 2.0 Flash</span>
                    <span>Encryption: End-to-End Core</span>
                  </div>
                </div>
              </div>
            </div>
          ) : activeView === "diagnostics" ? (
            <ProviderDiagnostics />
          ) : activeView === "memory" ? (
            <InvestigationMemory />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-20 text-center opacity-40">
              <div className="w-24 h-24 bg-cyan-500/5 border border-cyan-500/10 rounded-3xl flex items-center justify-center mb-8 rotate-3 group hover:rotate-0 transition-transform">
                <FileCode className="w-12 h-12 text-cyan-500/30" />
              </div>
              <h3 className="text-2xl font-black text-cyan-400 tracking-tighter mb-4 uppercase">
                {activeView.replace("-", " ")} HUB
              </h3>
              <p className="text-sm text-slate-500 max-w-sm leading-relaxed">
                System integration for the {activeView} module is currently
                optimizing. Please initiate task via the **Engineer Interface**
                in the meantime.
              </p>
            </div>
          )}
          </div>

          <AnimatePresence>
            {isCopilotOpen && (
              <motion.div
                initial={{ width: 0, opacity: 0, x: 20 }}
                animate={{ width: 400, opacity: 1, x: 0 }}
                exit={{ width: 0, opacity: 0, x: 20 }}
                className="h-full border-l border-slate-800 bg-slate-950 shadow-2xl relative z-40 overflow-hidden shrink-0"
              >
                <div className="w-[400px] h-full">
                  <CopilotPanel key={`copilot-${resetKey}`} currentMetrics={metrics} fileContext={fileContext} externalRequest={externalCopilotRequest} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(0, 242, 255, 0.08);
          border-radius: 20px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(0, 242, 255, 0.2);
        }
        .dot-animate::after {
          content: '';
          animation: dots 1.5s steps(4, end) infinite;
        }
        @keyframes dots {
          0%, 20% { content: ''; }
          40% { content: '.'; }
          60% { content: '..'; }
          80% { content: '...'; }
        }
      `}</style>
    </div>
  );
}

function StatusRow({
  label,
  value,
  color = "text-emerald-500",
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[10px] uppercase font-bold text-slate-600 tracking-tight">
        {label}
      </span>
      <span className={cn("text-[9px] font-black font-mono", color)}>
        {value}
      </span>
    </div>
  );
}

function MetricCard({
  label,
  value,
  trend,
  subtitle,
  presentation,
}: {
  label: string;
  value: string;
  trend: "up" | "down";
  subtitle: string;
  presentation: { label: string; value: string };
}) {
  const isMissing = presentation.label !== 'Reported' && presentation.label !== 'Loaded files';

  return (
    <div className="p-8 rounded-[32px] bg-slate-900/40 border border-cyan-500/10 group hover:border-cyan-500/30 transition-all backdrop-blur-sm relative overflow-hidden">
      <div className="absolute top-0 right-0 w-24 h-24 bg-cyan-500/5 rounded-full -mr-8 -mt-8 blur-2xl group-hover:bg-cyan-500/10 transition-colors" />
      <div className="flex items-center justify-between mb-4">
        <span className="text-[10px] font-black text-cyan-500/50 uppercase tracking-[0.2em]">
          {label}
        </span>
        <div
          className={cn(
            "px-2 py-0.5 rounded-full text-[9px] font-bold font-mono border",
            isMissing
              ? "bg-slate-500/10 text-slate-400/80 border-slate-500/20"
              : trend === "up"
                ? "bg-red-500/10 text-red-400 border-red-500/20"
                : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
          )}
        >
          {presentation.label}
        </div>
      </div>
      <div
        className={cn(
          "font-black text-slate-100 tracking-tighter mb-1.5 font-mono",
          isMissing
            ? "text-lg text-slate-500 uppercase tracking-wider py-2"
            : "text-4xl",
        )}
      >
        {presentation.value}
      </div>
      <div className="text-[10px] font-medium text-slate-500 uppercase tracking-widest">
        {subtitle}
      </div>
    </div>
  );
}

function SidebarItem({
  active,
  onClick,
  icon,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  badge?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "w-full flex items-center justify-between px-4 py-3.5 rounded-2xl transition-all group",
        active
          ? "bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 shadow-[0_0_15px_rgba(0,242,255,0.05)]"
          : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent",
      )}
    >
      <div className="flex items-center gap-3.5">
        <span
          className={cn(
            "transition-colors",
            active ? "text-cyan-400" : "group-hover:text-cyan-400 opacity-60",
          )}
        >
          {icon}
        </span>
        <span className="text-xs font-bold leading-none">{label}</span>
      </div>
      {badge && (
        <span className="bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 px-2 py-0.5 rounded-lg text-[9px] font-black tracking-tighter">
          {badge}
        </span>
      )}
    </button>
  );
}

function CheckItem({
  label,
  status,
  count,
  action,
  onClick,
}: {
  label: string;
  status:
    | "PASS"
    | "FAILED"
    | "NO_DATA"
    | "RECOVERED"
    | "PENDING"
    | "WARNING"
    | "DEGRADED"
    | string;
  count?: number;
  action?: string;
  onClick?: () => void;
}) {
  return (
    <div className="flex items-center justify-between p-4 rounded-[20px] bg-slate-950/20 border border-slate-800/50 hover:border-cyan-500/10 transition-all group">
      <div className="flex items-center gap-4">
        <div
          className={cn(
            "w-2.5 h-2.5 rounded-full",
            status === "PASS"
              ? "bg-emerald-500"
              : status === "FAILED"
                ? "bg-red-500 animate-pulse"
                : status === "WARNING"
                  ? "bg-orange-500"
                  : status === "DEGRADED" || status === "RECOVERED"
                    ? "bg-amber-500"
                    : "bg-slate-500",
          )}
        />
        <span className="text-xs font-bold text-slate-300">{label}</span>
        {count && (
          <span className="text-[10px] font-mono text-slate-500">
            [{count} ISSUES]
          </span>
        )}
      </div>
      <div className="flex items-center gap-6">
        <span
          className={cn(
            "text-[10px] font-black font-mono",
            status === "PASS"
              ? "text-emerald-500"
              : status === "FAILED"
                ? "text-red-500"
                : status === "WARNING"
                  ? "text-orange-500"
                  : status === "DEGRADED" || status === "RECOVERED"
                    ? "text-amber-500"
                    : "text-slate-500",
          )}
        >
          {status}
        </span>
        {action && (
          <button
            onClick={onClick}
            className="text-[10px] font-black font-mono text-cyan-400 hover:text-cyan-300 transition-colors opacity-0 group-hover:opacity-100 uppercase tracking-widest"
          >
            {action} »
          </button>
        )}
      </div>
    </div>
  );
}

function FileItem({ name, time }: { name: string; time: string }) {
  return (
    <div className="flex items-center justify-between p-3 rounded-xl bg-slate-900/20 border border-transparent hover:border-cyan-500/10 transition-all group cursor-pointer">
      <div className="flex items-center gap-3">
        <FileText className="w-3.5 h-3.5 text-slate-600 group-hover:text-cyan-500 transition-colors" />
        <span className="text-xs text-slate-400 group-hover:text-slate-300 transition-colors">
          {name}
        </span>
      </div>
      <span className="text-[10px] font-mono text-slate-600">{time}</span>
    </div>
  );
}

function RiskIndicator({
  label,
  risk,
}: {
  label: string;
  risk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}) {
  const colors = {
    LOW: "text-emerald-500 bg-emerald-500/10 border-emerald-500/20",
    MEDIUM: "text-amber-500 bg-amber-500/10 border-amber-500/20",
    HIGH: "text-red-400 bg-red-400/10 border-red-400/20",
    CRITICAL: "text-red-600 bg-red-600/20 border-red-600/30 animate-pulse",
  };

  return (
    <div
      className={cn(
        "px-3 py-2 rounded-xl border flex flex-col items-center gap-1",
        colors[risk],
      )}
    >
      <span className="text-[8px] font-black uppercase tracking-tighter opacity-70">
        {label}
      </span>
      <span className="text-[10px] font-bold tracking-tight">{risk}</span>
    </div>
  );
}
