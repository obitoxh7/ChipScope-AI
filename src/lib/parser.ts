import { HotspotCoordinate, TimingPath, TimingCluster, ReportType, ParsedReport, DesignSession, DesignSnapshot, DesignMetrics } from "../types";

import { observedReportContent, parseEvidenceReport, reportDomain, normalizeQuantity, PARSER_VERSION } from "./reportAdapters";
import { NUMBER_TOKEN, formatCanonicalQuantity, normalizeEngineeringQuantity } from './evidenceContract';

export interface ParsedMetrics extends DesignMetrics {
  violations: number;
  max_tran_violations: number;
  critical_paths: TimingPath[];
  worst_node: string;
}

// ==================================================
// METRIC NORMALIZATION ENGINE
// ==================================================

/**
 * Normalizes voltage values (V, uV, µV, mV) to safe mV.
 */
export function normalizeVoltageToMv(value: string | number | undefined | null): string {
 return normalizeQuantity(value, "mV");
}

/**
 * Normalizes time values (ps, ns) to safe ns.
 */
export function normalizeTimeToNs(value: string | number | undefined | null): string {
 return normalizeQuantity(value, "ns");
}

/**
 * Normalizes congestion percentages to safe %.
 */
export function normalizeCongestion(value: string | number | undefined | null): string {
 return normalizeQuantity(value, "%");
}

/**
 * Normalizes DRC error counts.
 */
export function normalizeDrcCount(value: string | number | undefined | null): string {
 return normalizeQuantity(value, "count");
}

// ==================================================
// ROBUST PATTERN EXTRACTION ENGINE
// ==================================================

export interface ExtractionPatterns {
  primary: RegExp[];
  fallback: RegExp[];
  recovery: RegExp[];
}

export const WNS_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bWNS\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\bworst\s+negative\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\bworst\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\bsetup\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\bworst\s+negative\s+slack\b[^\n\r]*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
  ],
  fallback: [
    /\bWNS\s+(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /slack\s*\([^)]*setup[^)]*\)\s*[:=]?\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
    /slack\s*\((?:VIOLATED|MET)\)\s*[:=]?\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
    /slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
    /slack\s+(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
    /\bslack\s+is\s+(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
  ],
  recovery: [
    /(?:wns|slack)[^0-9-]*(-?\d+\.\d+)/i,
    /(-?\d+(?:\.\d+)?)\s*(?:ns|ps)\b/i,
  ],
};

export const TNS_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bTNS\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\btotal\s+negative\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\btotal\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\btotal\s+negative\s+slack\b[^\n\r]*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
  ],
  fallback: [
    /\bTNS\s+(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /tns\s+slack\s*[:=]?\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
    /accumulated\s+slack\s*[:=]?\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
    /total_negative_slack\s*[:=]?\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
  ],
  recovery: [
    /(?:tns|total\s+negative)[^0-9-]*(-?\d+\.\d+)/i,
    /(-?\d+(?:\.\d+)?)\s*(?:ns|ps)\b/i,
  ],
};

export const WHS_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bWHS\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\bworst\s+hold\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\bhold\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
  ],
  fallback: [
    /\bWHS\s+(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /slack\s*\([^)]*hold[^)]*\)\s*[:=]?\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
    /\bmin\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
  ],
  recovery: [
    /(?:whs|hold\s+slack)[^0-9-]*(-?\d+\.\d+)/i,
  ],
};

export const THS_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bTHS\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\btotal\s+hold\s+slack\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
  ],
  fallback: [
    /\bTHS\s+(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /ths\s+slack\s*[:=]?\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
    /total_hold_slack\s*[:=]?\s*(-?\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
  ],
  recovery: [
    /(?:ths|total\s+hold)[^0-9-]*(-?\d+\.\d+)/i,
  ],
};

export const CORE_AREA_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:core|design)\s+area\s*[:=]\s*(\d+(?:\.\d+)?)\b/i,
  ],
  fallback: [
    /area\s*[:=]?\s*(\d+(?:\.\d+)?)/i,
  ],
  recovery: [
    /(?:area)[^0-9-]*(\d+(?:\.\d+)?)/i,
  ],
};

export const CELL_AREA_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:cell|stdcell|standard\s+cell)\s+area\s*[:=]\s*(\d+(?:\.\d+)?)\b/i,
  ],
  fallback: [
    /cell\s+area\s*[:=]?\s*(\d+(?:\.\d+)?)/i,
  ],
  recovery: [
    /(?:cell\s+area)[^0-9-]*(\d+(?:\.\d+)?)/i,
  ],
};

export const LEAKAGE_POWER_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bleakage\s+power\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:mw|uw|w|nw)?)\b/i,
  ],
  fallback: [
    /\bleakage\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mw|uw|w|nw)?)\b/i,
  ],
  recovery: [
    /(?:leakage)[^0-9]*(\d+(?:\.\d+)?)\b/i,
  ],
};

export const DYNAMIC_POWER_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bdynamic\s+power\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:mw|uw|w|nw)?)\b/i,
  ],
  fallback: [
    /\bdynamic\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mw|uw|w|nw)?)\b/i,
  ],
  recovery: [
    /(?:dynamic)[^0-9]*(\d+(?:\.\d+)?)\b/i,
  ],
};

export const TOTAL_POWER_PATTERNS: ExtractionPatterns = {
  primary: [
    /\btotal\s+power\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:mw|uw|w|nw)?)\b/i,
  ],
  fallback: [
    /\bpower\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mw|uw|w|nw)?)\b/i,
  ],
  recovery: [
    /(?:total\s+power)[^0-9]*(\d+(?:\.\d+)?)\b/i,
  ],
};

export const CLOCK_SKEW_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:clock\s+)?skew\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
  ],
  fallback: [
    /skew\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
  ],
  recovery: [
    /(?:skew)[^0-9-]*(\d+(?:\.\d+)?)/i,
  ],
};

export const CLOCK_LATENCY_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:clock\s+)?latency\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
    /\binsertion\s+delay\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:ns|ps)?)\b/i,
  ],
  fallback: [
    /latency\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:ns|ps)?)/i,
  ],
  recovery: [
    /(?:latency)[^0-9-]*(\d+(?:\.\d+)?)/i,
  ],
};

export const IR_DROP_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bWorst\s+IR\s+Drop\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)\b/i,
    /\bmax_dynamic_ir_drop\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)\b/i,
    /\bmax\s+dynamic\s+ir\s+drop\s*[:=]\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)\b/i,
    /\bworst\s+ir\s+drop\b[^\n\r]*[:=]\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)\b/i,
  ],
  fallback: [
    /\bWorst\s+IR\s+Drop\s+(\d+(?:\.\d+)?\s*(?:mv|v)?)\b/i,
    /\bvoltage\s+drop\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)\b/i,
    /\bmax_dynamic_ir\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)\b/i,
    /\bavg_ir\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)\b/i,
    /ir\s*drop\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)/i,
    /ir_drop\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)/i,
    /worst_ir\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:mv|v)?)/i,
  ],
  recovery: [
    /(?:ir\s*drop|worst\s*drop|v_drop)[^0-9]*(\d+(?:\.\d+)?)/i,
    /(\d+(?:\.\d+)?)\s*(?:mv\b|v\b)/i,
  ],
};

export const DRC_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bTOTAL\s+NUM\s+OF\s+DRC\s+ERRORS\s*=\s*(\d+)\b/i,
    /\btotal\s+drc\s+violations\s*[:=]\s*(\d+)\b/i,
    /\bdrc\s+violations\s+count\s*[:=]\s*(\d+)\b/i,
    /\bphysical\s+violations\s*[:=]\s*(\d+)/i,
    /\btotal\s+drc\s+violations\b[^\n\r]*[:=]\s*(\d+)\b/i,
  ],
  fallback: [
    /Total\s+Violations\s*[:=]\s*(\d+)/i,
    /drc\s+errors\s*[:=]?\s*(\d+)/i,
    /drc\s+violations\s*[:=]?\s*(\d+)/i,
    /drc\s+count\s*[:=]?\s*(\d+)/i,
    /\d+\s*(?:violations|errors|drc_errors)\b/i,
    /drc_errors\s*[:=]?\s*(\d+)/i,
  ],
  recovery: [
    /(?:drc|errors|violations)[^0-9]*(\d+)/i,
    /\b(\d+)\s*(?:violations|errors|drc)\b/i,
  ],
};

export const CONGESTION_PATTERNS: ExtractionPatterns = {
  primary: [
    /\btotal\s+overflow\s*\(max\)\s*[:=]\s*(\d+(?:\.\d+)?%?)\b/i,
    /\bTotal\s+overflow\s*.*?\s*(\d+(?:\.\d+)?%)\b/i,
    /\bmax_overflow\s*[:=]\s*(\d+(?:\.\d+)?%?)\b/i,
    /\brouting\s+overflow\s*[:=]\s*(\d+(?:\.\d+)?%?)\b/i,
    /\bglobal\s+routing\s+overflow\s*[:=]\s*(\d+(?:\.\d+)?%?)\b/i,
    /total\s+overflow\s*\(max\)\s*=\s*(\d+(?:\.\d+)?%?)/i,
  ],
  fallback: [
    /\btotal\s+overflow\s*\(average\)\s*[:=]\s*(\d+(?:\.\d+)?%?)\b/i,
    /overflow\s*[:=]\s*(\d+(?:\.\d+)?%?)/i,
    /congestion\s+index\s*[:=]?\s*(\d+(?:\.\d+)?%?)/i,
    /congestion\s+ratio\s*[:=]?\s*(\d+(?:\.\d+)?%?)/i,
    /congestion\s*[:=]?\s*(\d+(?:\.\d+)?%?)/i,
    /density\s*[:=]?\s*(\d+(?:\.\d+)?%?)/i,
    /total_overflow\s*[:=]?\s*(\d+(?:\.\d+)?%?)/i,
  ],
  recovery: [
    /(?:overflow|congestion)[^0-9]*(\d+(?:\.\d+)?)/i,
    /(\d+(?:\.\d+)?)\s*%/i,
  ],
};

