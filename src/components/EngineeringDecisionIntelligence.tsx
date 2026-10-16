import React, { useState, useEffect } from "react";
import { apiFetch } from "../lib/apiClient";
import { motion, AnimatePresence } from "motion/react";
import { BrainCircuit, AlertTriangle, CheckCircle2, ChevronRight, Activity, Thermometer, Box, ShieldAlert, Cpu, ListTree, FastForward, Play, ServerCog, Target, FileSearch, ArrowRight, Clock, ShieldCheck, Wrench, Layers } from "lucide-react";
import { cn } from "../lib/utils";
import { DesignSnapshot, DecisionIntelligence, EngineeringDecision } from "../types";

interface EngineeringDecisionIntelligenceProps {
  designSnapshot: DesignSnapshot;
}

function PredictionCard({ label, current, predicted, improvement, confidence }: { label: string, current: any, predicted: any, improvement: any, confidence: any }) {
  const safeStr = (v: any) => {
    if (typeof v === 'object' && v !== null) return JSON.stringify(v);
    return String(v);
  };
  return (
    <div className="bg-slate-900/60 border border-slate-800/80 rounded p-3">
      <div className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-2 flex justify-between">
        <span>{label}</span>
        <span className="text-cyan-500/70">{safeStr(confidence)}% CONF</span>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-sm font-bold text-slate-400">{safeStr(current)}</span>
        <ArrowRight className="w-3 h-3 text-slate-600" />
        <span className="text-sm font-bold text-emerald-400">{safeStr(predicted)}</span>
      </div>
      <div className="text-[10px] text-emerald-500/70 font-mono mt-2">
        {safeStr(improvement)}
      </div>
    </div>
  );
}


function renderMetricValue(val: any): string {
  if (typeof val === 'object' && val !== null) {
    if (val.predicted && val.current) return `${val.current} → ${val.predicted}`;
    if (val.predicted) return val.predicted;
    if (val.improvement) return val.improvement;
    return JSON.stringify(val);
  }
  return String(val);
}

// Global cache for EDI results to prevent unnecessary AI requests
const ediCache: Record<string, DecisionIntelligence> = {};

