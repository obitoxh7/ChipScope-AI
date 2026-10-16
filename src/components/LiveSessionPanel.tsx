import React, { useState, useEffect } from "react";
import { liveSessionClient, SessionInfo, SessionState } from "../lib/sessionClient";
import { Terminal, Copy, LogOut, CheckCircle, AlertTriangle, Loader2 } from "lucide-react";
import { cn } from "../lib/utils";

export function LiveSessionPanel() {
  const [session, setSession] = useState<SessionInfo | null>(liveSessionClient.session);
  const [logs, setLogs] = useState<string>(liveSessionClient.logs);
  const [selectedTool, setSelectedTool] = useState("Generic TCL");
  const logsEndRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub = liveSessionClient.subscribe((sess, logChunk) => {
      setSession(sess ? { ...sess } : null);
      if (sess && sess.status === "DISCONNECTED") {
        setLogs("");
      } else {
        setLogs(liveSessionClient.logs);
      }
    });
    return () => { unsub(); };
  }, []);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  const handleConnect = async () => {
    await liveSessionClient.connect(selectedTool);
  };

  const handleDisconnect = async () => {
    await liveSessionClient.disconnect();
  };

  return (
    <div className="flex flex-col bg-slate-950 border border-slate-800 rounded-xl overflow-hidden mt-4">
      <div className="border-b border-slate-800 bg-slate-900/50 p-3 flex justify-between items-center gap-4">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-emerald-400" />
          <h3 className="text-xs font-black tracking-widest text-slate-100 uppercase">Live EDA Session</h3>
        </div>

        <div className="flex gap-2 items-center">
          <select 
            value={selectedTool}
            onChange={(e) => setSelectedTool(e.target.value)}
            disabled={session?.status === "CONNECTED" || session?.status === "CONNECTING" || session?.status === "RUNNING"}
            className="bg-slate-950 border border-slate-700 text-slate-300 text-xs px-2 py-1 rounded"
          >
            <option value="Generic TCL">Generic TCL</option>
            <option value="Innovus">Cadence Innovus</option>
            <option value="Tempus">Cadence Tempus</option>
            <option value="PrimeTime">Synopsys PrimeTime</option>
          </select>
          
          {(!session || session.status === "DISCONNECTED") && (
            <button 
              onClick={handleConnect}
              className="bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] uppercase font-bold tracking-wider px-3 py-1 rounded transition-colors"
            >
              Connect
            </button>
          )}

          {session && (session.status === "CONNECTED" || session.status === "RUNNING") && (
             <button 
               onClick={handleDisconnect}
               className="bg-red-900 hover:bg-red-800 text-white text-[10px] uppercase font-bold tracking-wider px-3 py-1 rounded transition-colors flex items-center gap-1"
             >
               <LogOut className="w-3 h-3" /> Disconnect
             </button>
          )}
        </div>
      </div>

      <div className="p-3 border-b border-slate-800 flex justify-between items-center bg-slate-900/20">
         <div className="flex items-center gap-4">
            <div className="text-xs font-mono">
               <span className="text-slate-500">STATUS: </span>
               {session?.status === "CONNECTING" && <span className="text-amber-400">CONNECTING...</span>}
               {session?.status === "CONNECTED" && <span className="text-emerald-400 flex items-center gap-1 inline-flex"><CheckCircle className="w-3 h-3" /> CONNECTED</span>}
               {session?.status === "RUNNING" && <span className="text-cyan-400 flex items-center gap-1 inline-flex"><Loader2 className="w-3 h-3 animate-spin"/> RUNNING...</span>}
               {(!session || session?.status === "DISCONNECTED") && <span className="text-slate-500">DISCONNECTED</span>}
            </div>

            {session?.routedShell && (
               <div className="text-[10px] font-mono bg-slate-900 border border-slate-800 px-2 py-0.5 rounded text-slate-400">
                 $ {session.routedShell}
               </div>
            )}
         </div>

         {session?.toolAvailable === false && (
             <div className="flex items-center gap-1 text-red-400 text-[10px] uppercase tracking-wider font-bold">
               <AlertTriangle className="w-3 h-3" />
               Tool Missing: {session.missingTool}
             </div>
         )}
      </div>

      {session && session.status !== "DISCONNECTED" && (
         <div className="bg-slate-950 p-2 overflow-y-auto max-h-[300px] font-mono text-[10px] text-slate-300 relative border-b border-slate-800">
           <pre className="whitespace-pre-wrap">{logs.length > 0 ? logs : "Awaiting logs..."}</pre>
           <div ref={logsEndRef} />
         </div>
      )}
    </div>
  );
}