export const VIOLATION_PATTERNS: ExtractionPatterns = {
  primary: [
    /\bviolations\s*[:=]\s*(\d+)\b/i,
    /\btotal\s+violating\s+paths\s*[:=]\s*(\d+)\b/i,
    /\btotal\s+violations\s*[:=]\s*(\d+)\b/i,
    /\bnumber\s+of\s+violating\s+paths\s*[:=]\s*(\d+)/i,
    /\bviolating\s+endpoints\s*[:=]\s*(\d+)/i,
  ],
  fallback: [
    /slack\s+is\s+violated\b[^\n]*\b(\d+)\s*times?/i,
    /violated\s+paths\s*[:=]?\s*(\d+)/i,
    /violated\s+endpoints\s*[:=]?\s*(\d+)/i,
    /violating\s+paths\s*[:=]?\s*(\d+)/i,
    /violations\s+(\d+)\b/i,
  ],
  recovery: [
    /(?:violating|violations|violated)[^\d]*(\d+)/i,
    /(\d+)\s*(?:violations|violating)/i,
  ],
};

export const UTILIZATION_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:core|design|placement)\s+utilization\s*[:=]\s*(\d+(?:\.\d+)?%?)\b/i,
    /\butilization\s*[:=]\s*(\d+(?:\.\d+)?%?)\b/i,
  ],
  fallback: [
    /utilization\s+ratio\s*[:=]?\s*(\d+(?:\.\d+)?%?)/i,
    /density\s*[:=]?\s*(\d+(?:\.\d+)?%?)/i,
  ],
  recovery: [
    /utilization[^\d]*(\d+(?:\.\d+)?%?)/i,
  ],
};

export const CELL_COUNT_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:total|standard|std)?\s*cell\s+count\s*[:=]\s*(\d+)\b/i,
    /\bnumber\s+of\s+(?:standard\s+|std\s+)?cells\s*[:=]\s*(\d+)\b/i,
  ],
  fallback: [
    /cell\s+count\s*[:=]?\s*(\d+)/i,
    /instances\s*[:=]?\s*(\d+)/i,
  ],
  recovery: [
    /cells?[^\d]*(\d+)/i,
  ],
};

export const MACRO_COUNT_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:total|number\s+of)\s+macros?\s*[:=]\s*(\d+)\b/i,
    /\bmacro\s+count\s*[:=]\s*(\d+)\b/i,
  ],
  fallback: [
    /macros?\s*[:=]?\s*(\d+)/i,
  ],
  recovery: [
    /macros?[^\d]*(\d+)/i,
  ],
};

export const BUFFER_COUNT_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:total|number\s+of)\s+(?:buffers?|inverters?)\s*[:=]\s*(\d+)\b/i,
    /\bbuffer\s+count\s*[:=]\s*(\d+)\b/i,
  ],
  fallback: [
    /buffers?\s*[:=]?\s*(\d+)/i,
  ],
  recovery: [
    /buffers?[^\d]*(\d+)/i,
  ],
};

export const MAX_FANOUT_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:max|maximum)\s+fanout\s*[:=]\s*(\d+)\b/i,
    /\bfanout\s+violations\s*[:=]\s*(\d+)\b/i,
  ],
  fallback: [
    /fanout\s*[:=]?\s*(\d+)/i,
  ],
  recovery: [
    /fanout[^\d]*(\d+)/i,
  ],
};

export const TRANSITION_VIOLATION_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:max|maximum)\s+transition\s+violations\s*[:=]\s*(\d+)\b/i,
    /\btransition\s+violations\s*[:=]\s*(\d+)\b/i,
  ],
  fallback: [
    /tran\s+violations\s*[:=]?\s*(\d+)/i,
    /max_tran\s*[:=]?\s*(\d+)/i,
  ],
  recovery: [
    /transition[^\d]*(\d+)/i,
  ],
};

export const CAP_VIOLATION_PATTERNS: ExtractionPatterns = {
  primary: [
    /\b(?:max|maximum)\s+capacitance\s+violations\s*[:=]\s*(\d+)\b/i,
    /\bcapacitance\s+violations\s*[:=]\s*(\d+)\b/i,
  ],
  fallback: [
    /cap\s+violations\s*[:=]?\s*(\d+)/i,
    /max_cap\s*[:=]?\s*(\d+)/i,
  ],
  recovery: [
    /capacitance[^\d]*(\d+)/i,
  ],
};

/**
 * Direct Extraction with diagnostics routing and fallback logging.
 */
export function tryExtractWithDiagnostics(
  content: string,
  patterns: ExtractionPatterns,
  normalizer: (val: string) => string,
  metricName: string,
  logs: string[],
): { value: string; tier: "primary" | "fallback" | "recovery" | "none" } {
  logs.push(`[DEBUG] Attempting extraction chain for [${metricName}]`);

  // 1. Primary pass
  for (let i = 0; i < patterns.primary.length; i++) {
    const rx = patterns.primary[i];
    try {
      const match = content.match(rx);
      if (match) {
        const norm = normalizer(match[1]);
        if (norm !== "N/A" && norm !== "---") {
          logs.push(
            `[SUCCESS] Metric [${metricName}] resolved via primary pattern [Index ${i}] with layout matching: "${match[0].trim()}" -> value: "${norm}"`,
          );
          return { value: norm, tier: "primary" };
        } else {
          logs.push(`[WARNING] Metric [${metricName}] rejected impossible/invalid parsed value: "${match[1]}" from primary pattern`);
        }
      }
    } catch (e: any) {
      logs.push(
        `[WARNING] Primary pattern error at index ${i} on [${metricName}]: ${e.message || e}`,
      );
    }
  }

  // 2. Fallback pass
  for (let i = 0; i < patterns.fallback.length; i++) {
    const rx = patterns.fallback[i];
    try {
      const match = content.match(rx);
      if (match) {
        const norm = normalizer(match[1]);
        if (norm !== "N/A" && norm !== "---") {
          logs.push(
            `[SUCCESS] Metric [${metricName}] resolved via fallback pattern [Index ${i}] with layout matching: "${match[0].trim()}" -> value: "${norm}"`,
          );
          return { value: norm, tier: "fallback" };
        } else {
          logs.push(`[WARNING] Metric [${metricName}] rejected impossible/invalid parsed value: "${match[1]}" from fallback pattern`);
        }
      }
    } catch (e: any) {
      logs.push(
        `[WARNING] Fallback pattern error at index ${i} on [${metricName}]: ${e.message || e}`,
      );
    }
  }

  // 3. Recovery pass
  for (let i = 0; i < patterns.recovery.length; i++) {
    const rx = patterns.recovery[i];
    try {
      const match = content.match(rx);
      if (match) {
        const norm = normalizer(match[1]);
        if (norm !== "N/A" && norm !== "---") {
          logs.push(
            `[RECOVERY] Metric [${metricName}] recovered via fallback semantic patterns [Index ${i}] matched details: "${match[0].trim()}" -> value: "${norm}"`,
          );
          return { value: norm, tier: "recovery" };
        } else {
          logs.push(`[WARNING] Metric [${metricName}] rejected impossible/invalid parsed value: "${match[1]}" from recovery pattern`);
        }
      }
    } catch (e: any) {
      logs.push(
        `[WARNING] Recovery pattern error at index ${i} on [${metricName}]: ${e.message || e}`,
      );
    }
  }

  logs.push(
    `[FAIL] Unable to match metric [${metricName}] with any regex pattern pipeline.`,
  );
  return { value: "N/A", tier: "none" };
}

// Deprecated single regex fallback, routing to tryExtractWithDiagnostics
export function tryExtractWithPatterns(
  content: string,
  patterns: ExtractionPatterns,
  normalizer: (val: string) => string,
): string {
  const dummyLogs: string[] = [];
  return tryExtractWithDiagnostics(
    content,
    patterns,
    normalizer,
    "unknown",
    dummyLogs,
  ).value;
}

// Helper to determine sections hierarchically
function getSection(
  line: string,
): "TIMING" | "DRC" | "IR" | "CONGESTION" | null {
  const clean = line.toUpperCase();
  if (
    clean.includes("TIMING SUMMARY") ||
    clean.includes("TIMING ANALYSIS") ||
    clean.includes("TIMING REPORT") ||
    clean.includes("SETUP SLACK") ||
    clean.includes("SETUP ANALYSIS") ||
    clean.includes("STARTPOINT:") ||
    clean.includes("ENDPOINT:") ||
    clean.includes("PATH GROUP")
  ) {
    return "TIMING";
  }
  if (
    clean.includes("DRC SUMMARY") ||
    clean.includes("PHYSICAL VIOLATIONS") ||
    clean.includes("SIGNOFF DRC") ||
    clean.includes("DRC ANALYSIS") ||
    clean.includes("DRC REPORT") ||
    clean.includes("DRC VIOLATIONS") ||
    clean.includes("DRC CHECK") ||
    clean.includes("DRC ERRORS") ||
    clean.includes("RULECHECK")
  ) {
    return "DRC";
  }
  if (
    clean.includes("IR DROP ANALYSIS") ||
    clean.includes("POWER ANALYSIS") ||
    clean.includes("VOLTAGE DROP") ||
    clean.includes("IR DROP") ||
    clean.includes("POWER INTEGRITY") ||
    clean.includes("VOLTUS") ||
    clean.includes("DYNAMIC VOLTAGE SAG")
  ) {
    return "IR";
  }
  if (
    clean.includes("CONGESTION ANALYSIS") ||
    clean.includes("ROUTING OVERFLOW") ||
    clean.includes("GLOBAL ROUTING") ||
    clean.includes("CONGESTION REPORT") ||
    clean.includes("CONGESTION SUMMARY") ||
    clean.includes("OVERFLOW ANALYSIS") ||
    clean.includes("ROUTING SUMMARY") ||
    clean.includes("ROUTING CONGESTION")
  ) {
    return "CONGESTION";
  }
  return null;
}

