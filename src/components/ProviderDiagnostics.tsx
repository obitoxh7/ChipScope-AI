import React, { useEffect, useState } from "react";
import { Activity, Server, AlertCircle, CheckCircle2, RotateCcw, ShieldAlert, Zap } from "lucide-react";
import { cn } from "../lib/utils";
import { apiFetch } from "../lib/apiClient";

export function ProviderDiagnostics() {
    const [health, setHealth] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchDiagnostics = async () => {
        try {
            const res = await apiFetch("/api/diagnostics/providers");
            if (!res.ok) throw new Error(`Provider diagnostics unavailable (${res.status})`);
            if (res.ok) {
                const data = await res.json();
                setHealth(data);
                setError(null);
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : "Provider diagnostics unavailable");
            setHealth(null);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchDiagnostics();
        const interval = setInterval(fetchDiagnostics, 5000);
        return () => clearInterval(interval);
    }, []);

    if (loading && !health) {
        return (
            <div className="flex-1 p-8 flex flex-col items-center justify-center">
                <div className="w-6 h-6 border-2 border-slate-700 border-t-cyan-400 rounded-full animate-spin mb-4" />
                <p className="text-slate-400 font-mono text-xs uppercase">Loading diagnostics...</p>
            </div>
        );
    }

    return (
        <div className="flex-1 p-8 overflow-y-auto custom-scrollbar">
            <div className="max-w-4xl mx-auto">
                {error && <p role="alert" className="p-4 text-amber-300">{error}</p>}
                <div className="mb-8 flex items-center justify-between">
                    <div>
                        <h2 className="text-2xl font-black text-slate-100 flex items-center gap-3 tracking-tight">
                            <Activity className="w-6 h-6 text-cyan-400" />
                            PROVIDER DIAGNOSTICS
                        </h2>
                        <p className="text-sm text-slate-500 mt-1 font-mono">Real-time health status of AI infrastructure</p>
                    </div>
                    <button 
                        onClick={fetchDiagnostics}
                        className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-cyan-500/50 text-cyan-400 font-mono text-xs font-bold transition-all"
                    >
                        REFRESH
                    </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {health && Object.entries(health).map(([name, status]: [string, any]) => (
                        <div key={name} className="p-6 rounded-[24px] bg-slate-900/50 border border-slate-800/80 relative overflow-hidden group">
                            {status.status === "READY" && (
                                <div className="absolute top-0 right-0 w-32 h-32 bg-emerald-500/5 rounded-full -mr-16 -mt-16 blur-2xl group-hover:bg-emerald-500/10 transition-colors" />
                            )}
                            {status.status === "RATE_LIMITED" && (
                                <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/5 rounded-full -mr-16 -mt-16 blur-2xl group-hover:bg-amber-500/10 transition-colors" />
                            )}
                            {(status.status === "NETWORK_DOWN" || status.status === "INVALID_CONFIGURATION") && (
                                <div className="absolute top-0 right-0 w-32 h-32 bg-red-500/5 rounded-full -mr-16 -mt-16 blur-2xl group-hover:bg-red-500/10 transition-colors" />
                            )}

                            <div className="flex items-center justify-between mb-6">
                                <h3 className="text-lg font-black text-slate-200 capitalize flex items-center gap-2">
                                    <Server className="w-4 h-4 text-slate-500" />
                                    {name}
                                </h3>
                                <div className={cn(
                                    "px-3 py-1 rounded-full text-[10px] font-black font-mono border tracking-widest uppercase flex items-center gap-1.5",
                                    status.status === "READY" ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" :
                                    status.status === "RATE_LIMITED" ? "bg-amber-500/10 text-amber-400 border-amber-500/20" :
                                    "bg-red-500/10 text-red-400 border-red-500/20"
                                )}>
                                    {status.status === "READY" ? <CheckCircle2 className="w-3 h-3" /> :
                                     status.status === "RATE_LIMITED" ? <RotateCcw className="w-3 h-3" /> :
                                     <ShieldAlert className="w-3 h-3" />
                                    }
                                    {status.status.replace("_", " ")}
                                </div>
                            </div>

                            <div className="space-y-4">
                                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-950/50 border border-slate-800">
                                    <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">API Key Loaded</span>
                                    <span className={cn("text-xs font-mono font-black", status.apiKeyLoaded ? "text-emerald-400" : "text-red-400")}>
                                        {status.apiKeyLoaded ? "YES" : "NO"}
                                    </span>
                                </div>
                                
                                {status.baseUrl && (
                                    <div className="flex items-center justify-between p-3 rounded-xl bg-slate-950/50 border border-slate-800">
                                        <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Base URL</span>
                                        <span className="text-[10px] font-mono text-slate-300 truncate max-w-[200px]" title={status.baseUrl}>
                                            {status.baseUrl}
                                        </span>
                                    </div>
                                )}

                                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-950/50 border border-slate-800">
                                    <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Failed Attempts</span>
                                    <span className={cn("text-xs font-mono font-black", status.errors > 0 ? "text-amber-400" : "text-slate-400")}>
                                        {status.errors}
                                    </span>
                                </div>

                                {status.lastError && (
                                    <div className="p-3 rounded-xl bg-red-950/20 border border-red-900/30">
                                        <div className="flex items-center gap-2 mb-1.5">
                                            <AlertCircle className="w-3 h-3 text-red-400" />
                                            <span className="text-[10px] uppercase font-bold text-red-400 tracking-wider">Last Error</span>
                                        </div>
                                        <p className="text-xs text-red-200/80 font-mono break-words leading-relaxed">{status.lastError}</p>
                                    </div>
                                )}

                                {status.nextRetrySeconds && status.lastErrorTime && (
                                    <div className="flex items-center justify-between p-3 rounded-xl bg-amber-950/20 border border-amber-900/30">
                                        <span className="text-[10px] uppercase font-bold text-amber-500/80 tracking-wider flex items-center gap-1.5">
                                            <Zap className="w-3 h-3" />
                                            Next Retry Window
                                        </span>
                                        <span className="text-xs font-mono font-black text-amber-400">
                                            In {Math.max(0, Math.ceil((status.lastErrorTime + status.nextRetrySeconds * 1000 - Date.now()) / 1000))}s
                                        </span>
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
