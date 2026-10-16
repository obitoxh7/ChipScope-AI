import React, { useState, useEffect } from "react";
import { Terminal, Play, AlertTriangle, CheckCircle, Clock, Save, History, ChevronDown, ChevronRight, XCircle } from "lucide-react";
import { cn } from "../lib/utils";
import { runTclExecution, parseExecutionResult, TclExecutionSession } from "../lib/tclExecution";

interface PropertyProps {
  label: string;
  value: React.ReactNode;
  alert?: boolean;
}

const Property = ({ label, value, alert }: PropertyProps) => (
  <div className="flex justify-between text-[10px] items-center bg-slate-900/50 p-1.5 rounded">
    <span className="text-slate-500 uppercase tracking-wider">{label}</span>
    <span className={cn("font-mono font-bold", alert ? "text-orange-400" : "text-slate-300")}>{value}</span>
  </div>
);

import { LiveSessionPanel } from "./LiveSessionPanel";

export function TclExecutionConsole({ scriptSource = "" }: { scriptSource?: string }) {
  const [script, setScript] = useState(scriptSource || "");
  const [isExecuting, setIsExecuting] = useState(false);
  const [sessions, setSessions] = useState<TclExecutionSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  
  useEffect(() => {
    if (scriptSource && !script) setScript(scriptSource);
  }, [scriptSource]);

  const activeSession = sessions.find(s => s.id === activeSessionId) || sessions[0];

  const handleExecute = async (targetScript?: string) => {
    const scriptToRun = typeof targetScript === 'string' ? targetScript : script;
    if (!scriptToRun.trim()) return;
    setIsExecuting(true);
    setHistoryOpen(false);
    
    if (typeof targetScript === 'string') {
      setScript(targetScript);
    }

    const startTime = Date.now();
    const result = await runTclExecution(scriptToRun);
    
    setIsExecuting(false);

    if (result.status === "EXECUTION_UNAVAILABLE") {
      const newSession: TclExecutionSession = {
        id: `sid_${Date.now()}`,
        timestamp: new Date().toISOString(),
        script: scriptToRun,
        success: false,
        stdout: "",
        stderr: `EXECUTION_UNAVAILABLE: ${result.toolEnv?.missingTool || 'TCL'} execution environment not installed on host.`,
        executionTime: Date.now() - startTime,
        metadata: { safe: true },
        confidence: "LOW",
        toolEnv: result.toolEnv,
        diagnostics: {
          status: "UNAVAILABLE",
          warnings: ["System execution disabled."],
          errors: [result.toolEnv?.diagnostics || "TCL binary not found."],
          diagnostics: ["Execution backend is not provisioned with tclsh."],
          parsedMetrics: {},
          confidence: "LOW"
        }
      };
      setSessions(prev => [newSession, ...prev]);
      setActiveSessionId(newSession.id);
      return;
    }

    if (!result.safe) {
      const newSession: TclExecutionSession = {
        id: `sid_${Date.now()}`,
        timestamp: new Date().toISOString(),
        script: scriptToRun,
        success: false,
        stdout: "",
        stderr: "VALIDATION_ERROR: Script blocked for safety.\n" + (result.validationErrors || []).join("\n"),
        executionTime: Date.now() - startTime,
        metadata: { safe: false, blocked: result.blockedCommands },
        confidence: "LOW",
        diagnostics: {
          status: "FAILED",
          warnings: [],
          errors: result.validationErrors,
          diagnostics: ["Security boundaries prevented execution."],
          parsedMetrics: {},
          confidence: "LOW"
        }
      };
      setSessions(prev => [newSession, ...prev]);
      setActiveSessionId(newSession.id);
      return;
    }

    if (result.result) {
      const parsed = parseExecutionResult(result.result);
      const newSession: TclExecutionSession = {
        id: `sid_${Date.now()}`,
        timestamp: new Date().toISOString(),
        script: scriptToRun,
        success: result.result.success,
        stdout: result.result.stdout,
        stderr: result.result.stderr,
        executionTime: result.result.executionTime,
        metadata: { exitCode: result.result.exitCode, timeout: result.timeoutTriggered },
        confidence: parsed.confidence,
        diagnostics: parsed,
        toolEnv: result.result.toolEnv
      };
      setSessions(prev => [newSession, ...prev]);
      setActiveSessionId(newSession.id);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <LiveSessionPanel />
      <div className="flex flex-col bg-slate-950 border border-slate-800 rounded-xl overflow-hidden mt-0">
        <div className="border-b border-slate-800 bg-slate-900/50 p-3 flex justify-between items-center">
          <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-cyan-400" />
          <h3 className="text-xs font-black tracking-widest text-slate-100 uppercase">Experimental / Unvalidated TCL</h3>
        </div>
        <div className="flex items-center gap-2">
          <button 
            onClick={() => setHistoryOpen(!historyOpen)}
            className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-lg text-[10px] transition-colors"
          >
            <History className="w-3 h-3" /> 
            History ({sessions.length})
          </button>
          <button 
            onClick={() => handleExecute()}
            disabled={isExecuting || !script.trim()}
            className="flex items-center gap-1.5 px-3 py-1 bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-500 text-slate-100 font-bold rounded-lg text-[10px] uppercase tracking-wider transition-colors disabled:cursor-not-allowed"
          >
            {isExecuting ? <Clock className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
            {isExecuting ? "Running..." : "Run Experiment"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2">
        <div className="flex flex-col border-r border-slate-800">
          <div className="p-2 border-b border-slate-800 bg-slate-950/50 text-[10px] text-slate-500 uppercase tracking-widest font-bold">Script Editor</div>
          <textarea
            value={script}
            onChange={e => setScript(e.target.value)}
            className="flex-1 w-full h-[250px] bg-transparent text-cyan-500 font-mono text-xs p-3 outline-none resize-none"
            spellCheck={false}
            placeholder="# Experimental TCL only — not a validated ChipScope action"
          />
        </div>
        <div className="flex flex-col relative bg-slate-950/20">
          <div className="p-2 border-b border-slate-800 bg-slate-950/50 text-[10px] text-slate-500 uppercase tracking-widest font-bold">Execution Result</div>
          
          {historyOpen ? (
            <div className="absolute inset-0 z-10 bg-slate-950/95 p-3 overflow-y-auto">
              <div className="flex items-center justify-between mb-3 border-b border-slate-800 pb-2">
                 <h4 className="text-xs text-slate-300 font-bold uppercase tracking-widest">Session History</h4>
                 <button onClick={() => setHistoryOpen(false)} className="text-slate-500 hover:text-slate-300"><ChevronDown className="w-4 h-4"/></button>
              </div>
              <div className="space-y-2">
                {sessions.length === 0 ? (
                  <div className="text-xs text-slate-600 italic">No execution history recorded.</div>
                ) : (
                  sessions.map((s, idx) => (
                    <div 
                      key={`${s.id}-${idx}`} 
                      onClick={() => { setActiveSessionId(s.id); setHistoryOpen(false); setScript(s.script); }}
                      className={cn(
                        "p-2 rounded border cursor-pointer hover:bg-slate-800 transition-colors",
                        s.id === activeSessionId ? "bg-slate-800 border-cyan-500/30" : "bg-slate-900 border-slate-800"
                      )}
                    >
                      <div className="flex justify-between items-center mb-1">
                        <span className="text-[10px] font-mono text-slate-400">{new Date(s.timestamp).toLocaleTimeString()}</span>
                        <div className="flex gap-2 items-center">
                          <button onClick={(e) => { e.stopPropagation(); handleExecute(s.script); }} className="text-cyan-400 hover:text-cyan-300" title="Replay Execution">
                            <Play className="w-3 h-3" />
                          </button>
                          {s.success ? <CheckCircle className="w-3 h-3 text-emerald-500"/> : <XCircle className="w-3 h-3 text-red-500"/>}
                        </div>
                      </div>
                      <div className="text-[10px] text-slate-500 uppercase px-1 py-0.5 bg-slate-950 rounded inline-block font-mono tracking-widest mt-1">
                         {s.executionTime}ms | {s.diagnostics.status} | {s.toolEnv?.toolType || "Generic TCL"}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {activeSession ? (
            <div className="flex-1 overflow-y-auto w-full p-0">
               <div className="p-3 border-b border-slate-800/50 bg-slate-900/20">
                 <div className="flex gap-2 items-center mb-2 flex-wrap">
                   <div className={cn(
                     "px-2 py-0.5 rounded text-[10px] font-bold font-mono tracking-widest uppercase border",
                     activeSession.success ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-red-500/10 border-red-500/30 text-red-400"
                   )}>
                     {activeSession.diagnostics.status}
                   </div>
                   <div className="text-[10px] text-slate-500 font-mono">
                     {activeSession.executionTime}ms
                   </div>
                   <div className="text-[10px] text-cyan-500 font-mono border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 rounded uppercase tracking-wider">
                     {activeSession.toolEnv?.toolType || "Generic TCL"}
                   </div>
                   {activeSession.toolEnv && activeSession.toolEnv.routedShell && (
                     <div className="text-[10px] text-slate-400 font-mono opacity-80" title="Routed Shell Command">
                       $ {activeSession.toolEnv.routedShell.replace(/\/tmp\/chipscope_.*?\.tcl/g, 'script.tcl')}
                     </div>
                   )}
                   {activeSession.metadata.timeout && (
                     <div className="px-2 py-0.5 rounded text-[10px] font-bold font-mono tracking-widest uppercase border bg-orange-500/10 border-orange-500/30 text-orange-400">
                       TIMEOUT
                     </div>
                   )}
                 </div>
                 
                 <div className="space-y-1 mt-3">
                   <Property label="Correlation" value={activeSession.confidence} alert={activeSession.confidence === "LOW"} />
                   <Property label="Errors" value={activeSession.diagnostics.errors.length} alert={activeSession.diagnostics.errors.length > 0} />
                   <Property label="Warnings" value={activeSession.diagnostics.warnings.length} alert={activeSession.diagnostics.warnings.length > 0} />
                 </div>
               </div>
               
               {activeSession.stderr && (
                 <div className="p-3 border-b border-red-900/30 bg-red-950/10">
                   <div className="text-[9px] font-bold text-red-500 uppercase tracking-widest mb-1 flex items-center gap-1"><AlertTriangle className="w-3 h-3"/> STDERR</div>
                   <pre className="text-[10px] font-mono whitespace-pre-wrap text-red-400">{activeSession.stderr}</pre>
                 </div>
               )}
               
               {activeSession.stdout && (
                 <div className="p-3">
                   <div className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">STDOUT</div>
                   <pre className="text-[10px] font-mono whitespace-pre-wrap text-slate-400 leading-relaxed">{activeSession.stdout}</pre>
                 </div>
               )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center opacity-30 px-6 text-center pb-6">
              <Terminal className="w-8 h-8 mb-3" />
              <p className="text-xs uppercase tracking-widest font-bold">Execution Engine Standby</p>
              <p className="text-[10px] font-mono mt-2">Enter TCL ECO logic and execute to record session history.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  </div>
  );
}