/**
 * Determine the primary report domain before extracting metrics. A report is
 * deliberately routed to one parser family: running every regex family over
 * every report creates false facts (for example an IR target limit becoming a
 * congestion result). Setup and hold remain distinct labels while both are
 * treated as timing domains during aggregation.
 */
export function detectReportType(content: string, fileName = ""): ReportType {
 return reportDomain(content, fileName);
}

const EMPTY_SEMANTIC_METRICS = {
  wns: "N/A", tns: "N/A", whs: "N/A", ths: "N/A", drc_count: "N/A",
  congestion: "N/A", ir_drop: "N/A", utilization: "N/A", cell_count: "N/A",
  macro_count: "N/A", buffer_count: "N/A", max_fanout: "N/A",
  transition_violations: "N/A", cap_violations: "N/A", core_area: "N/A",
  cell_area: "N/A", leakage_power: "N/A", dynamic_power: "N/A",
  total_power: "N/A", clock_skew: "N/A", clock_latency: "N/A",
};

export function semanticallyExtractMetrics(
  content: string,
  logs: string[],
): {
  wns: string;
  tns: string;
  whs: string;
  ths: string;
  drc_count: string;
  congestion: string;
  ir_drop: string;
  utilization: string;
  cell_count: string;
  macro_count: string;
  buffer_count: string;
  max_fanout: string;
  transition_violations: string;
  cap_violations: string;
  core_area: string;
  cell_area: string;
  leakage_power: string;
  dynamic_power: string;
  total_power: string;
  clock_skew: string;
  clock_latency: string;
} {
  logs.push("[DEBUG] Running advanced semantic fallback parsing pipeline...");
  return {
    wns: tryExtractWithDiagnostics(content, WNS_PATTERNS, normalizeTimeToNs, "wns", logs).value,
    tns: tryExtractWithDiagnostics(content, TNS_PATTERNS, normalizeTimeToNs, "tns", logs).value,
    whs: tryExtractWithDiagnostics(content, WHS_PATTERNS, normalizeTimeToNs, "whs", logs).value,
    ths: tryExtractWithDiagnostics(content, THS_PATTERNS, normalizeTimeToNs, "ths", logs).value,
    drc_count: tryExtractWithDiagnostics(content, DRC_PATTERNS, normalizeDrcCount, "drc_count", logs).value,
    congestion: tryExtractWithDiagnostics(content, CONGESTION_PATTERNS, normalizeCongestion, "congestion", logs).value,
    ir_drop: tryExtractWithDiagnostics(content, IR_DROP_PATTERNS, normalizeVoltageToMv, "ir_drop", logs).value,
    utilization: tryExtractWithDiagnostics(content, UTILIZATION_PATTERNS, normalizeCongestion, "utilization", logs).value,
    cell_count: tryExtractWithDiagnostics(content, CELL_COUNT_PATTERNS, (v) => v, "cell_count", logs).value,
    macro_count: tryExtractWithDiagnostics(content, MACRO_COUNT_PATTERNS, (v) => v, "macro_count", logs).value,
    buffer_count: tryExtractWithDiagnostics(content, BUFFER_COUNT_PATTERNS, (v) => v, "buffer_count", logs).value,
    max_fanout: tryExtractWithDiagnostics(content, MAX_FANOUT_PATTERNS, (v) => v, "max_fanout", logs).value,
    transition_violations: tryExtractWithDiagnostics(content, TRANSITION_VIOLATION_PATTERNS, (v) => v, "transition_violations", logs).value,
    cap_violations: tryExtractWithDiagnostics(content, CAP_VIOLATION_PATTERNS, (v) => v, "cap_violations", logs).value,
    core_area: tryExtractWithDiagnostics(content, CORE_AREA_PATTERNS, (v) => v, "core_area", logs).value,
    cell_area: tryExtractWithDiagnostics(content, CELL_AREA_PATTERNS, (v) => v, "cell_area", logs).value,
    leakage_power: tryExtractWithDiagnostics(content, LEAKAGE_POWER_PATTERNS, (v) => v, "leakage_power", logs).value,
    dynamic_power: tryExtractWithDiagnostics(content, DYNAMIC_POWER_PATTERNS, (v) => v, "dynamic_power", logs).value,
    total_power: tryExtractWithDiagnostics(content, TOTAL_POWER_PATTERNS, (v) => v, "total_power", logs).value,
    clock_skew: tryExtractWithDiagnostics(content, CLOCK_SKEW_PATTERNS, normalizeTimeToNs, "clock_skew", logs).value,
    clock_latency: tryExtractWithDiagnostics(content, CLOCK_LATENCY_PATTERNS, normalizeTimeToNs, "clock_latency", logs).value,
  };
}

// ==================================================
// UNIVERSAL REPORT PARSING PIPELINE
// ==================================================

/**
 * Extracts legacy timing summary fields and source-bearing captured path rows.
 *
 * Path blocks come from observed report text. Supported time values normalize
 * to nanoseconds using an explicit unit or the declaration active at that
 * measurement; unitless values otherwise use defaultTimeUnit. Missing, invalid
 * or contradictory slack stays unavailable with UNKNOWN status, never zero.
 * Paths receive provisional IDs and are sorted by slack; their array positions
 * are not native report identities or authenticated saved-report IDs.
 *
 * Reported pin rows may include clock traversal. They do not establish active
 * cell/net delay contributions, congestion causality or design-wide WNS/TNS.
 * Caught parsing failures append diagnostics and can return partial/default
 * metrics; source authentication and authoritative summary policy live upstream.
 *
 * @param content - Report text containing supported summary/path grammars.
 * @param logs - Caller-owned diagnostic array, appended to during parsing.
 * @param fileName - Logical source label retained on each extracted path.
 * @param defaultTimeUnit - Fallback for measurements without a unit declaration.
 * @returns Timing fields, negative-slack critical paths and all parsed paths.
 */
