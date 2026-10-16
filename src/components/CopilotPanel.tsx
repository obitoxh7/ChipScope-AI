import React, { useState, useEffect, useRef } from "react";
import { Send, Terminal, Play, Bot, User, Check, X, Loader2, Sparkles, AlertTriangle } from "lucide-react";
import { cn } from "../lib/utils";
import { liveSessionClient } from "../lib/sessionClient";
import { detectCopilotIntent, explainExecution, CopilotIntentResult } from "../lib/copilot";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface CopilotMessage {
  id: string;
  role: "user" | "copilot";
  content: string;
  intent?: CopilotIntentResult;
  executed?: boolean;
  explanation?: string;
  isExecuting?: boolean;
  executionStatus?: "SUCCESS" | "FAILED" | "PRE_EXECUTION_FAILURE";
}

interface CopilotPanelProps {
  currentMetrics?: any;
  fileContext?: any;
  externalRequest?: { id: string; query: string };
}

export function CopilotPanel({ currentMetrics, fileContext, externalRequest }: CopilotPanelProps) {
  const [messages, setMessages] = useState<CopilotMessage[]>([
    {
      id: "welcome",
      role: "copilot",
      content: "I am your EDA Copilot. How can I assist you with your design closure today?"
    }
  ]);
  const [input, setInput] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const processedRequestRef = useRef<string | null>(null);

  useEffect(() => {
    if (externalRequest && externalRequest.query && !isProcessing) {
      if (processedRequestRef.current === externalRequest.query) return;
      processedRequestRef.current = externalRequest.query;
      handleExternalRequest(externalRequest.query);
    }
  }, [externalRequest]);

  const handleExternalRequest = async (query: string) => {
    if (!query.trim() || isProcessing) return;
    
    const userMsg: CopilotMessage = {
      id: Math.random().toString(36).substring(7),
      role: "user",
      content: query.trim()
    };
    
    setMessages(prev => [...prev, userMsg]);
    setIsProcessing(true);

    try {
      const history = messages.map(m => ({
        role: m.role === "copilot" ? "assistant" : "user",
        parts: [{ text: m.content || m.intent?.actionPlan || "" }]
      }));
      
      const intent = await detectCopilotIntent(userMsg.content, history, currentMetrics, fileContext);
      
      setMessages(prev => [...prev, {
        id: Math.random().toString(36).substring(7),
        role: "copilot",
        content: intent.actionPlan,
        intent
      }]);
    } catch (e: any) {
      setMessages(prev => [...prev, {
        id: Math.random().toString(36).substring(7),
        role: "copilot",
        content: `Error: ${e.message || "Failed to process request."}`
      }]);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSend = async () => {
    if (!input.trim() || isProcessing) return;
    
    const query = input;
    setInput("");
    await handleExternalRequest(query);
  };

  const executeTcl = async (msgId: string, tcl: string, originalRequest: string, targetTool?: string) => {
    setMessages(prev => prev.map(m => m.id === msgId ? { ...m, isExecuting: true } : m));

    try {
      let errorType;
      let requiredToolName = targetTool === "pt_shell" ? "PrimeTime" : (targetTool === "innovus" ? "Innovus" : "Generic TCL");

      if (!liveSessionClient.session?.id) {
         errorType = "SESSION_MISSING";
      } else {
         const currentTool = liveSessionClient.session.toolType;
         // Check basic alignment
         if (targetTool === "pt_shell" && currentTool !== "PrimeTime") {
             errorType = "TOOL_MISSING";
         } else if (targetTool === "innovus" && currentTool !== "Innovus") {
             errorType = "TOOL_MISSING";
         }
      }

      if (errorType) {
         setMessages(prev => prev.map(m => m.id === msgId ? { ...m, isExecuting: false, executed: true, executionStatus: "PRE_EXECUTION_FAILURE" } : m));
         
         const explanation = await explainExecution(
           originalRequest,
           "",
           "",
           tcl,
           1,
           errorType,
           requiredToolName
         );

         setMessages(prev => [...prev, {
           id: Math.random().toString(36).substring(7),
           role: "copilot",
           content: explanation
         }]);
         return;
      }

      // Execute through the live session
      const result = await liveSessionClient.execute(tcl);
      
      // Update UI to show execution finished
      setMessages(prev => prev.map(m => m.id === msgId ? { ...m, isExecuting: false, executed: true, executionStatus: ((result as any).exitCode === 0 || (result as any).success) ? "SUCCESS" : "FAILED" } : m));
      
      // Get explanation
      const explanation = await explainExecution(
        originalRequest,
        result.stdout || "",
        result.stderr || "",
        tcl,
        result.exitCode || 0
      );

      setMessages(prev => [...prev, {
        id: Math.random().toString(36).substring(7),
        role: "copilot",
        content: explanation
      }]);
      
    } catch (e: any) {
      setMessages(prev => prev.map(m => m.id === msgId ? { ...m, isExecuting: false } : m));
      setMessages(prev => [...prev, {
        id: Math.random().toString(36).substring(7),
        role: "copilot",
        content: `Execution failed: ${e.message}`
      }]);
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-950 border-l border-slate-800">
      <div className="p-3 border-b border-slate-800 flex items-center justify-between bg-slate-900/50">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-cyan-400" />
          <h3 className="text-xs font-black tracking-widest text-slate-100 uppercase">EDA Copilot</h3>
        </div>
        {(currentMetrics || fileContext) && (
          <div className="flex items-center gap-1.5 px-2 py-0.5 mt-0.5 rounded bg-cyan-900/30 border border-cyan-800/50">
            <div className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
            <span className="text-[9px] uppercase font-bold tracking-wider text-cyan-400">Context Active</span>
          </div>
        )}
      </div>
      
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((msg, idx) => (
          <div key={`${msg.id}-${idx}`} className={cn("flex gap-3", msg.role === "user" ? "flex-row-reverse" : "flex-row")}>
            <div className={cn(
              "w-6 h-6 rounded-full flex items-center justify-center shrink-0",
              msg.role === "user" ? "bg-cyan-900/50 text-cyan-400" : "bg-purple-900/50 text-purple-400"
            )}>
              {msg.role === "user" ? <User className="w-3 h-3" /> : <Bot className="w-3 h-3" />}
            </div>
            
            <div className={cn(
              "flex flex-col max-w-[85%]",
              msg.role === "user" ? "items-end" : "items-start"
            )}>
              <div className={cn(
                "px-3 py-2 rounded-lg text-sm",
                msg.role === "user" ? "bg-cyan-900/30 text-cyan-50 border border-cyan-800/30" : "bg-slate-900 border border-slate-800 text-slate-200"
              )}>
                 <MarkdownRenderer content={msg.content} />
              </div>

              {msg.intent?.generatedTcl && !msg.executed && (
                <div className="mt-2 w-full bg-slate-900 border border-slate-700/50 rounded overflow-hidden">
                  <div className="bg-slate-800 px-2 py-1 flex items-center justify-between">
                    <span className="text-[10px] uppercase font-bold tracking-widest text-slate-400">Experimental / Unvalidated TCL</span>
                  </div>
                  <div className="p-2 bg-slate-950">
                     <pre className="text-[10px] font-mono text-cyan-400 whitespace-pre-wrap">{msg.intent.generatedTcl}</pre>
                  </div>
                  <div className="p-2 border-t border-slate-800 flex justify-end gap-2">
                     <button
                       disabled={msg.isExecuting}
                       onClick={() => executeTcl(msg.id, msg.intent!.generatedTcl, messages[idx-1]?.content || "", msg.intent!.targetTool)}
                       className="flex items-center gap-1.5 px-3 py-1 bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-500 text-cyan-50 text-[10px] uppercase font-bold tracking-wider rounded transition-colors"
                     >
                       {msg.isExecuting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                       {msg.isExecuting ? "Running..." : "Run Experiment"}
                     </button>
                  </div>
                </div>
              )}
              {msg.executed && (
                 <div className={cn("mt-1 flex items-center gap-1 text-[10px] font-mono", 
                   msg.executionStatus === "SUCCESS" ? "text-emerald-500" : 
                   msg.executionStatus === "FAILED" ? "text-rose-500" :
                   "text-amber-500"
                 )}>
                    {msg.executionStatus === "SUCCESS" ? <Check className="w-3 h-3" /> : 
                     msg.executionStatus === "FAILED" ? <X className="w-3 h-3" /> :
                     <AlertTriangle className="w-3 h-3" />
                    } 
                    {msg.executionStatus === "SUCCESS" ? "Experimental result — not validated" :
                     msg.executionStatus === "FAILED" ? "Execution Failed" :
                     "Execution Skipped"
                    }
                 </div>
              )}
            </div>
          </div>
        ))}
        {isProcessing && (
          <div className="flex gap-3">
             <div className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 bg-purple-900/50 text-purple-400">
                <Bot className="w-3 h-3" />
             </div>
             <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 text-sm">
                <Loader2 className="w-3 h-3 animate-spin" /> Thinking...
             </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="p-3 bg-slate-900/50 border-t border-slate-800">
        <div className="flex bg-slate-950 border border-slate-700 rounded-lg overflow-hidden focus-within:border-cyan-500/50 transition-colors">
          <input 
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSend()}
            placeholder="Ask Copilot (e.g. 'Run timing update')"
            className="flex-1 bg-transparent px-3 py-2 text-sm text-slate-200 outline-none placeholder:text-slate-600"
          />
          <button 
            onClick={handleSend}
            disabled={!input.trim() || isProcessing}
            className="px-3 flex items-center justify-center text-slate-500 hover:text-cyan-400 disabled:opacity-50 transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