export function EngineeringDecisionIntelligence({ designSnapshot }: EngineeringDecisionIntelligenceProps) {

  const [decisionIntelligence, setDecisionIntelligence] = useState<DecisionIntelligence | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedDecision, setExpandedDecision] = useState<number | null>(0);

  useEffect(() => {
    if (!designSnapshot || !designSnapshot.rootCauses || designSnapshot.rootCauses.length === 0) {
      return;
    }

    // Use a lightweight signature of the snapshot to cache
    const cacheKey = JSON.stringify(designSnapshot.metrics).replace(/[^a-zA-Z0-9_-]/g, "").substring(0, 100) + "_" + designSnapshot.rootCauses.length;
    
    if (ediCache[cacheKey]) {
      setDecisionIntelligence(ediCache[cacheKey]);
      return;
    }

    const fetchDecisionIntelligence = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await apiFetch("/api/copilot/decision-intelligence", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ designSnapshot }),
        });

        if (!response.ok) {
          throw new Error("Failed to fetch decision intelligence");
        }

        const data = await response.json();
        if (data.providerUnavailable) throw new Error("AI provider unavailable");
        setDecisionIntelligence(data);
      } catch (err: any) {
        setError(err.message || "An error occurred");
      } finally {
        setLoading(false);
      }
    };

    fetchDecisionIntelligence();
  }, [designSnapshot]);

  if (!designSnapshot || !designSnapshot.rootCauses || designSnapshot.rootCauses.length === 0) {
    return null;
  }

  if (loading) {
    return (
      <div className="bg-slate-900/40 border border-emerald-500/30 rounded-xl p-6 flex flex-col items-center justify-center min-h-[300px]">
        <div className="w-12 h-12 border-4 border-emerald-500/20 border-t-emerald-500 rounded-full animate-spin mb-4"></div>
        <div className="text-emerald-400 font-mono text-xs animate-pulse tracking-widest uppercase">
          Generating Engineering Action Plan...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-950/20 border border-red-900/30 rounded-xl p-6 text-center">
        <AlertTriangle className="w-8 h-8 text-red-500 mx-auto mb-3" />
        <p className="text-red-400 text-sm">Error loading EDI: {error}</p>
      </div>
    );
  }

  if (!decisionIntelligence) {
    return null;
  }

  const getImpactColor = (impact: any) => {
    if (!impact || typeof impact !== 'string') return 'text-slate-400 bg-slate-500/10 border-slate-500/20';
    if (!impact) return 'text-slate-400 bg-slate-500/10 border-slate-500/20';
    switch (impact.toLowerCase()) {
      case 'critical': return 'text-red-400 bg-red-500/10 border-red-500/20';
      case 'high': return 'text-orange-400 bg-orange-500/10 border-orange-500/20';
      case 'medium': return 'text-amber-400 bg-amber-500/10 border-amber-500/20';
      case 'low': return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
      default: return 'text-slate-400 bg-slate-500/10 border-slate-500/20';
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6 mt-8 relative"
    >
      <div className="absolute top-0 left-0 w-1 h-full bg-emerald-500/50 rounded-l-xl" />
      
      <div className="bg-slate-900/40 border border-emerald-500/30 rounded-xl p-6 overflow-hidden relative">
        <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 border-b border-emerald-500/20 pb-4 gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-500/10 rounded-lg border border-emerald-500/20">
              <ServerCog className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-200 uppercase tracking-widest">
                Engineering Decision Intelligence
              </h3>
              <div className="flex items-center gap-3 text-xs text-slate-400 font-mono mt-1">
                <span className="text-emerald-400/80">OVERALL {typeof decisionIntelligence.overallDecisionConfidence === "object" ? JSON.stringify(decisionIntelligence.overallDecisionConfidence) : decisionIntelligence.overallDecisionConfidence}%</span>
                <span className="text-cyan-400/80">EVIDENCE {typeof decisionIntelligence.evidenceConfidence === "object" ? JSON.stringify(decisionIntelligence.evidenceConfidence) : decisionIntelligence.evidenceConfidence}%</span>
                <span className="text-purple-400/80">PREDICTION {typeof decisionIntelligence.predictionConfidence === "object" ? JSON.stringify(decisionIntelligence.predictionConfidence) : decisionIntelligence.predictionConfidence}%</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 rounded text-[10px] font-bold tracking-widest uppercase">
              Action Plan Generated
            </span>
          </div>
        </div>

        {decisionIntelligence.missingInformation && decisionIntelligence.missingInformation.length > 0 && (
          <div className="mb-6 bg-orange-950/20 border border-orange-900/30 p-4 rounded-lg flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-[10px] text-orange-400/80 font-mono uppercase tracking-widest mb-1">Missing Information</h4>
              <ul className="space-y-1">
                {decisionIntelligence.missingInformation.map((info, idx) => (
                  <li key={idx} className="text-xs text-orange-200/80">{typeof info === "object" ? JSON.stringify(info) : info}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div className="mb-6 bg-slate-950/50 p-4 rounded-lg border border-slate-800/80">
          <h4 className="text-xs text-slate-500 font-mono uppercase tracking-widest mb-2 flex items-center gap-2">
            <Target className="w-3 h-3 text-cyan-400" /> Engineering Justification
          </h4>
          <p className="text-sm text-slate-300 leading-relaxed">
            {typeof decisionIntelligence.engineeringJustification === "object" ? JSON.stringify(decisionIntelligence.engineeringJustification) : decisionIntelligence.engineeringJustification}
          </p>
        </div>

        <div className="space-y-4">
          <h4 className="text-sm font-bold text-slate-300 uppercase tracking-widest flex items-center gap-2">
            <ListTree className="w-4 h-4 text-emerald-400" /> Fix Priority Queue
          </h4>
          
          {decisionIntelligence.decisions.map((decision, idx) => (
            <div 
              key={`decision-${idx}`} 
              className={cn(
                "border rounded-lg transition-all overflow-hidden",
                expandedDecision === idx 
                  ? "bg-slate-900/60 border-emerald-500/40" 
                  : "bg-slate-950/50 border-slate-800/80 hover:border-slate-700 cursor-pointer"
              )}
            >
              <div 
                className="p-4 flex items-center justify-between"
                onClick={() => setExpandedDecision(expandedDecision === idx ? null : idx)}
              >
                <div className="flex items-center gap-4">
                  <div className="w-8 h-8 rounded bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center border border-emerald-500/30 shrink-0">
                    {typeof decision.priority === "object" ? JSON.stringify(decision.priority) : decision.priority}
                  </div>
                  <div>
                    <h5 className="text-slate-200 font-semibold text-sm md:text-base">{typeof decision.problem === "object" ? JSON.stringify(decision.problem) : decision.problem}</h5>
                    <div className="flex flex-wrap items-center gap-2 mt-1.5">
                      <span className={cn("px-2 py-0.5 rounded text-[10px] font-bold uppercase border", getImpactColor(decision.expectedImpact))}>
                        Impact: {typeof decision.expectedImpact === "object" ? JSON.stringify(decision.expectedImpact) : decision.expectedImpact}
                      </span>
                      <span className="text-[10px] text-purple-400 font-mono uppercase bg-purple-500/10 border border-purple-500/20 px-2 py-0.5 rounded">
                        CONF {typeof decision.rootCauseConfidence === "object" ? JSON.stringify(decision.rootCauseConfidence) : decision.rootCauseConfidence}%
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono uppercase border border-slate-700 px-2 py-0.5 rounded">
                        {typeof decision.status === "object" ? JSON.stringify(decision.status) : decision.status}
                      </span>
                    </div>
                  </div>
                </div>
                <ChevronRight 
                  className={cn("w-5 h-5 text-slate-500 transition-transform shrink-0", expandedDecision === idx ? "rotate-90" : "")} 
                />
              </div>

              <AnimatePresence>
                {expandedDecision === idx && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden border-t border-slate-800/80"
                  >
                    <div className="p-5 space-y-6">
                      
                      {/* Root Cause & Dependencies */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div>
                          <h6 className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-2 flex items-center gap-1">
                            <BrainCircuit className="w-3 h-3 text-indigo-400" /> Root Cause & Reasoning
                          </h6>
                          <div className="bg-slate-950 p-3 rounded border border-slate-800 mb-3">
                            <p className="text-sm font-semibold text-slate-200 mb-1">{typeof decision.rootCause === "object" ? JSON.stringify(decision.rootCause) : decision.rootCause}</p>
                            <p className="text-xs text-slate-400">{typeof decision.reasoning === "object" ? JSON.stringify(decision.reasoning) : decision.reasoning}</p>
                          </div>
                          
                          <h6 className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-2 mt-4 flex items-center gap-1">
                            <Activity className="w-3 h-3 text-pink-400" /> Evidence & Reports
                          </h6>
                          <ul className="list-none space-y-1 mb-3">
                            {decision.evidence.map((ev, i) => (
                              <li key={i} className="text-[11px] text-slate-300 flex items-start gap-2 before:content-['›'] before:text-slate-600">
                                {typeof ev === "object" ? JSON.stringify(ev) : ev}
                              </li>
                            ))}
                          </ul>
                          <div className="flex flex-wrap gap-2 mt-2">
                            {decision.affectedReports.map((ar, i) => (
                              <span key={i} className="px-2 py-0.5 bg-slate-800 border border-slate-700 rounded text-[9px] text-slate-300 font-mono uppercase tracking-widest">
                                {typeof ar === "object" ? JSON.stringify(ar) : ar}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div>
                          <h6 className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-2 flex items-center gap-1">
                            <Layers className="w-3 h-3 text-blue-400" /> Dependency Graph
                          </h6>
                          <div className="bg-slate-950 p-4 rounded border border-slate-800 flex flex-wrap items-center gap-2">
                            {decision.dependencies && decision.dependencies.length > 0 ? (
                              decision.dependencies.map((dep, i) => (
                                <React.Fragment key={i}>
                                  <span className="text-xs font-semibold text-blue-300 bg-blue-900/20 px-2 py-1 rounded border border-blue-800/50">
                                    {typeof dep === "object" ? JSON.stringify(dep) : dep}
                                  </span>
                                  {i < decision.dependencies.length - 1 && (
                                    <ArrowRight className="w-3 h-3 text-slate-600" />
                                  )}
                                </React.Fragment>
                              ))
                            ) : (
                              <span className="text-xs text-slate-500">No dependencies listed.</span>
                            )}
                          </div>

                          <h6 className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-2 mt-4 flex items-center gap-1">
                            <Target className="w-3 h-3 text-emerald-400" /> Affected Metrics
                          </h6>
                          <div className="flex flex-wrap gap-2">
                            {decision.affectedMetrics && decision.affectedMetrics.map((am, i) => (
                              <span key={i} className="text-[10px] text-emerald-300/80 bg-emerald-950/40 px-2 py-1 rounded border border-emerald-900/50">
                                {typeof am === "object" ? JSON.stringify(am) : am}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Recommended Fix */}
                      <div className="bg-emerald-950/20 border border-emerald-900/30 rounded-lg p-4">
                        <div className="flex items-center justify-between mb-2">
                          <h6 className="text-[10px] text-emerald-500/70 font-mono uppercase tracking-widest flex items-center gap-1">
                            <Wrench className="w-3 h-3 text-emerald-400" /> Recommended Fix
                          </h6>
                          <span className="text-[10px] text-emerald-400/50 font-mono uppercase">
                            REC CONF {typeof decision.recommendationConfidence === "object" ? JSON.stringify(decision.recommendationConfidence) : decision.recommendationConfidence}%
                          </span>
                        </div>
                        <p className="text-sm text-emerald-100/90 mb-3">{typeof decision.recommendedFix === "object" ? JSON.stringify(decision.recommendedFix) : decision.recommendedFix}</p>
                        
                        <div className="flex items-center gap-4 text-[10px] font-mono text-emerald-500/70 border-t border-emerald-900/30 pt-3">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" /> Effort: {renderMetricValue(decision.estimatedEngineeringEffort)}
                          </span>
                          <span className="flex items-center gap-1">
                            <Cpu className="w-3 h-3" /> Runtime: {renderMetricValue(decision.estimatedRuntime)}
                          </span>
                        </div>
                      </div>

                      {/* Predictions */}
                      <div>
                        <h6 className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-3 flex items-center gap-1">
                          <FastForward className="w-3 h-3 text-cyan-400" /> Fix Impact Estimation
                        </h6>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                          {decision.expectedWnsImprovement && (
                            <PredictionCard label="WNS" {...decision.expectedWnsImprovement} />
                          )}
                          {decision.expectedTnsImprovement && (
                            <PredictionCard label="TNS" {...decision.expectedTnsImprovement} />
                          )}
                          {(decision.estimatedIrDropReduction || decision.estimatedCongestionChange || decision.estimatedDrcChange) && (
                            <div className="col-span-2 bg-slate-900/60 border border-slate-800/80 rounded p-3 space-y-2">
                               {decision.estimatedIrDropReduction && (
                                 <div className="flex justify-between items-center text-xs">
                                   <span className="text-slate-400">IR Drop</span>
                                   <span className="text-emerald-400 font-mono">{renderMetricValue(decision.estimatedIrDropReduction)}</span>
                                 </div>
                               )}
                               {decision.estimatedCongestionChange && (
                                 <div className="flex justify-between items-center text-xs">
                                   <span className="text-slate-400">Congestion</span>
                                   <span className="text-emerald-400 font-mono">{renderMetricValue(decision.estimatedCongestionChange)}</span>
                                 </div>
                               )}
                               {decision.estimatedDrcChange && (
                                 <div className="flex justify-between items-center text-xs">
                                   <span className="text-slate-400">DRC</span>
                                   <span className="text-emerald-400 font-mono">{renderMetricValue(decision.estimatedDrcChange)}</span>
                                 </div>
                               )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Risk & Rollback */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <h6 className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-2 flex items-center justify-between">
                            <span className="flex items-center gap-1"><ShieldAlert className="w-3 h-3 text-orange-400" /> Risk Analysis</span>
                            <span className={cn("px-2 py-0.5 rounded border", 
                              decision.riskLevel.toLowerCase() === 'high' ? 'bg-red-900/20 text-red-400 border-red-800' : 
                              decision.riskLevel.toLowerCase() === 'medium' ? 'bg-orange-900/20 text-orange-400 border-orange-800' : 
                              'bg-emerald-900/20 text-emerald-400 border-emerald-800'
                            )}>
                              {decision.riskLevel} RISK
                            </span>
                          </h6>
                          <ul className="list-none space-y-1 bg-slate-950 p-3 rounded border border-slate-800">
                            {decision.possibleSideEffects.map((se, i) => (
                              <li key={i} className="text-[11px] text-orange-200/70 flex items-start gap-2 before:content-['›'] before:text-orange-500/50">
                                {typeof se === "object" ? JSON.stringify(se) : se}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <h6 className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-2 flex items-center gap-1">
                            <ShieldCheck className="w-3 h-3 text-cyan-400" /> Rollback Plan
                          </h6>
                          <div className="bg-slate-950 p-3 rounded border border-slate-800 space-y-2">
                            <div>
                              <span className="text-[9px] text-slate-500 block mb-0.5">STRATEGY</span>
                              <p className="text-xs text-slate-300">{typeof decision.rollbackStrategy === "object" ? JSON.stringify(decision.rollbackStrategy) : decision.rollbackStrategy}</p>
                            </div>
                            <div>
                              <span className="text-[9px] text-slate-500 block mb-0.5">RECOVERY</span>
                              <p className="text-xs text-slate-300">{typeof decision.recoveryProcedure === "object" ? JSON.stringify(decision.recoveryProcedure) : decision.recoveryProcedure}</p>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* EDA Commands */}
                      {decision.edaCommands && Object.keys(decision.edaCommands).length > 0 && (
                        <div>
                          <h6 className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mb-2 flex items-center gap-1">
                            <Box className="w-3 h-3 text-purple-400" /> EDA Tool Examples
                          </h6>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {Object.entries(decision.edaCommands).map(([tool, cmds]) => {
                              if (!cmds || cmds.length === 0) return null;
                              return (
                                <div key={tool} className="bg-slate-950 border border-slate-800 rounded p-2">
                                  <span className="text-[9px] text-purple-400/70 uppercase tracking-widest block mb-1">{tool}</span>
                                  {cmds.map((cmd, i) => (
                                    <div key={i} className="text-[10px] font-mono text-purple-300/80 mb-1">{typeof cmd === "object" ? JSON.stringify(cmd) : cmd}</div>
                                  ))}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="flex items-center gap-3 pt-4 border-t border-slate-800/50">
                        <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest">Next Action:</span>
                        <span className="text-xs font-bold text-emerald-400">{typeof decision.nextAction === "object" ? JSON.stringify(decision.nextAction) : decision.nextAction}</span>
                      </div>

                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </div>

        {/* Engineering Timeline */}
        {decisionIntelligence.timeline && decisionIntelligence.timeline.length > 0 && (
          <div className="mt-8 border-t border-emerald-500/20 pt-6">
            <h4 className="text-sm font-bold text-slate-300 uppercase tracking-widest flex items-center gap-2 mb-4">
              <Clock className="w-4 h-4 text-purple-400" /> Engineering Timeline
            </h4>
            <div className="space-y-3">
              {decisionIntelligence.timeline.map((task, idx) => (
                <div key={idx} className="bg-slate-950/50 p-3 rounded-lg border border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="w-5 h-5 rounded-full bg-purple-500/20 text-purple-400 text-[10px] font-bold flex items-center justify-center border border-purple-500/30 shrink-0">
                        {idx + 1}
                      </span>
                      <h5 className="text-sm text-slate-200 font-semibold">{typeof task.task === "object" ? JSON.stringify(task.task) : task.task}</h5>
                    </div>
                    <p className="text-[11px] text-slate-400 ml-7">
                      <span className="text-slate-500">Output:</span> {typeof task.expectedOutput === "object" ? JSON.stringify(task.expectedOutput) : task.expectedOutput}
                    </p>
                    <p className="text-[11px] text-slate-400 ml-7 mt-1">
                      <span className="text-slate-500">Verification:</span> {typeof task.verification === "object" ? JSON.stringify(task.verification) : task.verification}
                    </p>
                  </div>
                  
                  <div className="flex flex-col md:items-end gap-1 ml-7 md:ml-0 shrink-0">
                    <span className="text-[10px] font-mono text-purple-300 bg-purple-900/20 px-2 py-0.5 rounded border border-purple-800/50">
                      Duration: {typeof task.estimatedDuration === "object" ? JSON.stringify(task.estimatedDuration) : task.estimatedDuration}
                    </span>
                    {task.dependencies && task.dependencies.length > 0 && (
                      <span className="text-[9px] text-slate-500 uppercase">
                        Deps: {task.dependencies.join(", ")}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

      </div>
    </motion.div>
  );
}