export function parseTimingReport(content: string, logs: string[], fileName: string = "Unavailable", defaultTimeUnit: 'ps' | 'ns' | 'us' = 'ns') {
  logs.push("[DEBUG] Initiating deep timing block parsing algorithms...");

  const metrics: {
    wns: string;
    tns: string;
    violations: number;
    max_tran_violations: number;
    critical_paths: TimingPath[];
    timing_paths?: TimingPath[];
  } = {
    wns: "N/A",
    tns: "N/A",
    violations: 0,
    max_tran_violations: 0,
    critical_paths: [],
  };

  try {
    const wnsExtract = tryExtractWithDiagnostics(
      content,
      WNS_PATTERNS,
      normalizeTimeToNs,
      "wns (timing segment)",
      logs,
    );
    metrics.wns = wnsExtract.value;

    const tnsExtract = tryExtractWithDiagnostics(
      content,
      TNS_PATTERNS,
      normalizeTimeToNs,
      "tns (timing segment)",
      logs,
    );
    metrics.tns = tnsExtract.value;

    const maxTranRegexes = [
      /(?:max\s+transition\s+violations|transition\s+violations)\s*[:=]?\s*(\d+)/i,
      /(?:max\s+trans\s+violations|max\s+transition\s+violations\s+count)\s*[:=]?\s*(\d+)/i,
      /transition_violation_count\s*[:=]?\s*(\d+)/i,
    ];
    for (const rx of maxTranRegexes) {
      const match = content.match(rx);
      if (match) {
        metrics.max_tran_violations = parseInt(match[1], 10) || 0;
        logs.push(
          `[SUCCESS] Extracted max transition violations count: ${metrics.max_tran_violations}`,
        );
        break;
      }
    }

    // PATH EXTRACTION. Only observed report text can establish a timing path;
    // recommendations and post-analysis prose are never path evidence.
    const observed = observedReportContent(content);
    const pathMarkers = (pattern: RegExp) => [...observed.matchAll(pattern)].map(match => match.index || 0);
    let starts = pathMarkers(/^[ \t#;]*(?:Startpoint|Beginpoint|Source|Path\s+\d+|Timing\s+Path)\b/gim);
    if (starts.length === 0) starts = pathMarkers(/^[ \t#;]*(?:Endpoint|Destination|Pin)\s*[:=]?\s*/gim);
    const blocks = starts.map((start, index) => ({ text: observed.slice(start, starts[index + 1]), offset: start }));
    const lineAt = (offset: number) => observed.slice(0, offset).split(/\r?\n/).length;
    // Unit declarations belong to this observed report and to the source offset
    // of each measurement. Scan once, retaining the existing declaration grammar;
    // rescanning every preceding prefix made large path reports quadratic.
    const unitDeclarations = [...observed.matchAll(/^\s*(?:time unit|time units|units)\s*[:=]\s*([^\s]+)\s*$/gim)].map(declaration => {
      const candidate = declaration[1].toLowerCase();
      return {
        tokenEnd: declaration.index! + declaration[0].lastIndexOf(declaration[1]) + declaration[1].length,
        unit: /^(ps|ns|us)$/.test(candidate) ? candidate as 'ps' | 'ns' | 'us' : null,
      };
    });
    const declaredUnitAt = (offset: number): 'ps' | 'ns' | 'us' | null | undefined => {
      // Queries may move backwards within a path (slack, arrival, required),
      // so a shared advancing cursor would assign later units to earlier rows.
      let low = 0, high = unitDeclarations.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (unitDeclarations[middle].tokenEnd <= offset) low = middle + 1;
        else high = middle;
      }
      return low ? unitDeclarations[low - 1].unit : undefined;
    };

    const parsedPaths: any[] = [];
    let pathIndex = 1;

    for (const { text: block, offset: blockOffset } of blocks) {
      if (!block.trim()) continue;

      const getMatch = (str: string, pattern1: RegExp, pattern2?: RegExp) => {
        let m = str.match(pattern1);
        if (m) return m[1];
        if (pattern2) {
          m = str.match(pattern2);
          if (m && m[1] !== '-' && m[1] !== '=' && m[1] !== '+') return m[1];
        }
        return null;
      };
      const getMatchInfo = (str: string, pattern1: RegExp, pattern2?: RegExp): { value: string; offset: number } | null => {
        let m = str.match(pattern1);
        if (!m && pattern2) m = str.match(pattern2);
        if (!m || !m[1] || ['-', '=', '+'].includes(m[1])) return null;
        return { value: m[1], offset: (m.index || 0) + m[0].lastIndexOf(m[1]) };
      };

      const startMatch = getMatch(block, /(?:Startpoint|Beginpoint|Source)\s*[:=]?\s*([^\s\n\r()]+)/i);
      const endMatch = getMatch(block, /(?:Endpoint|Destination|Pin)\s*[:=]?\s*([^\s\n\r()]+)/i);
      // Consume a complete engineering token.  A permissive prefix match can
      // turn "-1e-" or "-1ms" into a plausible -1 ns measurement.
       // Path fields are line values, not prefix tokens.  A value followed by
       // another token ("-1 nsJUNK", "-1 ns 99") is rejected rather than
       // silently truncated to a plausible slack.
       const pathNumber = `(${NUMBER_TOKEN}(?:\\s*(?:ps|ns|us)(?![A-Za-z0-9_]))?)(?=\\s*(?:\\([^)]*\\))?\\s*(?:\\r?\\n|$))`;
       const primarySlack = block.match(new RegExp(`(?:^|\\n)\\s*(?:slack|slack\\s+time)\\s*(?:\\([^)]*\\))?\\s*[:=]?\\s*${pathNumber}`, 'i'));
       // OpenROAD/OpenSTA's report_checks table renders the value before the
       // label: `-1.664   slack (VIOLATED)`. Its numeric token is followed by
       // a label, not end-of-line, so it must use a distinct complete-token
       // grammar rather than the label-first pathNumber lookahead above.
       const trailingPathNumber = `(${NUMBER_TOKEN}(?:\\s*(?:ps|ns|us)(?![A-Za-z0-9_]))?)(?=\\s+slack\\s*(?:time\\s*)?(?:\\([^)]*\\))?\\s*(?:\\r?\\n|$))`;
       const trailingSlack = primarySlack ? null : block.match(new RegExp(`(?:^|\\n)\\s*${trailingPathNumber}\\s+slack\\s*(?:time\\s*)?(?:\\([^)]*\\))?\\s*(?=\\r?\\n|$)`, 'i'));
       const slackMatch = primarySlack?.[1] || trailingSlack?.[1] || null;
       const slackOffset = primarySlack ? (primarySlack.index || 0) + primarySlack[0].search(/slack/i) : trailingSlack ? (trailingSlack.index || 0) + trailingSlack[0].search(/slack/i) : undefined;
      // Path-group names are line values.  OpenSTA/ORFS commonly uses
      // multi-word groups (for example, `gated clock`), so a token-only
      // capture loses observed identity and breaks path-to-context joins.
      const groupMatch = getMatch(block, /^[ \t]*(?:Path|Clock)?[ \t]*Group[ \t]*[:=]?[ \t]*([^\r\n]*)$/im);

      const pathTypeStr = getMatch(block, /(?:Path\s+Type|Delay\s+Type)\s*[:=]?\s*(max|min|setup|hold)/i);
      let pathType: 'Setup' | 'Hold' | undefined = undefined;
      if (pathTypeStr) {
        pathType = (pathTypeStr.toLowerCase() === 'max' || pathTypeStr.toLowerCase() === 'setup') ? 'Setup' : 'Hold';
      }

      const launchClockMatch = block.match(/(?:Startpoint|Beginpoint|Source).*clocked by\s+([^\s)]+)/i);
      const captureClockMatch = block.match(/(?:Endpoint|Destination|Pin).*clocked by\s+([^\s)]+)/i);
      
      // Complete field labels only. These are evidence grammar, not substring
      // searches: estimated_arrival and predicted_delay are not measurements.
      const arrivalTimeMatch = getMatchInfo(block, new RegExp(`(?:^|\\n)\\s*(?:data\\s+)?arrival\\s+time\\s*[:=]?\\s*${pathNumber}`, 'i'), new RegExp(`(?:^|\\n)\\s*${pathNumber}\\s+(?:data\\s+)?arrival\\s+time\\s*$`, 'i'));
      const requiredTimeMatch = getMatchInfo(block, new RegExp(`(?:^|\\n)\\s*(?:data\\s+)?required\\s+time\\s*[:=]?\\s*${pathNumber}`, 'i'), new RegExp(`(?:^|\\n)\\s*${pathNumber}\\s+(?:data\\s+)?required\\s+time\\s*$`, 'i'));
      const arrivalTimeStr = arrivalTimeMatch?.value || null;
      const requiredTimeStr = requiredTimeMatch?.value || null;
      
      const clockLatencyMatch = getMatchInfo(block, new RegExp(`(?:^|\\n)\\s*clock\\s+(?:network\\s+)?delay\\s*[:=]?\\s*${pathNumber}`, 'i'));
      const clockUncertaintyMatch = getMatchInfo(block, new RegExp(`(?:^|\\n)\\s*clock\\s+uncertainty\\s*[:=]?\\s*${pathNumber}`, 'i'));
      const dataPathDelayMatch = getMatchInfo(block, new RegExp(`(?:^|\\n)\\s*data\\s+path\\s+(?:penalty|delay)\\s*[:=]?\\s*${pathNumber}`, 'i'));
      const clockSkewMatch = getMatchInfo(block, new RegExp(`(?:^|\\n)\\s*(?:clock\\s+reconvergence\\s+pessimism|clock\\s+skew)\\s*[:=]?\\s*${pathNumber}`, 'i'));
      const derateStr = getMatch(block, new RegExp(`(?:derating\\s+factor|derate).*?\\s+(${NUMBER_TOKEN})`, 'i'));
      const totalDelayMatch = getMatchInfo(block, new RegExp(`(?:^|\\n)\\s*total\\s+(?:path\\s+)?delay\\s*[:=]?\\s*${pathNumber}`, 'i'));

      if (startMatch || endMatch) {
        let endpoint = endMatch ? endMatch.split(/[()]/)[0].trim() : "";
        let startpoint = startMatch
          ? startMatch.split(/[()]/)[0].trim()
          : "";
        let group = groupMatch ? groupMatch.trim() : "";
        let launchClock = launchClockMatch ? launchClockMatch[1].trim() : "Unavailable";
        let captureClock = captureClockMatch ? captureClockMatch[1].trim() : "Unavailable";
        let arrivalTime: number | string = "Unavailable";
        let requiredTime: number | string = "Unavailable";
        let clockLatency: number | string = "Unavailable";
        let clockUncertainty: number | string = "Unavailable";
        let dataPathDelay: number | string = "Unavailable";
        let clockSkew: number | string = "Unavailable";
        let derate = derateStr ? parseFloat(derateStr) : "Unavailable";
        let totalDelay: number | string = "Unavailable";

        // Context Inference Fallbacks
        if (!endpoint || endpoint === "unknown_endpoint") {
          const nextLineMatch = block.match(
            /\b([A-Za-z0-9_]+[\\/][A-Za-z0-9_]+(?:\/D|\/A|\/B|\/IN))\b/,
          );
          if (nextLineMatch) endpoint = nextLineMatch[1];
          else endpoint = "Unavailable";
        }

        if (!startpoint || startpoint === "unknown_startpoint") {
          const firstLineMatch = block.match(
            /\b([A-Za-z0-9_]+[\\/][A-Za-z0-9_]+(?:\/CP|\/Q|\/OUT))\b/,
          );
          if (firstLineMatch) startpoint = firstLineMatch[1];
          else startpoint = "Unavailable";
        }

        if (!group) {
          group = "Unavailable";
        }

        // A path without a reported slack is still useful structural evidence,
        // but it is not a met path and must not become a fabricated zero.
        const rawSlack = slackMatch ? slackMatch : "N/A";
        const explicitTimeUnit = (raw: string) => /(?:ps|ns|us)\s*$/i.test(raw.trim());
        const normalizedAt = (raw: string | null, sourceOffset: number): ReturnType<typeof normalizeEngineeringQuantity> => {
          if (!raw) return null;
          const state = declaredUnitAt(blockOffset + sourceOffset);
          // An explicit value is authoritative even when an earlier unsupported
          // declaration exists. Unitless values after it remain unsupported.
          if (state === null && !explicitTimeUnit(raw)) return null;
          return normalizeEngineeringQuantity(raw, 'ns', state || defaultTimeUnit);
        };
        const unitState = slackOffset === undefined ? undefined : declaredUnitAt(blockOffset + slackOffset);
        const timeUnitContext = unitState || null;
        let normalizedSlack = rawSlack === 'N/A' || slackOffset === undefined ? null : normalizedAt(rawSlack, slackOffset);
        const reportedSlackStatus = (primarySlack?.[0] || trailingSlack?.[0])?.match(/\((MET|VIOLATED)\)/i)?.[1]?.toUpperCase();
        if (normalizedSlack && reportedSlackStatus && reportedSlackStatus !== (normalizedSlack.value < 0 ? 'VIOLATED' : 'MET')) {
          // A contradictory printed status cannot be replaced by a clean
          // status derived from the number. Preserve the source, not a fact.
          normalizedSlack = null;
        }
        const normalizedSlackStr = normalizedSlack ? formatCanonicalQuantity(normalizedSlack.value, normalizedSlack.unit) : 'N/A';
        const slackVal = parseFloat(normalizedSlackStr.replace("ns", ""));
        const canonicalTime = (raw: string | null, sourceOffset = -1): number | string => {
          const normalized = sourceOffset >= 0 ? normalizedAt(raw, sourceOffset) : null;
          return normalized ? normalized.value : 'Unavailable';
        };
        arrivalTime = canonicalTime(arrivalTimeStr, arrivalTimeMatch?.offset ?? -1); requiredTime = canonicalTime(requiredTimeStr, requiredTimeMatch?.offset ?? -1);
        clockLatency = canonicalTime(clockLatencyMatch?.value || null, clockLatencyMatch?.offset ?? -1); clockUncertainty = canonicalTime(clockUncertaintyMatch?.value || null, clockUncertaintyMatch?.offset ?? -1);
        dataPathDelay = canonicalTime(dataPathDelayMatch?.value || null, dataPathDelayMatch?.offset ?? -1); clockSkew = canonicalTime(clockSkewMatch?.value || null, clockSkewMatch?.offset ?? -1);
        totalDelay = canonicalTime(totalDelayMatch?.value || null, totalDelayMatch?.offset ?? -1);

        let depth: string | number = "Unavailable";
        const depthMatch =
          block.match(/(?:Logic\s+)?Depth\s*[:=]?\s*(\d+)/i) ||
          block.match(
            /(?:Levels\s+of\s+logic|logic\s+levels)\s*[:=]?\s*(\d+)/i,
          );

        const lines = block.split("\n");
        let calculatedDepth = 0;
        let inPathTable = false;
        let dataPathClosed = false;
        let numericColumns: { name: string; start: number; end: number }[] | undefined;
        const pathElements: import("../types").TimingPathElement[] = [];

        const lineOffsets: number[] = []; let cursor = 0;
        for (const line of lines) { lineOffsets.push(cursor); cursor += line.length + 1; }
        for (const [lineIndex, line] of lines.entries()) {
          const lineOffset = lineOffsets[lineIndex];
          const trimmed = line.trim();
          if (/\bDescription\s*$/.test(trimmed) && /\b(?:Delay|Time|Fanout)\b/.test(trimmed)) {
            const headings = [...line.matchAll(/\b(Fanout|Cap|Slew|Delay|Time|Description)\b/g)];
            const names = headings.map(h => h[1]);
            // Fixed-width, right-aligned OpenSTA columns; an unrecognized
            // layout must not fall through to a different row grammar.
            numericColumns = names.join(',') === 'Fanout,Cap,Slew,Delay,Time,Description'
              ? headings.slice(0, -1).map((h, i) => ({ name: h[1], start: i ? headings[i - 1].index! + headings[i - 1][1].length : 0, end: h.index! + h[1].length })) : [];
            continue;
          }
          if (trimmed.includes("-----")) {
            // A later dashed table is normally capture/required-time context.
            // Once the first observed data table closes, do not reinterpret a
            // following clock table as data-path arcs.
            if (inPathTable) { inPathTable = false; dataPathClosed = true; }
            else if (!dataPathClosed) inPathTable = true;
            continue;
          }
          const lower = trimmed.toLowerCase();
          if (lower.includes("data arrival time")) { dataPathClosed = true; continue; }
          if (
            dataPathClosed ||
            lower.includes("data required time") ||
            lower.includes("slack") ||
            /^(?:clock(?:\s|$)|launch clock\b|capture clock\b|library (?:setup|hold) time\b|clock uncertainty\b|clock reconvergence\b)/i.test(trimmed) ||
            trimmed === ""
          ) {
            continue;
          }
          if (inPathTable) {
            if (numericColumns !== undefined) {
              if (!numericColumns.length) continue;
              const description = line.slice(numericColumns[numericColumns.length - 1].end).trim().replace(/^[\^v]\s+/, '');
              const cell = description.match(/^(\S+\/\S+)\s+\(([^()\s]+)\)$/);
              if (!cell || /^(?:net|in|out)$/i.test(cell[2])) continue;
              const values = numericColumns.map(column => ({ ...column, token: line.slice(column.start, column.end).trim() }));
              if (values.some(value => value.token && !new RegExp(`^${NUMBER_TOKEN}$`).test(value.token))) continue;
              const delay = values.find(value => value.name === 'Delay')!;
              const time = values.find(value => value.name === 'Time')!;
              if (!delay.token || !time.token) continue;
              const incr = canonicalTime(delay.token, lineOffset + delay.start);
              const path = canonicalTime(time.token, lineOffset + time.start);
              if (typeof incr !== 'number' || typeof path !== 'number') continue;
              pathElements.push({ pin: cell[1], type: cell[2], incr, path });
              continue;
            }
            const toks = trimmed.split(/\s+/).filter(Boolean);
            if (toks.length >= 3 && !isNaN(parseFloat(toks[0])) && !isNaN(parseFloat(toks[1])) && isNaN(parseFloat(toks[2]))) {
               // OpenROAD style: `0.00 0.00 description`
               const incrVal = canonicalTime(toks[0], lineOffset + line.indexOf(toks[0]));
               const pathVal = canonicalTime(toks[1], lineOffset + line.indexOf(toks[1], line.indexOf(toks[0]) + toks[0].length));
               if (typeof incrVal !== 'number' || typeof pathVal !== 'number') continue;
               const cell = toks.slice(2).join(' ').replace(/^[\^v]\s+/, '').match(/^(\S+\/\S+)\s+\(([^()\s]+)\)$/);
               if (cell && !/^(?:net|in|out)$/i.test(cell[2])) pathElements.push({ pin: cell[1], type: cell[2], incr: incrVal, path: pathVal });
            } else {
               // Standard/Innovus/PrimeTime style
               let lastTok = toks[toks.length - 1];
               if (['r', 'f', 'R', 'F'].includes(lastTok)) {
                 toks.pop();
               }
               if (toks.length >= 3) {
                  const pathStr = toks[toks.length - 1];
                  const incrStr = toks[toks.length - 2];
                  if (!isNaN(parseFloat(pathStr)) && !isNaN(parseFloat(incrStr))) {
                     const pathVal = canonicalTime(pathStr, lineOffset + line.lastIndexOf(pathStr));
                     const incrVal = canonicalTime(incrStr, lineOffset + line.lastIndexOf(incrStr, line.lastIndexOf(pathStr) - 1));
                     if (typeof incrVal !== 'number' || typeof pathVal !== 'number') continue;
                     let pinAndCell = toks.slice(0, toks.length - 2).join(" ");
                     let elementMatch = pinAndCell.match(/^(\S+)\s*\(([^)]+)\)/);
                     if (elementMatch) {
                       pathElements.push({ pin: elementMatch[1], type: elementMatch[2], incr: incrVal, path: pathVal });
                     } else {
                       pathElements.push({ pin: pinAndCell, type: "", incr: incrVal, path: pathVal });
                     }
                  }
               }
            }
          }
        }

        if (depthMatch) {
          depth = parseInt(depthMatch[1], 10);
        } else if (calculatedDepth > 0) {
          depth = calculatedDepth;
        }

        let maxTrans = 0, maxCap = 0, maxFanout = 0;
        let hasTrans = false, hasCap = false, hasFanout = false;
        for (const el of pathElements) {
          if (el.transition !== undefined) { maxTrans = Math.max(maxTrans, el.transition); hasTrans = true; }
          if (el.capacitance !== undefined) { maxCap = Math.max(maxCap, el.capacitance); hasCap = true; }
          if (el.fanout !== undefined) { maxFanout = Math.max(maxFanout, el.fanout); hasFanout = true; }
        }

        const sourceEvidenceEnd = slackOffset === undefined ? block.length : (() => {
          const newline = block.indexOf('\n', slackOffset);
          return newline < 0 ? block.length : newline;
        })();
        const pathObj: TimingPath = {
          id: `Path ${pathIndex}`,
          slack: normalizedSlackStr,
          endpoint: endpoint,
          startpoint: startpoint,
          group: group,
          pathType: pathType,
          launchClock: launchClock,
          captureClock: captureClock,
          arrivalTime: arrivalTime,
          requiredTime: requiredTime,
          clockLatency: clockLatency,
          clockUncertainty: clockUncertainty,
          dataPathDelay: dataPathDelay,
          clockSkew: clockSkew,
          derate: derate,
          totalDelay: totalDelay,
          reportSource: fileName,
          depth: depth,
          status: Number.isFinite(slackVal) ? (slackVal < 0 ? "VIOLATED" : "MET") : "UNKNOWN",
          action: Number.isFinite(slackVal) && slackVal < 0 ? "FIX" : "REVIEW",
          // UNAVAILABLE: a library-cell label identifies a pin's cell type,
          // not the active timing arc. A blank type is not a net-delay proof.
          // Arrival-side rows also include launch-clock traversal; summing
          // them cannot establish a data-only cell/net denominator.
          cellDelay: undefined,
          netDelay: undefined,
          transition: hasTrans ? maxTrans : undefined,
          capacitance: hasCap ? maxCap : undefined,
          fanout: hasFanout ? maxFanout : undefined,
          criticality: !Number.isFinite(slackVal) ? undefined : slackVal < -0.1 ? "CRITICAL" : slackVal < 0 ? "HIGH" : slackVal < 0.05 ? "MEDIUM" : "LOW",
          pathElements: pathElements,
          provenance: {
            parserVersion: PARSER_VERSION,
            sourceLineStart: lineAt(blockOffset),
            sourceLineEnd: lineAt(blockOffset + sourceEvidenceEnd),
            slackSourceLine: slackOffset === undefined ? null : lineAt(blockOffset + slackOffset),
            excerpt: block.slice(0, sourceEvidenceEnd).trim().slice(0, 1000),
            timingScope: pathType === 'Setup' ? 'setup' : pathType === 'Hold' ? 'hold' : 'unknown',
            timeUnitContext,
            ...(normalizedSlack ? { originalSlack: { value: normalizedSlack.originalValue, unit: normalizedSlack.originalUnit }, canonicalSlack: { value: normalizedSlack.value, unit: 'ns' as const } } : {}),
          },
        };

        parsedPaths.push(pathObj);
        pathIndex++;
      }
    }

    if (parsedPaths.length === 0) {
      logs.push(
        "[INFO] No multi-level timing path blocks defined. Proceeding without paths.",
      );
    }

    parsedPaths.sort(
      (a, b) =>
        parseFloat(a.slack.replace("ns", "")) -
        parseFloat(b.slack.replace("ns", "")),
    );

    metrics.critical_paths = parsedPaths.filter(
      (p) => parseFloat(String(p.slack).replace("ns", "")) < 0,
    );
    metrics.violations = metrics.critical_paths.length;
    logs.push(
      `[SUCCESS] Timing block structures processed successfully. Identified ${metrics.violations} setup slack violations.`,
    );

    metrics.timing_paths = parsedPaths;

    // Path rows are structural evidence. They never fabricate global WNS/TNS;
    // only the summary adapter may publish those report-level metrics.

    // Extract violating paths using VIOLATION_PATTERNS if count differs
    const directViolExtract = tryExtractWithDiagnostics(
      content,
      VIOLATION_PATTERNS,
      (v) => v,
      "violations count target",
      logs,
    );
    if (directViolExtract.tier !== "none") {
      const parsedVal = parseInt(directViolExtract.value, 10);
      if (!isNaN(parsedVal) && parsedVal > metrics.violations) {
        metrics.violations = parsedVal;
        logs.push(
          `[SUCCESS] Overwrote violations count using high priority reports count: ${metrics.violations}`,
        );
      }
    }
  } catch (err: any) {
    logs.push(
      `[CRITICAL_FAIL] Error while compiling timing reports: ${err.message || err}`,
    );
    console.warn("[PARSER_CRASH_PREVENTED]:", err);
  }

  if (
    metrics.wns === undefined ||
    metrics.wns === "NaNns" ||
    metrics.wns === "---"
  ) {
    metrics.wns = "N/A";
  }
  if (
    metrics.tns === undefined ||
    metrics.tns === "NaNns" ||
    metrics.tns === "---"
  ) {
    metrics.tns = "N/A";
  }

  return metrics;
}

