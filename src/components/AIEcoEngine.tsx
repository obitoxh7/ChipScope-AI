import React, { useState } from "react";
import { Zap, Play, Terminal, History, ChevronRight, AlertTriangle, CheckCircle, BrainCircuit, Activity, RotateCcw } from "lucide-react";
import { cn } from "../lib/utils";
import { apiFetch } from "../lib/apiClient";
import { DesignMetrics, TimingPath } from "../types";
import { runTclExecution, parseExecutionResult, TclExecutionSession } from "../lib/tclExecution";

interface AiEcoEngineProps {
  metrics: DesignMetrics;
}

interface EcoFix {
  id: string;
  violationType: "SETUP" | "HOLD" | "CONSTRAINT" | "DRC";
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  generatedFixes: string; // TCL script
  reasoning: string; // Why fix was generated
  expectedEffect: string; // Estimated improvement
  riskLevel: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  targetedViolation: string; // Identifier or description of target
  confidence: "VERIFIED" | "HIGH" | "MEDIUM" | "LOW";
}

interface EcoHistoryEntry {
  id: string;
  timestamp: string;
  fix: EcoFix;
  metricsBefore: { wns: string; tns: string; violatingPaths: string };
  metricsAfter: { wns: string; tns: string; violatingPaths: string };
  session: TclExecutionSession;
}

