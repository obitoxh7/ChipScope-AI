import { EngineeringMemoryEntry, MetricTrend, DesignMetrics, DesignSession } from "../types";

const STORAGE_KEY = "chipscope_engineering_memory";

export const getEngineeringMemory = (): EngineeringMemoryEntry[] => {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    return data ? JSON.parse(data) : [];
  } catch (error) {
    console.error("Failed to load engineering memory:", error);
    return [];
  }
};

export const saveEngineeringMemory = (entry: EngineeringMemoryEntry) => {
  const memory = getEngineeringMemory();
  const exists = memory.findIndex((m) => m.id === entry.id);
  if (exists >= 0) {
    memory[exists] = entry;
  } else {
    memory.unshift(entry);
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
    if (typeof window !== "undefined") window.dispatchEvent(new Event("engineeringMemoryUpdated"));
  } catch (error) {
    console.error("Failed to save engineering memory:", error);
  }
};

export const deleteEngineeringMemory = (id: string) => {
  const memory = getEngineeringMemory();
  const updated = memory.filter(m => m.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    if (typeof window !== "undefined") window.dispatchEvent(new Event("engineeringMemoryUpdated"));
  } catch (error) {
    console.error("Failed to delete engineering memory:", error);
  }
};

export const clearEngineeringMemory = () => {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.error("Failed to clear engineering memory:", error);
  }
};

const parseMetricValue = (val: string): number => {
  if (!val || val === "N/A" || val === "-") return 0;
  // Extract number including negatives and decimals
  const match = val.match(/-?\d+(\.\d+)?/);
  return match ? parseFloat(match[0]) : 0;
};

export const calculateTrend = (
  currentMetric: string,
  previousMetric: string,
  isLowerBetter: boolean = true
): MetricTrend => {
  const current = parseMetricValue(currentMetric);
  const previous = parseMetricValue(previousMetric);

  const diff = current - previous;
  let trend: '↑ Improved' | '↓ Worse' | '→ No Change' = '→ No Change';
  let percentage = 0;

  if (Math.abs(diff) > 0.0001) {
    if (isLowerBetter) {
      trend = diff < 0 ? '↑ Improved' : '↓ Worse';
    } else {
      trend = diff > 0 ? '↑ Improved' : '↓ Worse';
    }
    if (previous !== 0) {
      percentage = Math.abs((diff / previous) * 100);
    } else {
      percentage = 100; // if previous was 0 and now it's not, we just say 100% change
    }
  }

  return {
    metric: '',
    current: currentMetric,
    previous: previousMetric,
    trend,
    percentage: parseFloat(percentage.toFixed(2))
  };
};

export const generateTrendAnalysis = (
  current: EngineeringMemoryEntry,
  previous: EngineeringMemoryEntry
): Record<string, MetricTrend> => {
  return {
    WNS: { ...calculateTrend(current.metrics.wns, previous.metrics.wns, false), metric: 'WNS' }, // Assuming higher WNS (less negative) is better
    TNS: { ...calculateTrend(current.metrics.tns, previous.metrics.tns, false), metric: 'TNS' },
    "IR Drop": { ...calculateTrend(current.metrics.irDrop, previous.metrics.irDrop, true), metric: 'IR Drop' },
    Congestion: { ...calculateTrend(current.metrics.congestion, previous.metrics.congestion, true), metric: 'Congestion' },
    "DRC Count": { ...calculateTrend(current.metrics.drcCount, previous.metrics.drcCount, true), metric: 'DRC Count' },
    "Violating Paths": { ...calculateTrend(current.metrics.violatingPaths, previous.metrics.violatingPaths, true), metric: 'Violating Paths' },
  };
};

export const extractMemoryMetrics = (metrics: DesignMetrics): EngineeringMemoryEntry["metrics"] => {
  return {
    wns: metrics.wns || "0",
    tns: metrics.tns || "0",
    violatingPaths: metrics.violating_paths || "0",
    irDrop: metrics.ir_drop || "0",
    congestion: metrics.congestion || "0",
    drcCount: metrics.drc_count || "0",
  };
};