export function parseCongestionReport(content: string, logs: string[]) {
  logs.push("[DEBUG] Analyzing Routing Congestion Report data...");
  const metrics = {
    congestion: "N/A",
    routing_overflow: "N/A",
    hotspots: 0,
  };

  try {
    const congExtract = tryExtractWithDiagnostics(
      content,
      CONGESTION_PATTERNS,
      normalizeCongestion,
      "congestion margin",
      logs,
    );
    metrics.congestion = congExtract.value;

    const routingOverflowMatch = content.match(/(?:routing\s+overflow|overflow)\s*[:=]?\s*(\d+(?:\.\d+)?%?)/i);
    if (routingOverflowMatch) {
      metrics.routing_overflow = normalizeCongestion(routingOverflowMatch[1]);
    } else {
      metrics.routing_overflow = metrics.congestion; // Fallback
    }

    const hotspotsMatch =
      content.match(
        /(?:hotspots?|hot\s+spots?|congested\s+areas?)\s*[:=]?\s*(\d+)/i,
      ) || content.match(/(?:total_hotspots|num_hotspots)\s*[:=]?\s*(\d+)/i);

    if (hotspotsMatch) {
      metrics.hotspots = parseInt(hotspotsMatch[1], 10) || 0;
      logs.push(
        `[SUCCESS] Found explicit hotspot elements count: ${metrics.hotspots}`,
      );
    } else {
      const hotspots = (content.match(/hotspot/gi) || []).length;
      metrics.hotspots = hotspots;
      logs.push(
        `[INFO] Counted hotspots by word alignment: ${metrics.hotspots}`,
      );
    }

    if (metrics.congestion === "N/A") {
      logs.push("[INFO] Congestion layout is empty, checking matrix lists...");
      const lines = content.split(/\r?\n/);
      let maxCongVal = 0;
      for (const line of lines) {
        const numbers = line.match(/\b\d+(?:\.\d+)?%/g);
        if (numbers) {
          for (const num of numbers) {
            const val = parseFloat(num);
            if (val > maxCongVal) maxCongVal = val;
          }
        }
      }
      if (maxCongVal > 0) {
        metrics.congestion = `${maxCongVal.toFixed(2)}%`;
        if (metrics.routing_overflow === "N/A") metrics.routing_overflow = metrics.congestion;
        logs.push(
          `[RECOVERY] Rescued maximum congestion value from data array: ${metrics.congestion}`,
        );
      }
    }
  } catch (err: any) {
    logs.push(`[ERROR] Congestion parser fail: ${err.message || err}`);
    console.warn("[CONGESTION_PARSER_CRASH_PREVENTED]", err);
  }

  return metrics;
}

