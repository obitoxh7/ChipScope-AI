import React, { useState, useEffect } from "react";
import { apiFetch } from "../lib/apiClient";
import { EngineeringMemoryEntry, MetricTrend } from "../types";
import { getEngineeringMemory, deleteEngineeringMemory, generateTrendAnalysis } from "../lib/memoryStore";
import { History, Search, Trash2, ArrowRight, Activity, Cpu, AlertTriangle, CheckCircle } from "lucide-react";
import { motion } from "motion/react";

interface EngineeringMemoryProps {
  onLoadSession?: (session: EngineeringMemoryEntry) => void;
}

export const EngineeringMemory: React.FC<EngineeringMemoryProps> = ({ onLoadSession }) => {
  const [memory, setMemory] = useState<EngineeringMemoryEntry[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedEntry, setSelectedEntry] = useState<EngineeringMemoryEntry | null>(null);
  const [compareEntry, setCompareEntry] = useState<EngineeringMemoryEntry | null>(null);
  const [comparisonAnalysis, setComparisonAnalysis] = useState<any>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [comparisonError, setComparisonError] = useState<string | null>(null);

  useEffect(() => {
    const loadMemory = () => setMemory(getEngineeringMemory());
    loadMemory();
    window.addEventListener("engineeringMemoryUpdated", loadMemory);
    return () => window.removeEventListener("engineeringMemoryUpdated", loadMemory);
  }, []);

  useEffect(() => {
    if (selectedEntry && compareEntry) {
      setIsComparing(true);
      setComparisonAnalysis(null);
      setComparisonError(null);
      apiFetch("/api/copilot/compare-sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ currentSession: selectedEntry, compareSession: compareEntry }),
      })
        .then(async (res) => { const data = await res.json(); if (!res.ok || data.providerUnavailable) throw new Error(data.error || "Comparison unavailable"); return data; })
        .then((data) => {
          setComparisonAnalysis(data);
          setIsComparing(false);
        })
        .catch((err) => {
          console.error("Comparison failed:", err);
          setComparisonError(err.message || "Comparison failed");
          setIsComparing(false);
        });
    } else {
      setComparisonAnalysis(null);
    }
  }, [selectedEntry, compareEntry]);

  const handleDelete = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    deleteEngineeringMemory(id);
    setMemory(getEngineeringMemory());
    if (selectedEntry?.id === id) setSelectedEntry(null);
    if (compareEntry?.id === id) setCompareEntry(null);
  };

  const filteredMemory = memory.filter(
    (m) =>
      m.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      m.uploadedReports.some((r) => r.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const getSignoffIcon = (status: string) => {
    switch (status) {
      case "PASSED":
        return <CheckCircle className="w-4 h-4 text-emerald-500" />;
      case "WARNING":
        return <AlertTriangle className="w-4 h-4 text-amber-500" />;
      case "FAILED":
        return <AlertTriangle className="w-4 h-4 text-red-500" />;
      default:
        return <Activity className="w-4 h-4 text-gray-500" />;
    }
  };

  const renderTrend = (trend: MetricTrend) => {
    const isImproved = trend.trend === "↑ Improved";
    const isWorse = trend.trend === "↓ Worse";
    const colorClass = isImproved ? "text-emerald-500" : isWorse ? "text-red-500" : "text-gray-500";
    
    return (
      <div className="flex items-center space-x-2 text-sm">
        <span className="w-24 text-gray-400">{trend.metric}</span>
        <span className="w-20 font-mono text-gray-200">{trend.previous}</span>
        <ArrowRight className="w-3 h-3 text-gray-600" />
        <span className="w-20 font-mono text-gray-200">{trend.current}</span>
        <span className={`font-medium ${colorClass} w-24`}>
          {trend.trend} {trend.percentage > 0 ? `(${trend.percentage}%)` : ""}
        </span>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 overflow-hidden">
      <div className="p-6 border-b border-slate-800 bg-slate-900 flex justify-between items-center">
        <div>
          <h2 className="text-xl font-semibold text-slate-100 flex items-center gap-2">
            <History className="w-5 h-5 text-indigo-400" />
            Engineering Memory
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Historical sessions, trend analysis, and memory-augmented engineering
          </p>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* Left Sidebar: Session History */}
        <div className="w-80 border-r border-slate-800 bg-slate-800/30 flex flex-col">
          <div className="p-4 border-b border-slate-800">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-500" />
              <input
                type="text"
                placeholder="Search sessions..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-md py-2 pl-9 pr-3 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {filteredMemory.length === 0 ? (
              <div className="text-center p-4 text-slate-500 text-sm">No memory entries found.</div>
            ) : (
              filteredMemory.map((entry) => (
                <div
                  key={entry.id}
                  onClick={() => setSelectedEntry(entry)}
                  className={`p-3 rounded-md cursor-pointer transition-colors border ${
                    selectedEntry?.id === entry.id
                      ? "bg-indigo-900/30 border-indigo-500/50"
                      : "bg-slate-800 border-slate-700 hover:border-slate-500"
                  }`}
                >
                  <div className="flex justify-between items-start mb-2">
                    <div className="flex items-center space-x-2">
                      <Cpu className="w-4 h-4 text-indigo-400" />
                      <span className="text-sm font-medium text-slate-200 truncate w-32">
                        {entry.id.split("-")[0]}
                      </span>
                    </div>
                    <button
                      onClick={(e) => handleDelete(e, entry.id)}
                      className="text-slate-500 hover:text-red-400 p-1 rounded hover:bg-slate-700 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="text-xs text-slate-400 mb-2">
                    {new Date(entry.timestamp).toLocaleString()}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono text-slate-400">WNS: {entry.metrics.wns}</span>
                    <span className="text-xs font-mono text-slate-400">TNS: {entry.metrics.tns}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Area: Session Details & Compare */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-900">
          {selectedEntry ? (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              {/* Header */}
              <div className="flex justify-between items-start border-b border-slate-800 pb-4">
                <div>
                  <h3 className="text-xl font-semibold text-slate-100 flex items-center space-x-2">
                    <span>Session: {selectedEntry.id}</span>
                    <span className="px-2 py-1 bg-slate-800 text-xs rounded-md text-slate-300 border border-slate-700">
                      {new Date(selectedEntry.timestamp).toLocaleString()}
                    </span>
                  </h3>
                  <div className="flex items-center space-x-2 mt-2">
                    <span className="text-sm text-slate-400">Signoff Status:</span>
                    <div className="flex items-center space-x-1 px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700">
                      {getSignoffIcon(selectedEntry.signoffStatus)}
                      <span className="text-xs font-medium">{selectedEntry.signoffStatus}</span>
                    </div>
                  </div>
                </div>
                <div className="flex space-x-3">
                  <select
                    className="bg-slate-800 border border-slate-700 text-slate-300 text-sm rounded px-3 py-1.5 focus:outline-none focus:border-indigo-500"
                    onChange={(e) => {
                      const entry = memory.find((m) => m.id === e.target.value);
                      setCompareEntry(entry || null);
                    }}
                    value={compareEntry?.id || ""}
                  >
                    <option value="">Select session to compare...</option>
                    {memory
                      .filter((m) => m.id !== selectedEntry.id)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id.split("-")[0]} - {new Date(m.timestamp).toLocaleTimeString()}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {/* Compare or Single Metrics */}
              {compareEntry ? (
                <div className="bg-slate-800/50 p-4 rounded-lg border border-slate-700 space-y-4">
                  <h4 className="text-sm font-medium text-slate-300 flex items-center space-x-2">
                    <Activity className="w-4 h-4 text-indigo-400" />
                    <span>Trend Analysis: {compareEntry.id.split("-")[0]} vs {selectedEntry.id.split("-")[0]}</span>
                  </h4>
                  <div className="space-y-3">
                    {Object.values(generateTrendAnalysis(selectedEntry, compareEntry)).map((trend, i) => (
                      <div key={i} className="bg-slate-800 p-2 rounded border border-slate-700">
                        {renderTrend(trend)}
                      </div>
                    ))}
                  </div>

                  {/* Engineering Delta Summary */}
                  {isComparing ? (
                    <div className="flex justify-center py-4">
                      <div className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin"></div>
                    </div>
                  ) : comparisonAnalysis?.engineeringDeltaSummary ? (
                    <div className="mt-6 bg-slate-900 border border-slate-700 rounded-lg p-4">
                      <h4 className="text-sm font-medium text-indigo-300 mb-3 flex items-center gap-2">
                        <Activity className="w-4 h-4" /> Engineering Delta Summary
                      </h4>
                      <div className="grid grid-cols-3 gap-4 mb-4">
                        <div className="bg-emerald-900/20 border border-emerald-500/20 p-3 rounded">
                          <h5 className="text-xs uppercase text-emerald-400 font-bold mb-2">Improved Metrics</h5>
                          <ul className="text-xs text-slate-300 space-y-1">
                            {comparisonAnalysis.engineeringDeltaSummary.improvedMetrics?.map((m: string, i: number) => (
                              <li key={i}>• {m}</li>
                            ))}
                            {!comparisonAnalysis.engineeringDeltaSummary.improvedMetrics?.length && <li>None</li>}
                          </ul>
                        </div>
                        <div className="bg-rose-900/20 border border-rose-500/20 p-3 rounded">
                          <h5 className="text-xs uppercase text-rose-400 font-bold mb-2">Regressed Metrics</h5>
                          <ul className="text-xs text-slate-300 space-y-1">
                            {comparisonAnalysis.engineeringDeltaSummary.regressedMetrics?.map((m: string, i: number) => (
                              <li key={i}>• {m}</li>
                            ))}
                            {!comparisonAnalysis.engineeringDeltaSummary.regressedMetrics?.length && <li>None</li>}
                          </ul>
                        </div>
                        <div className="bg-slate-800 border border-slate-700 p-3 rounded">
                          <h5 className="text-xs uppercase text-slate-400 font-bold mb-2">Unchanged Metrics</h5>
                          <ul className="text-xs text-slate-300 space-y-1">
                            {comparisonAnalysis.engineeringDeltaSummary.unchangedMetrics?.map((m: string, i: number) => (
                              <li key={i}>• {m}</li>
                            ))}
                            {!comparisonAnalysis.engineeringDeltaSummary.unchangedMetrics?.length && <li>None</li>}
                          </ul>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                         <div className="bg-slate-800/50 p-3 rounded border border-slate-700">
                           <h5 className="text-[10px] uppercase text-indigo-300 font-bold mb-1">Overall Engineering Progress</h5>
                           <p className="text-xs text-slate-300">{comparisonAnalysis.engineeringDeltaSummary.overallProgress}</p>
                         </div>
                         <div className="bg-slate-800/50 p-3 rounded border border-slate-700">
                           <h5 className="text-[10px] uppercase text-cyan-300 font-bold mb-1">Distance to Signoff</h5>
                           <p className="text-xs text-slate-300">{comparisonAnalysis.engineeringDeltaSummary.distanceToSignoff}</p>
                         </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-4">
                  {Object.entries(selectedEntry.metrics).map(([key, value]) => (
                    <div key={key} className="bg-slate-800/50 p-4 rounded-lg border border-slate-700">
                      <div className="text-xs text-slate-400 uppercase tracking-wider">{key}</div>
                      <div className="text-lg font-mono text-slate-200 mt-1">{value}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Detailed Reasoning & Output */}
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-6">
                  <div className="bg-slate-800/30 border border-slate-700 rounded-lg p-5">
                    <h4 className="text-sm font-medium text-indigo-300 mb-3">Executive Summary</h4>
                    <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {compareEntry ? comparisonError || comparisonAnalysis?.executiveSummary || "Loading comparison..." : selectedEntry.executiveSummary}
                    </p>
                  </div>
                  <div className="bg-slate-800/30 border border-slate-700 rounded-lg p-5">
                    <h4 className="text-sm font-medium text-indigo-300 mb-3">Engineering Reasoning</h4>
                    <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {compareEntry ? comparisonAnalysis?.engineeringReasoning || "Loading comparison..." : selectedEntry.engineeringReasoning}
                    </p>
                  </div>
                </div>
                
                <div className="space-y-6">
                  <div className="bg-slate-800/30 border border-slate-700 rounded-lg p-5">
                    <h4 className="text-sm font-medium text-indigo-300 mb-3">Root Cause Analysis</h4>
                    <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {compareEntry ? comparisonAnalysis?.rootCauseAnalysis || "Loading comparison..." : selectedEntry.rootCauseAnalysis}
                    </p>
                  </div>
                  
                  <div className="bg-slate-800/30 border border-slate-700 rounded-lg p-5">
                    <h4 className="text-sm font-medium text-indigo-300 mb-3">Action Sequence</h4>
                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-300">
                      {compareEntry ? (
                        comparisonAnalysis?.actionSequence?.map((action: string, i: number) => (
                          <li key={i}>{action}</li>
                        )) || <li>Loading comparison...</li>
                      ) : (
                        selectedEntry.recommendedActionSequence.map((action, i) => (
                          <li key={i}>{action}</li>
                        ))
                      )}
                    </ul>
                  </div>
                </div>
              </div>

              {(compareEntry ? comparisonAnalysis?.ecoTcl : selectedEntry.generatedEcoTcl) && (
                <div className="bg-slate-900 border border-slate-700 rounded-lg p-5">
                  <h4 className="text-sm font-medium text-indigo-300 mb-3">Generated ECO TCL</h4>
                  <pre className="text-xs text-green-400 font-mono bg-black p-4 rounded overflow-x-auto">
                    {compareEntry ? comparisonAnalysis?.ecoTcl : selectedEntry.generatedEcoTcl}
                  </pre>
                </div>
              )}
            </motion.div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-slate-500">
              <History className="w-16 h-16 mb-4 text-slate-700" />
              <p>Select a session to view its engineering memory.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