export function AIEcoEngine({ metrics }: AiEcoEngineProps) {
  const [fixes, setFixes] = useState<EcoFix[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [activeFixId, setActiveFixId] = useState<string | null>(null);
  const [ecoHistory, setEcoHistory] = useState<EcoHistoryEntry[]>([]);
  const [isExecuting, setIsExecuting] = useState(false);
  const [viewState, setViewState] = useState<"generate" | "review" | "history">("generate");
  const [error, setError] = useState<string | null>(null);

  const generateFixes = async () => {
    setIsGenerating(true);
    setError(null);
    
    try {
      const res = await apiFetch("/api/copilot/generate-eco", {
         method: "POST",
         headers: { "Content-Type": "application/json" },
         body: JSON.stringify({ metrics })
      });
      if (!res.ok) throw new Error("Failed to generate ECO");
      const data = await res.json();
      
      if (data.providerUnavailable) throw new Error("AI provider unavailable");
      const generated = Array.isArray(data.fixes) ? data.fixes : [];
      
      if (generated.length === 0) {
        throw new Error("No ECO suggestions returned. No design validation was performed.");
      }

      setFixes(generated);
      if (generated.length > 0) {
        setActiveFixId(generated[0].id);
        setViewState("review");
      }
    } catch (e: any) {
      setError("Cloud AI unavailable: Failed to generate ECO fixes via API. " + (e.message || ""));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleExecuteFix = async (fix: EcoFix) => {
    setIsExecuting(true);
    setError(null);
    try {
    const startWNS = metrics.wns || "N/A";
    const startTNS = metrics.tns || "N/A";
    const startViolations = metrics.violating_paths || "N/A";
    
    const startTime = Date.now();
    const tclResult = await runTclExecution(fix.generatedFixes);

    // Create session
    let session: TclExecutionSession;

    if (tclResult.status === "EXECUTION_UNAVAILABLE" || !tclResult.safe) {
       session = {
          id: `sid_${Date.now()}`,
          timestamp: new Date().toISOString(),
          script: fix.generatedFixes,
          success: false,
          stdout: "",
          stderr: tclResult.status === "EXECUTION_UNAVAILABLE" 
             ? `EXECUTION_UNAVAILABLE: ${tclResult.toolEnv?.missingTool || 'TCL'} execution environment not installed on host.` 
             : "Script blocked for safety.\n" + (tclResult.validationErrors?.join("\n") || ""),
          executionTime: Date.now() - startTime,
          metadata: { safe: tclResult.safe },
          confidence: "LOW",
          toolEnv: tclResult.toolEnv,
          diagnostics: {
            status: "FAILED",
            warnings: [],
            errors: [tclResult.toolEnv?.diagnostics || "Execution failed or blocked"],
            diagnostics: [],
            parsedMetrics: {},
            confidence: "LOW"
          }
       };
    } else if (tclResult.result) {
       const parsed = parseExecutionResult(tclResult.result);
       session = {
          id: `sid_${Date.now()}`,
          timestamp: new Date().toISOString(),
          script: fix.generatedFixes,
          success: tclResult.result.success,
          stdout: tclResult.result.stdout,
          stderr: tclResult.result.stderr,
          executionTime: tclResult.result.executionTime,
          metadata: { exitCode: tclResult.result.exitCode, timeout: tclResult.timeoutTriggered },
          confidence: parsed.confidence,
          toolEnv: tclResult.result.toolEnv,
          diagnostics: parsed
       };
    } else {
       session = {
          id: `sid_${Date.now()}`,
          timestamp: new Date().toISOString(),
          script: fix.generatedFixes,
          success: false,
          stdout: "",
          stderr: "Unknown execution error.",
          executionTime: Date.now() - startTime,
          metadata: { safe: true },
          confidence: "LOW",
          diagnostics: { status: "FAILED", warnings: [], errors: [], diagnostics: [], parsedMetrics: {}, confidence: "LOW" }
       };
    }

    // Process success alone is not a new signoff measurement.
    const afterWNS = "N/A — import post-ECO report";
    const afterTNS = "N/A — import post-ECO report";
    const afterViolations = "N/A — import post-ECO report";

    const newHistoryEntry: EcoHistoryEntry = {
      id: `hist_${Date.now()}`,
      timestamp: new Date().toISOString(),
      fix,
      metricsBefore: { wns: startWNS, tns: startTNS, violatingPaths: startViolations },
      metricsAfter: { wns: afterWNS, tns: afterTNS, violatingPaths: afterViolations },
      session
    };

    setEcoHistory([newHistoryEntry, ...ecoHistory]);
    setViewState("history");
    } catch (error) {
      setError(error instanceof Error ? error.message : "ECO execution failed");
    } finally {
    setIsExecuting(false);
    }
  };

  const activeFix = fixes.find(f => f.id === activeFixId);

  return (
    <div className="flex flex-col bg-slate-900/60 border border-indigo-500/20 rounded-[32px] overflow-hidden mt-8 backdrop-blur-md">
      <div className="p-6 border-b border-indigo-500/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-indigo-500/10 rounded-xl border border-indigo-500/20">
            <BrainCircuit className="w-6 h-6 text-indigo-400" />
          </div>
          <div>
            <h3 className="text-sm font-black tracking-widest text-slate-100 uppercase">AI ECO Suggestions</h3>
            <p className="text-[10px] text-slate-500 font-mono tracking-wider">Unverified proposals. Proprietary EDA tools and post-ECO reports required to validate effects.</p>
          </div>
        </div>

        <div className="flex bg-slate-950/50 p-1 rounded-xl border border-slate-800">
          <button 
            onClick={() => setViewState("generate")}
            className={cn("px-4 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-colors", viewState === "generate" ? "bg-indigo-500/20 text-indigo-400" : "text-slate-500 hover:text-slate-300")}
          >
            Diagnostics
          </button>
          <button 
            onClick={() => { if (fixes.length > 0) setViewState("review"); }}
            disabled={fixes.length === 0}
            className={cn("px-4 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-colors disabled:opacity-50", viewState === "review" ? "bg-indigo-500/20 text-indigo-400" : "text-slate-500 hover:text-slate-300")}
          >
            Review Fixes ({fixes.length})
          </button>
          <button 
             onClick={() => setViewState("history")}
             className={cn("px-4 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-colors", viewState === "history" ? "bg-indigo-500/20 text-indigo-400" : "text-slate-500 hover:text-slate-300")}
          >
             <History className="w-3 h-3 inline mr-1" /> History
          </button>
        </div>
      </div>

      <div className="p-6">
        {viewState === "generate" && (
          <div className="flex flex-col items-center justify-center p-12 text-center">
             <div className="w-20 h-20 bg-indigo-500/5 rounded-full border border-indigo-500/20 flex flex-col items-center justify-center mb-6 relative">
                {isGenerating && <div className="absolute inset-0 border-2 border-indigo-400 rounded-full animate-ping opacity-20"></div>}
                <Zap className={cn("w-8 h-8 text-indigo-400", isGenerating && "animate-pulse")} />
             </div>
             <h4 className="text-slate-200 font-bold uppercase tracking-widest text-sm mb-2">Signoff Vulnerability Analysis</h4>
             <p className="text-slate-500 text-xs font-mono max-w-lg mx-auto mb-8 leading-relaxed">
               The ECO engine will analyze your current timing environment, constraints, and physical domains to generate highly-targeted setup, hold, and DRC recovery TCL scripts.
             </p>
             {error && (
               <div className="mb-6 p-4 bg-red-500/10 border border-red-500/20 text-red-400 text-xs rounded-lg max-w-md mx-auto">
                 {error}
               </div>
             )}
             <button
               onClick={generateFixes}
               disabled={isGenerating}
               className="bg-indigo-500 hover:bg-indigo-400 text-slate-950 font-black px-8 py-3 rounded-xl uppercase tracking-widest transition-all disabled:opacity-50 flex items-center gap-2"
             >
               {isGenerating ? <RotateCcw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
               {isGenerating ? "Synthesizing Fixes..." : "Generate Fix Script"}
             </button>
          </div>
        )}

        {viewState === "review" && activeFix && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-1 space-y-3">
               <h4 className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">Candidate Fixes</h4>
               {fixes.map((fix, idx) => (
                 <div 
                   key={`${fix.id}-${idx}`} 
                   onClick={() => setActiveFixId(fix.id)}
                   className={cn(
                     "p-4 rounded-xl border cursor-pointer transition-all",
                     activeFixId === fix.id ? "bg-indigo-500/10 border-indigo-500/30" : "bg-slate-900 border-slate-800 hover:border-slate-700"
                   )}
                 >
                   <div className="flex justify-between items-center mb-2">
                     <span className={cn("text-[9px] px-2 py-0.5 rounded font-black tracking-widest border", 
                        fix.severity === "CRITICAL" ? "bg-red-500/10 text-red-400 border-red-500/20" :
                        fix.severity === "HIGH" ? "bg-orange-500/10 text-orange-400 border-orange-500/20" :
                        "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                     )}>
                       {fix.violationType} | {fix.severity}
                     </span>
                   </div>
                   <h5 className="text-xs font-bold text-slate-300 font-mono truncate">{fix.targetedViolation}</h5>
                 </div>
               ))}
            </div>
            
            <div className="lg:col-span-2 flex flex-col space-y-4">
               <div className="flex justify-between items-center bg-slate-900/50 p-4 rounded-xl border border-slate-800">
                  <div className="flex items-center gap-4">
                     <div className="flex flex-col">
                        <span className="text-[9px] text-slate-500 font-bold uppercase">Confidence</span>
                        <span className={cn("text-xs font-black font-mono tracking-wider", 
                          activeFix.confidence === "VERIFIED" ? "text-cyan-400" :
                          activeFix.confidence === "HIGH" ? "text-emerald-400" :
                          "text-amber-400"  
                        )}>{activeFix.confidence}</span>
                     </div>
                     <div className="w-px h-6 bg-slate-800"></div>
                     <div className="flex flex-col">
                        <span className="text-[9px] text-slate-500 font-bold uppercase">Risk Level</span>
                        <span className={cn("text-xs font-black font-mono tracking-wider",
                          activeFix.riskLevel === "CRITICAL" ? "text-red-400" :
                          activeFix.riskLevel === "HIGH" ? "text-orange-400" :
                          "text-emerald-400"
                        )}>{activeFix.riskLevel}</span>
                     </div>
                  </div>
                  
                  <button 
                    onClick={() => handleExecuteFix(activeFix)}
                    disabled={isExecuting}
                    className="bg-cyan-600 hover:bg-cyan-500 text-slate-100 font-bold px-4 py-2 rounded-lg text-[10px] uppercase tracking-wider flex items-center gap-2 disabled:opacity-50"
                  >
                    {isExecuting ? <RotateCcw className="w-3 h-3 animate-spin"/> : <Terminal className="w-3 h-3" />}
                    Execute Fix
                  </button>
               </div>

               <div className="grid grid-cols-2 gap-4">
                  <div className="bg-slate-900/30 p-4 rounded-xl border border-slate-800">
                     <span className="text-[9px] text-slate-500 uppercase tracking-widest font-bold mb-1 block">Engineering Reasoning</span>
                     <p className="text-xs text-slate-300 leading-relaxed">{activeFix.reasoning}</p>
                  </div>
                  <div className="bg-slate-900/30 p-4 rounded-xl border border-slate-800">
                     <span className="text-[9px] text-slate-500 uppercase tracking-widest font-bold mb-1 block">Expected Effect</span>
                     <p className="text-xs text-emerald-400 font-mono leading-relaxed">{activeFix.expectedEffect}</p>
                  </div>
               </div>

               <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 font-mono text-xs overflow-x-auto flex-1 h-full min-h-[150px]">
                 <span className="text-[9px] text-slate-500 uppercase tracking-widest font-bold mb-2 block sticky top-0 bg-slate-950">Generated TCL</span>
                 <pre className="text-indigo-400">{activeFix.generatedFixes}</pre>
               </div>
            </div>
          </div>
        )}

        {viewState === "history" && (
           <div className="space-y-4 max-h-[500px] overflow-y-auto pr-2 custom-scrollbar">
             {ecoHistory.length === 0 ? (
               <div className="text-center py-12 text-slate-500 italic text-sm">No ECO history available.</div>
             ) : (
               ecoHistory.map((entry, idx) => (
                 <div key={`${entry.id}-${idx}`} className="bg-slate-900/40 p-5 rounded-2xl border border-slate-800 space-y-4">
                   <div className="flex justify-between items-center border-b border-slate-800 pb-3">
                     <div className="flex items-center gap-3">
                       {entry.session.success ? <CheckCircle className="w-5 h-5 text-emerald-500" /> : <AlertTriangle className="w-5 h-5 text-red-500" />}
                       <div>
                         <h4 className="text-slate-200 font-bold text-xs uppercase tracking-widest">{entry.fix.violationType} Fix Executed</h4>
                         <span className="text-[10px] font-mono text-slate-500">{new Date(entry.timestamp).toLocaleString()}</span>
                       </div>
                     </div>
                     <div className="text-right">
                       <span className="text-[9px] uppercase tracking-widest text-slate-500 block mb-0.5">Execution Status</span>
                       <span className={cn("text-[10px] font-bold font-mono px-2 py-0.5 rounded", entry.session.success ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" : "bg-red-500/10 text-red-400 border border-red-500/20")}>
                         {entry.session.diagnostics?.status || "FAILED"}
                       </span>
                     </div>
                   </div>

                   <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                     <div className="space-y-3">
                       <span className="text-[9px] text-slate-500 uppercase font-bold tracking-widest">Metrics Comparison</span>
                       <div className="flex justify-between items-center bg-slate-950/50 p-2 border border-slate-800 rounded">
                         <div className="text-center w-1/3">
                           <span className="text-[9px] text-slate-500 uppercase block mb-1">Before WNS</span>
                           <span className="text-xs font-mono text-slate-300 font-bold">{entry.metricsBefore.wns}</span>
                         </div>
                         <ChevronRight className="w-4 h-4 text-slate-600" />
                         <div className="text-center w-1/3">
                           <span className="text-[9px] text-slate-500 uppercase block mb-1">After WNS</span>
                           <span className={cn("text-xs font-mono font-bold", parseFloat(entry.metricsAfter.wns) > parseFloat(entry.metricsBefore.wns) ? "text-emerald-400" : "text-slate-300")}>{entry.metricsAfter.wns}</span>
                         </div>
                       </div>
                     </div>
                     
                     <div className="space-y-3">
                        <span className="text-[9px] text-slate-500 uppercase font-bold tracking-widest">Execution Output</span>
                        <div className="bg-slate-950 p-2 rounded border border-slate-800 h-16 overflow-y-auto">
                          {entry.session.stderr ? (
                            <pre className="text-red-400 font-mono text-[9px] whitespace-pre-wrap">{entry.session.stderr}</pre>
                          ) : (
                            <pre className="text-slate-400 font-mono text-[9px] whitespace-pre-wrap">{entry.session.stdout}</pre>
                          )}
                        </div>
                     </div>
                   </div>
                 </div>
               ))
             )}
           </div>
        )}
      </div>
    </div>
  );
}