export function parseIRDropReport(content: string, logs: string[]) {
  logs.push("[DEBUG] Analyzing Supply Rail IR Drop Report details...");
  const metrics = {
    ir_drop: "N/A",
    worst_node: "N/A",
  };

  try {
    const irExtract = tryExtractWithDiagnostics(
      content,
      IR_DROP_PATTERNS,
      normalizeVoltageToMv,
      "ir_drop rating",
      logs,
    );
    metrics.ir_drop = irExtract.value;

    const nodePatterns = [
      /(?:worst\s+node|critical\s+node|hotspot\s+node|node\s+name|ir\s+drop\s+node|location)\s*[:=]\s*([^\s;,\n\r|(|)]+)/i,
      /(?:worst\s+node\s+name|hotspot_region|location)\s+([^\s;,\n\r|(|)]+)/i,
    ];

    for (const rx of nodePatterns) {
      const match = content.match(rx);
      if (match) {
        metrics.worst_node = match[1].trim();
        logs.push(`[SUCCESS] Located worst node name: "${metrics.worst_node}"`);
        break;
      }
    }

    if (metrics.worst_node === "N/A" || metrics.worst_node === "") {
      const lineMatch = content.match(
        /\n\s*([a-zA-Z0-9_/]+(?:_pin|_vdd|_net|VDD|VSS)?)\s*\|\s*\d+(?:\.\d+)?/i,
      );
      if (lineMatch) {
        metrics.worst_node = lineMatch[1].trim();
        logs.push(
          `[SUCCESS] Extracted critical node from table row: "${metrics.worst_node}"`,
        );
      }
    }
  } catch (err: any) {
    logs.push(`[ERROR] IR Drop parser breakdown: ${err.message || err}`);
    console.warn("[IR_DROP_PARSER_CRASH_PREVENTED]", err);
  }

  return metrics;
}

export function parseDRCReport(content: string, logs: string[]) {
  logs.push("[DEBUG] Analyzing Physical Design Signoff DRC Report...");
  const metrics = {
    drc_count: "N/A",
    drc_categories: {} as Record<string, number>,
  };

  try {
    const drcExtract = tryExtractWithDiagnostics(
      content,
      DRC_PATTERNS,
      normalizeDrcCount,
      "drc_count limit",
      logs,
    );
    metrics.drc_count = drcExtract.value;

    let accumulatedIndividualCount = 0;
    let foundIndividualCategory = false;
    const lines = content.split(/\r?\n/);

    const categoryPatterns = [
      /((?:metal\s+short|min\s+spacing|layer\s+\w+|location\s+\w+|\blayer\b|\blocation\b))\s*(?:violations|errors|count)?\s*[:=]\s*(\d+)/i,
      /((?:metal\s+short|min\s+spacing|layer\s+\w+|location\s+\w+|\blayer\b|\blocation\b))\s+(?:violations|errors|count)\s*[:=]?\s*(\d+)/i,
      /^([A-Za-z0-9_]+)\s+violations\s*[:=]\s*(\d+)/i,
      /^([A-Za-z0-9_]+)\s+errors\s*[:=]\s*(\d+)/i,
    ];

    for (const line of lines) {
      for (const rx of categoryPatterns) {
        const match = line.match(rx);
        if (match) {
          const catName = match[1].trim().toUpperCase();
          const rawVal = match[2];
          const parsed = parseInt(rawVal, 10);
          if (!isNaN(parsed)) {
            accumulatedIndividualCount += parsed;
            foundIndividualCategory = true;
            metrics.drc_categories[catName] = (metrics.drc_categories[catName] || 0) + parsed;
          }
        }
      }
    }

    if (
      (metrics.drc_count === "N/A" || metrics.drc_count === "0") &&
      foundIndividualCategory &&
      accumulatedIndividualCount > 0
    ) {
      metrics.drc_count = String(accumulatedIndividualCount);
      logs.push(
        `[RECOVERY] Compiled DRC counts from categories list: ${metrics.drc_count}`,
      );
    }
  } catch (err: any) {
    logs.push(`[ERROR] DRC parser fail: ${err.message || err}`);
    console.warn("[DRC_PARSER_CRASH_PREVENTED]", err);
  }

  return metrics;
}

// Upgraded Confidence Engine supporting VERIFIED level
export function calculateConfidence(
  content: string,
  metrics: ParsedMetrics,
  logs: string[] = [],
): {
  confidence: "COMPLETE" | "VERIFIED" | "HIGH" | "MEDIUM" | "LOW" | "MINIMAL";
  score: number;
  explanations: string[];
} {
  let score = 0;
  const explanations: string[] = [];

  if (!metrics) {
    return {
      confidence: "LOW",
      score: 0,
      explanations: ["Missing metrics execution context."],
    };
  }

  // 1. Completeness and Pattern Tier bonus computation
  let filledCount = 0;
  const listToCheck = ["wns", "tns", "drc_count", "congestion", "ir_drop"];
  const newFieldsToCheck = ["utilization", "cell_count", "macro_count", "buffer_count", "max_fanout", "transition_violations", "cap_violations"];
  
  listToCheck.forEach((m) => {
    const val = metrics[m as keyof ParsedMetrics];
    if (val && val !== "N/A" && val !== "---") {
      filledCount++;
    } else {
      explanations.push(`${m.toUpperCase()}: Missing because report omitted ${m} values or columns.`);
    }
  });

  newFieldsToCheck.forEach((m) => {
    const val = metrics[m as keyof ParsedMetrics];
    if (val && val !== "N/A" && val !== "---") {
      // Bonus logic for new fields could go here
    } else {
      explanations.push(`${m.toUpperCase()}: Missing because report omitted ${m} values or columns.`);
    }
  });

  const completenessScore = (filledCount / listToCheck.length) * 50; // Increased to 50 weight to prioritize final domain completion
  score += completenessScore;
  explanations.push(
    `Core parameters extracted: ${filledCount} of ${listToCheck.length} (+${completenessScore.toFixed(0)} pts).`,
  );

  // Detect corrupted sections
  const corruptedCount = logs.filter(
    (l) =>
      l.includes("[CORRUPTED]") ||
      l.includes("[ERROR]") ||
      l.includes("corrupt"),
  ).length;
  if (corruptedCount > 0) {
    score -= corruptedCount * 10;
    explanations.push(
      `Detected ${corruptedCount} corrupted or unparseable sections. Confidence downgraded (-${corruptedCount * 10} pts).`,
    );
  }

  // 2. Structural path extraction quality
  if (metrics.critical_paths && metrics.critical_paths.length > 0) {
    score += 25;
    explanations.push(
      `Structural setup pathways resolved: ${metrics.critical_paths.length} high-fidelity layouts (+25 pts).`,
    );
    const sample = metrics.critical_paths[0];
    if (
      sample &&
      sample.startpoint &&
      !sample.startpoint.includes("unknown") &&
      !sample.endpoint.includes("unknown")
    ) {
      score += 10;
      explanations.push("High-fidelity node mappings recognized (+10 pts).");
    } else {
      score += 5; // Patial recovery
      explanations.push("Partial timing node context mapped (+5 pts).");
    }
  } else {
    explanations.push(
      "Timing sub-paths extracted via fallback flat heuristics.",
    );
  }

  // Parser recovery heuristics (Check if we successfully used fallbacks)
  const recoveryLogCount = logs.filter(
    (l) =>
      l.includes("[RECOVERY]") ||
      l.includes("[FALLBACK_MERGE]") ||
      l.includes("[FALLBACK]"),
  ).length;
  let usedFallback = false;
  if (recoveryLogCount > 0) {
    usedFallback = true;
    const recScore = Math.min(10, recoveryLogCount * 2);
    score += recScore; // Positive credit for self-healing
    explanations.push(
      `Parser auto-recovered missing domains via heuristic fallback scan (+${recScore} pts).`,
    );
  }

  // 3. Layout structure matching & EDA tool recognition
  const lowContent = content.toLowerCase();
  let recognized = false;
  const tools = {
    "Synopsys PrimeTime": /primetime|synopsys\s+pt/i,
    "Synopsys IC Compiler 2": /ic\s*compiler|icc2/i,
    "Cadence Innovus": /innovus|cadence\s+innovus/i,
    "OpenROAD toolchain": /openroad|open_road/i,
    "Cadence Tempus": /tempus/i,
    "Cadence Voltus": /voltus/i,
  };

  for (const [name, rx] of Object.entries(tools)) {
    if (rx.test(lowContent)) {
      score += 15; // Boosted EDA presence score
      recognized = true;
      explanations.push(
        `Detected official EDA signature pattern for: ${name} (+15 pts).`,
      );
      break;
    }
  }

  if (!recognized) {
    explanations.push(
      "Report structured as customized tabular format; no standard EDA signature matched.",
    );
  }

  // Sections found matching
  const sectionsMatched: string[] = [];
  if (content.match(/Startpoint|slack/i)) sectionsMatched.push("TIMING");
  if (content.match(/drc|violations|rulecheck/i)) sectionsMatched.push("DRC");
  if (content.match(/voltus|voltage|ir\s*drop/i)) sectionsMatched.push("POWER");
  if (content.match(/overflow|congestion/i)) sectionsMatched.push("ROUTING");

  const sectionsScore = sectionsMatched.length * 5; // max 20
  score += sectionsScore;
  if (sectionsMatched.length > 0) {
    explanations.push(
      `Matched sections: ${sectionsMatched.join(", ")} (+${sectionsScore.toFixed(1)} pts).`,
    );
  }

  if (filledCount < listToCheck.length) {
    explanations.push(
      `Missing critical domains: ${listToCheck.length - filledCount}.`,
    );
  }

  let finalScore = Math.max(0, Math.min(100, Math.round(score)));
  let confidence: "COMPLETE" | "VERIFIED" | "HIGH" | "MEDIUM" | "LOW" | "MINIMAL" = "LOW";

  if (finalScore === 100) {
    if (
      filledCount >= listToCheck.length &&
      !usedFallback &&
      corruptedCount === 0
    ) {
      confidence = "COMPLETE";
      explanations.push(
        "Verified status active: All domains parsed natively without fallback tools or corruption.",
      );
    } else {
      confidence = "HIGH";
      finalScore = 99; // Sync rule: HIGH cannot display with 100%
      if (corruptedCount > 0)
        explanations.push(
          "Confidence downgraded from COMPLETE to HIGH due to corrupted sections.",
        );
      else if (usedFallback)
        explanations.push(
          "Confidence downgraded from COMPLETE to HIGH due to fallback parser usage.",
        );
      else
        explanations.push(
          "Confidence downgraded from COMPLETE to HIGH due to missing domains.",
        );
    }
  } else if (finalScore >= 70) {
    confidence = "HIGH";
    if (usedFallback) {
      explanations.push(
        "Confidence HIGH confirmed, accounting for transparent parser recovery.",
      );
    }
  } else if (finalScore >= 40) {
    confidence = "MEDIUM";
  } else if (finalScore >= 20) {
    confidence = "LOW";
  } else {
    confidence = "MINIMAL";
  }

  if (usedFallback && confidence === "COMPLETE") {
    confidence = "HIGH"; // Extra guard
    finalScore = 99;
  }

  return { confidence, score: finalScore, explanations };
}

const simpleHash = (str: string) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
};

export function extractCoordinates(
  content: string,
  type: string,
  typeHint: string,
  logs: string[],
): HotspotCoordinate[] {
  logs.push(
    `[DEBUG] Extracting coordinates for type ${type} with hint ${typeHint}...`,
  );
  const coords: HotspotCoordinate[] = [];
  const lines = content.split(/\r?\n/);

  let defaultSource: "REAL_COORDINATE" | "PARSED_COORDINATE" | "CORRELATED" =
    "PARSED_COORDINATE";
  if (
    typeHint.toLowerCase().includes(".def") ||
    content.includes("VERSION 5.8") ||
    content.includes("COMPONENTS") ||
    content.includes("PINS")
  ) {
    defaultSource = "REAL_COORDINATE";
    logs.push("[DEBUG] Detected REAL_COORDINATE source context.");
  } else if (
    typeHint.toLowerCase().includes(".gds") ||
    typeHint.toLowerCase().includes(".oas") ||
    content.includes("BGNLIB") ||
    content.includes("BOUNDARY")
  ) {
    defaultSource = "REAL_COORDINATE";
    logs.push("[DEBUG] Detected REAL_COORDINATE source context.");
  }

  // Regex patterns
  const bboxRegex =
    /\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)\s*-\s*\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/i;
  const pointRegex =
    /(?:at|at\s+location|location|point)\s*(?:\:\s*)?\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/i;
  const nakedPointRegex = /\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/i;

  let index = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let matched = false;

    // Try bbox first
    const bboxMatch = line.match(bboxRegex);
    if (bboxMatch) {
      let specificType = (type || "UNKNOWN").toUpperCase();
      const lowerLine = line.toLowerCase();
      if (lowerLine.includes("routing") || lowerLine.includes("metal")) specificType = "ROUTING";
      else if (lowerLine.includes("placement") && !lowerLine.includes("blockage")) specificType = "PLACEMENT";
      else if (lowerLine.includes("drc")) specificType = "DRC";
      else if (lowerLine.includes("congestion")) specificType = "CONGESTION";
      else if (lowerLine.includes("ir drop") || lowerLine.includes("voltage")) specificType = "IR_DROP";
      else if (lowerLine.includes("power")) specificType = "POWER";
      else if (lowerLine.includes("macro")) specificType = "MACRO";
      else if (lowerLine.includes("blockage")) specificType = "BLOCKAGE";
      else if (lowerLine.includes("keepout")) specificType = "KEEPOUT";
      else if (lowerLine.includes("clock region")) specificType = "CLOCK_REGION";

      const confScore = defaultSource === "REAL_COORDINATE" ? 99 : 92;
      let confState: "VERIFIED" | "HIGH" | "MEDIUM" | "LOW" = "VERIFIED";
      if (confScore >= 90) confState = "VERIFIED";
      else if (confScore >= 70) confState = "HIGH";
      else if (confScore >= 40) confState = "MEDIUM";
      else confState = "LOW";

      coords.push({
        id: `${specificType}_coord_${index++}`,
        type: specificType,
        bbox: [
          parseFloat(bboxMatch[1]),
          parseFloat(bboxMatch[2]),
          parseFloat(bboxMatch[3]),
          parseFloat(bboxMatch[4]),
        ],
        description: line.trim(),
        severity: "HIGH",
        source: defaultSource,
        stability: "LOCKED",
        confidence: confState,
        confidenceScore: confScore,
        violationCategory: `${specificType} Region Violation`,
        rootCause: `Extracted from analytical boundaries.`,
        recommendedEco:
          "Apply localized spacing or sizing to this specific bounding box region.",
        correlatedMetrics: [],
      });
      matched = true;
    }

    if (!matched) {
      const pointMatch = line.match(pointRegex) || line.match(nakedPointRegex);
      if (pointMatch) {
        let specificType = (type || "UNKNOWN").toUpperCase();
        const lowerLine = line.toLowerCase();
        if (lowerLine.includes("routing") || lowerLine.includes("metal") || lowerLine.includes("track")) specificType = "ROUTING";
        else if (lowerLine.includes("placement")) specificType = "PLACEMENT";
        else if (lowerLine.includes("drc")) specificType = "DRC";
        else if (lowerLine.includes("ir drop") || lowerLine.includes("voltage")) specificType = "IR_DROP";

        const confScore = defaultSource === "REAL_COORDINATE" ? 95 : 85;
        let confState: "VERIFIED" | "HIGH" | "MEDIUM" | "LOW" = "HIGH";
        if (confScore >= 90) confState = "VERIFIED";
        else if (confScore >= 70) confState = "HIGH";
        else if (confScore >= 40) confState = "MEDIUM";
        else confState = "LOW";

        coords.push({
          id: `${specificType}_coord_${index++}`,
          type: specificType,
          point: [parseFloat(pointMatch[1]), parseFloat(pointMatch[2])],
          description: line.trim(),
          severity: "MEDIUM",
          source: defaultSource,
          stability: "LOCKED",
          confidence: confState,
          confidenceScore: confScore,
          violationCategory: `${specificType} Point Violation`,
          rootCause: "Extracted coordinate point from report stream.",
          recommendedEco:
            "Inspect proximate standard cells near this location.",
          correlatedMetrics: [],
        });
      }
    }
  }

  logs.push(`[SUCCESS] Extracted ${coords.length} coordinate instances.`);
  return coords;
}

export function buildTimingGraph(metrics: ParsedMetrics, logs: string[]) {
  if (!metrics.critical_paths || metrics.critical_paths.length === 0) return;

  logs.push("[DEBUG] Initializing Timing Graph Relationship Engine...");

  const endpointMap = new Map<string, string[]>();
  const startpointMap = new Map<string, string[]>();

  metrics.critical_paths.forEach((p, idx) => {
    if (!p.id)
      p.id = `path_${idx}_${simpleHash(p.startpoint + p.endpoint + idx).toString(36)}`;

    // Assign criticality based on slack
    const slackVal = parseFloat(p.slack.toString().replace("ns", ""));
    if (slackVal <= -0.1) p.criticality = "CRITICAL";
    else if (slackVal <= -0.05) p.criticality = "HIGH";
    else if (slackVal < 0) p.criticality = "MEDIUM";
    else p.criticality = "LOW";

    if (!p.clockDomain) p.clockDomain = p.group;
    

    if (p.endpoint && p.endpoint !== "[inferred_end_reg]") {
      if (!endpointMap.has(p.endpoint)) endpointMap.set(p.endpoint, []);
      endpointMap.get(p.endpoint)!.push(p.id);
    }

    if (p.startpoint) {
      if (!startpointMap.has(p.startpoint)) startpointMap.set(p.startpoint, []);
      startpointMap.get(p.startpoint)!.push(p.id);
    }
  });

  const clusters: TimingCluster[] = [];
  let clusterIndex = 1;

  endpointMap.forEach((pathIds, endpoint) => {
    if (pathIds.length > 1) {
      // Multiple converging paths means cluster
      const clusterPaths = metrics.critical_paths.filter(
        (p) => p.id && pathIds.includes(p.id),
      );
      const slacks = clusterPaths.map((p) =>
        parseFloat(p.slack.toString().replace("ns", "")),
      );
      const worstSlack = Math.min(...slacks);

      let severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" = "LOW";
      if (worstSlack <= -0.1 || pathIds.length > 5) severity = "CRITICAL";
      else if (worstSlack <= -0.05 || pathIds.length > 3) severity = "HIGH";
      else if (worstSlack < 0) severity = "MEDIUM";

      const dominantViolation =
        worstSlack < 0 ? "Setup Violation" : "Hold Violation";
      const clusterId = `cluster_${Math.random().toString(36).substring(2, 9)}`;

      clusterPaths.forEach((p) => (p.clusterId = clusterId));

      clusters.push({
        id: clusterId,
        name: `clk_${clusterPaths[0].group}_cluster_${clusterIndex.toString().padStart(2, "0")}`,
        severity,
        pathCount: pathIds.length,
        worstSlack: `${worstSlack.toFixed(3)}ns`,
        dominantViolation,
        affectedRegion: endpoint,
        paths: pathIds,
      });
      clusterIndex++;
    }
  });

  // FALLBACK mechanism
  if (clusters.length === 0 && metrics.critical_paths.length > 0) {
    logs.push(
      "[INFO] No converged endpoints detected natively. Grouping by clock domain.",
    );

    const pathsByGroup = new Map<string, typeof metrics.critical_paths>();
    metrics.critical_paths.forEach((p) => {
      if (!pathsByGroup.has(p.group)) pathsByGroup.set(p.group, []);
      pathsByGroup.get(p.group)!.push(p);
    });

    pathsByGroup.forEach((fallbackPaths, groupName) => {
      const fallbackIds = fallbackPaths.map((p) => p.id!);
      const clusterId = `clk_domain_cluster_${groupName.replace(/[^a-zA-Z0-9]/g, "_")}`;
      fallbackPaths.forEach((p) => (p.clusterId = clusterId));

      clusters.push({
        id: clusterId,
        name: `${groupName} Domain Path Group`,
        severity: "MEDIUM",
        pathCount: fallbackIds.length,
        worstSlack: metrics.wns,
        dominantViolation: "Correlated Delay Estimation",
        affectedRegion: `Global Domain ${groupName}`,
        paths: fallbackIds,
      });
    });
  }

  metrics.critical_paths.forEach((p) => {
    const related = new Set<string>();
    if (p.endpoint && endpointMap.has(p.endpoint)) {
      endpointMap.get(p.endpoint)!.forEach((id) => {
        if (id !== p.id) related.add(id);
      });
    }
    if (p.startpoint && startpointMap.has(p.startpoint)) {
      startpointMap.get(p.startpoint)!.forEach((id) => {
        if (id !== p.id) related.add(id);
      });
    }
    p.relatedPaths = Array.from(related);
  });

  // Generic coordinates and aggregate metrics cannot establish a physical
  // path-to-hotspot relationship.  The former modulo-based association has
  // been removed; trusted spatial correlation is performed only by
  // correlateTimingPlacementCongestion with explicit DEF units, path cells,
  // hotspot bboxes, and matching complete context.

  // TIMING CONFIDENCE ENGINE UPDATE
  if (
    metrics.confidence_score !== undefined &&
    metrics.confidence_explanations
  ) {
    let graphConfidenceBonus = 0;

    if (clusters.length > 0 && !clusters[0].id.includes("clk_domain_cluster")) {
      const maxPathCount = Math.max(...clusters.map((c) => c.pathCount));
      if (maxPathCount >= 5) {
        graphConfidenceBonus += 15;
        metrics.confidence_explanations.push(
          `High timing graph convergence detected: ${maxPathCount} paths share endpoint (+15 pts).`,
        );
      } else if (maxPathCount > 1) {
        graphConfidenceBonus += 10;
        metrics.confidence_explanations.push(
          `Correlated path clusters confirmed endpoint agreement (+10 pts).`,
        );
      }
    } else if (metrics.critical_paths.length === 1) {
      graphConfidenceBonus -= 15;
      metrics.confidence_explanations.push(
        `Single isolated path detected without convergence. Low inference confidence (-15 pts).`,
      );
      metrics.confidence = "LOW";
    }

    metrics.confidence_score = Math.min(
      100,
      Math.max(0, metrics.confidence_score + graphConfidenceBonus),
    );
    if (metrics.confidence !== "VERIFIED" && metrics.confidence !== "COMPLETE") {
      if (metrics.confidence_score >= 70) metrics.confidence = "HIGH";
      else if (metrics.confidence_score >= 40) metrics.confidence = "MEDIUM";
      else if (metrics.confidence_score >= 20) metrics.confidence = "LOW";
      else metrics.confidence = "MINIMAL";
    }
  }

  metrics.timing_clusters = clusters;
  logs.push(`[SUCCESS] Generated ${clusters.length} timing clusters.`);
}

export function parseReportLocally(content: string, typeHint = ""): ParsedReport {
 return parseEvidenceReport(content, typeHint, parseTimingReport);
}

export async function parseMultipleReports(files: { name: string; content: string }[]): Promise<ParsedReport[]> {
 if (files.length > 20 || files.reduce((n, f) => n + new TextEncoder().encode(f.content).length, 0) > 20 * 1024 * 1024) throw new Error("Upload limit: 20 files and 20 MiB per batch.");
 const reports: ParsedReport[] = [];
 const seen = new Set<string>();
 for (const file of files) {
   const key = file.name + "\n" + file.content;
   if (seen.has(key)) continue;
   seen.add(key);
   await new Promise(resolve => setTimeout(resolve, 0));
   reports.push(parseReportLocally(file.content, file.name));
 }
 return reports.sort((a, b) => a.id.localeCompare(b.id));
}
