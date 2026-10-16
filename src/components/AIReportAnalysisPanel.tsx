import React, { useState, useEffect, useRef } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle,
  BrainCircuit,
  Zap,
  ShieldAlert,
  Cpu,
  Network,
  ArrowRight,
  TrendingUp,
} from "lucide-react";
import { cn } from "../lib/utils";
import { apiFetch, hasExternalAIConsent } from "../lib/apiClient";

// Global cache for AI analysis to persist across navigation
const globalAICache: Record<string, AIAnalysisResult> = {};
let lastSuccessfulAnalysis: AIAnalysisResult | null = null;

export const resetAICache = () => {
  Object.keys(globalAICache).forEach((k) => delete globalAICache[k]);
  lastSuccessfulAnalysis = null;
};

export interface AIAnalysisResult {
  healthScore: number;
  readiness: "Ready" | "Marginal" | "Not Ready";
  confidenceScore: number;
  executiveSummary: string;
  correlationSummary?: string;
  crossReportCorrelation?: {
    engineeringEvidence?: string[];
    reportRelationships?: string[];
    correlatedRootCauses?: string[];
    missingReports?: string[];
    dataConfidence?: string;
    reportDependencyGraph?: string[];
    signoffBlockers?: string[];
  };
  signoffReadiness?: {
    score: number;
    classification: "Ready" | "Nearly Ready" | "Needs Optimization" | "Not Ready" | "Critical";
    criticalBlockers: string[];
    engineeringWarnings: string[];
    healthyMetrics: string[];
    optimizationPriorities: string[];
    estimatedEffort: string;
    explanation: string;
    dataConfidence: string;
  };
  engineeringKnowledgeGraph?: {
    nodes: Array<{
      id: string;
      label: string;
      type: "Metric" | "Domain" | "Effect" | "RootCause" | "Signoff";
      domain?: string;
      criticality?: "Critical" | "High" | "Medium" | "Low";
      description?: string;
    }>;
    edges: Array<{
      source: string;
      target: string;
      relationship: string;
      engineeringExplanation?: string;
      supportingReports?: string[];
      supportingMetrics?: string[];
      confidence?: "High" | "Medium" | "Low";
      evidenceReferences?: string[];
      conflictingEvidence?: string;
      missingReportsToImproveConfidence?: string[];
    }>;
    graphIntelligence?: {
      criticalNodes?: string[];
      mostInfluentialNodes?: string[];
      bottleneckRelationships?: string[];
      highRiskDomains?: string[];
      rootCausePaths?: string[][];
    };
    fallbackMessage?: string;
  };
  predictionEngine?: {
    overallPrediction: string;
    probabilityOfSuccess: number;
    primaryFutureRisk: string;
    predictedFailureSequence: string[];
    optimizationImpactForecast: {
      highestPriorityOptimization: string;
      expectedImprovement: string;
    };
    predictionConfidence: "Low" | "Medium" | "High";
    evidenceUsed: string[];
    assumptions: string[];
    missingInformation: string[];
  };
  severity: {
    timing: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    ir: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    drc: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    congestion: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  };
  recommendations: Array<{
    issue: string;
    evidence: string;
    rootCause: string;
    causeAndEffectReasoning: string;
    confidenceScoreLevel: "Low" | "Medium" | "High";
    confidenceReasoning: string;
    impactAssessment: string;
    recommendedFixOrder: number;
    expectedImprovement: string;
    engineeringRisks: string;
    verificationSteps: string;
    priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    tclEcoSuggestion?: string;
  }>;
  recommendedActionSequence: Array<{
    step: number;
    action: string;
    rationale: string;
  }>;
}

interface AIReportAnalysisPanelProps {
  metrics: any;
  fileContext: any;
  parsedReports?: any[];
  designSnapshot?: any;
  onAnalysisComplete?: (analysis: AIAnalysisResult) => void;
  mode?: "executive" | "detailed";
}

export function AIReportAnalysisPanel({
  metrics,
  fileContext,
  parsedReports,
  designSnapshot,
  onAnalysisComplete,
  mode = "detailed",
}: AIReportAnalysisPanelProps) {
  const [analysisState, setAnalysis] = useState<AIAnalysisResult | null>(null);

  const analysis = React.useMemo(() => {
    if (!analysisState) return null;
    if (!designSnapshot) return analysisState;
    return {
      ...analysisState,
      confidenceScore: designSnapshot.confidenceScore,
      healthScore: designSnapshot.metrics.health_score,
      crossReportCorrelation: {
        ...(analysisState.crossReportCorrelation || {}),
        reportRelationships: designSnapshot.correlations.map((c: any) => c.relationship),
        correlatedRootCauses: designSnapshot.rootCauses.filter((r: any) => !r.title.includes('Dynamic')).map((r: any) => r.title),
        dataConfidence: `Synchronized with Core Scoring Engine (Confidence: ${designSnapshot.confidenceScore}%)`,
      }
    };
  }, [analysisState, designSnapshot]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);

  const [loadingMsg, setLoadingMsg] = useState("Analyzing Design Space...");
  const currentCacheKey = useRef<string | null>(null);
  const externalAIConsent = hasExternalAIConsent();

  useEffect(() => {
    if (!externalAIConsent) {
      setAnalysis(null); setError(null); setLoading(false);
      setUnavailable('External AI is not requested: no consent for this tab. Deterministic analysis remains available in Engineering Evidence.');
      return;
    }
    setUnavailable(null);
    if (!fileContext || !metrics) {
      setAnalysis(null);
      return;
    }

    // Exact input identity prevents same-length reports from reusing another run's analysis.
    const cacheKey = JSON.stringify([fileContext, metrics, parsedReports]);
    const requestId = crypto.randomUUID();

    let isMounted = true;
    const abortController = new AbortController();

    const analyzeReport = async () => {
      // Check local policy before any report-bearing request or cached AI view.
      try {
        const policy = await apiFetch('/api/health', { signal: abortController.signal });
        if (!policy.ok) throw new Error('AI policy unavailable');
        const health = await policy.json();
        if (health.externalAI !== true) {
          if (isMounted) { setAnalysis(null); setLoading(false); setError(null); setUnavailable('External AI is disabled by server policy. Deterministic analysis remains available in Engineering Evidence.'); }
          return;
        }
      } catch (err) {
        if (isMounted) { setAnalysis(null); setLoading(false); setError('AI policy check failed. No report was sent; deterministic Engineering Evidence remains available.'); }
        return;
      }
      if (globalAICache[cacheKey]) {
        if (isMounted) {
          setAnalysis(globalAICache[cacheKey]);
          lastSuccessfulAnalysis = globalAICache[cacheKey];
          setLoading(false);
        }
        return;
      }

      if (isMounted) setAnalysis(null);

      if (isMounted) {
        setLoading(true);
        setError(null);
        setLoadingMsg("Analyzing Design Space...");
      }

      try {
        const res = await apiFetch("/api/copilot/analyze-report", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Request-Id": requestId,
          },
          
          body: JSON.stringify({
            metrics,
            fileContext,
            parsedReports: parsedReports?.map((r: any) => ({
              id: r.id,
              fileName: r.fileName,
              type: r.type,
              metrics: r.metrics
            }))
          }),

          signal: abortController.signal,
        });

        const text = await res.text();
        let data;
        try {
          data = text ? JSON.parse(text) : {};
        } catch (e) {
          throw new Error(`Invalid JSON response: ${text.substring(0, 50)}`);
        }
        
        if (!res.ok || data?.providerUnavailable) {
          throw new Error(data?.error || `HTTP error! status: ${res.status}`);
        }

        if (data && Number.isFinite(data.healthScore) && typeof data.executiveSummary === "string" && Array.isArray(data.recommendations) && Array.isArray(data.recommendedActionSequence) && data.severity) {
          if (isMounted) {
            setAnalysis(data);
            setError(null); // Clear any stale error when success happens
            Object.keys(globalAICache).forEach(key => delete globalAICache[key]);
            globalAICache[cacheKey] = data;
            lastSuccessfulAnalysis = data;
            if (onAnalysisComplete) onAnalysisComplete(data);
          }
        } else {
          throw new Error("Invalid response format");
        }
      } catch (err: any) {
        if (err.name === "AbortError" || !isMounted) {
          return;
        }
        const isRateLimit =
          err.message?.includes("429") || err.message?.includes("Quota");
        setError(
          isRateLimit
            ? "Cloud AI unavailable: Rate limit or quota exhausted."
            : `Failed to analyze report: ${err.message}`,
        );
        currentCacheKey.current = null;
      } finally {
        if (isMounted && !abortController.signal.aborted) {
          setLoading(false);
        }
      }
    };

    analyzeReport();

    return () => {
      isMounted = false;
      abortController.abort();
    };
  }, [fileContext, metrics, parsedReports, externalAIConsent]);

  if (!fileContext) return null;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg mt-4 mb-4">
      <div className="p-3 border-b border-slate-800 bg-slate-900/50 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BrainCircuit className="w-5 h-5 text-purple-400" />
          <div>
            <h3 className="text-sm font-black tracking-widest text-slate-100 uppercase flex items-center gap-2">
              AI Report Intelligence
              {loading && analysis && (
                <div
                  className="w-3 h-3 border-2 border-slate-700 border-t-cyan-400 rounded-full animate-spin"
                  title={loadingMsg}
                />
              )}
            </h3>
            <p className="text-xs text-amber-300">AI interpretation and heuristic estimates. Review source evidence; this is not signoff validation.</p>
            {(!loading || analysis) && analysis && (
              <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                GENERATED: {new Date().toISOString()}
              </p>
            )}
          </div>
        </div>
        {analysis && (
          <div className="flex items-center gap-3">
            <div className="flex items-baseline gap-1 text-slate-300">
              <span className="text-xs uppercase font-bold tracking-wider opacity-60">
                Confidence:
              </span>
              <span
                className={cn(
                  "text-lg font-black font-mono",
                  analysis.confidenceScore >= 80
                    ? "text-cyan-400"
                    : analysis.confidenceScore >= 50
                      ? "text-amber-400"
                      : "text-rose-400",
                )}
              >
                {analysis.confidenceScore}%
              </span>
            </div>
            <div className="flex items-baseline gap-1 text-slate-300">
              <span className="text-xs uppercase font-bold tracking-wider opacity-60">
                Score:
              </span>
              <span
                className={cn(
                  "text-lg font-black font-mono",
                  analysis.healthScore >= 90
                    ? "text-emerald-400"
                    : analysis.healthScore >= 60
                      ? "text-amber-400"
                      : "text-rose-400",
                )}
              >
                {analysis.healthScore}
              </span>
            </div>
            <div
              className={cn(
                "px-2 py-1 rounded text-[10px] font-bold uppercase tracking-wider",
                analysis.readiness === "Ready"
                  ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                  : analysis.readiness === "Marginal"
                    ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                    : "bg-rose-500/20 text-rose-400 border border-rose-500/30",
              )}
            >
              {analysis.readiness}
            </div>
          </div>
        )}
      </div>

      <div className="p-4">
        {unavailable ? (
          <p role="status" className="text-sm text-slate-300">{unavailable}</p>
        ) : loading && !analysis ? (
          <div className="flex flex-col items-center justify-center p-8 text-slate-400 space-y-4">
            <div className="w-10 h-10 border-4 border-slate-800 border-t-purple-500 rounded-full animate-spin" />
            <p className="text-xs uppercase font-bold tracking-widest animate-pulse text-center leading-relaxed">
              {loadingMsg}
            </p>
          </div>
        ) : error && !analysis ? (
          <div className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-lg flex items-center gap-3 text-rose-400">
            <ShieldAlert className="w-5 h-5 flex-shrink-0" />
            <p className="text-sm">{error}</p>
          </div>
        ) : analysis ? (
          <div className="space-y-6">
            <div className="space-y-4">
              <div className="space-y-2">
                <h4 className="text-[10px] uppercase font-bold tracking-widest text-slate-500">
                  Executive Summary
                </h4>
                <p className="text-sm text-slate-300 leading-relaxed bg-slate-950/50 p-3 rounded-lg border border-slate-800/50">
                  {analysis.executiveSummary}
                </p>
              </div>
              
              {mode === "detailed" && analysis.correlationSummary && (
                <div className="space-y-2">
                  <h4 className="text-[10px] uppercase font-bold tracking-widest text-cyan-500/80 flex items-center gap-1.5">
                    <Activity className="w-3 h-3 text-cyan-500" /> Cross-Domain
                    Correlation
                  </h4>
                  <p className="text-xs text-slate-400 leading-relaxed bg-cyan-950/20 p-3 rounded-lg border border-cyan-900/30">
                    {analysis.correlationSummary}
                  </p>
                </div>
              )}

              {mode === "detailed" && (analysis.crossReportCorrelation ? (
                <div className="space-y-3 pt-2">
                  <h4 className="text-[10px] uppercase font-bold tracking-widest text-purple-400 flex items-center gap-2">
                    <BrainCircuit className="w-3 h-3" /> Cross-Report Correlation
                  </h4>
                  <div className="bg-purple-950/20 border border-purple-900/30 rounded-lg p-4 space-y-4">
                    {analysis.crossReportCorrelation.missingReports?.length > 0 && (
                      <div>
                         <p className="text-[10px] uppercase font-bold tracking-widest text-rose-400 mb-1">Missing Reports</p>
                         <ul className="list-disc pl-4 text-xs text-rose-300/80 space-y-1">
                           {analysis.crossReportCorrelation.missingReports?.map((r: string, i: number) => (
                             <li key={i}>{r}</li>
                           ))}
                         </ul>
                      </div>
                    )}
                    {analysis.crossReportCorrelation.signoffBlockers?.length > 0 && (
                      <div>
                         <p className="text-[10px] uppercase font-bold tracking-widest text-amber-400 mb-1">Signoff Blockers</p>
                         <ul className="list-disc pl-4 text-xs text-amber-300/80 space-y-1">
                           {analysis.crossReportCorrelation.signoffBlockers?.map((b: string, i: number) => (
                             <li key={i}>{b}</li>
                           ))}
                         </ul>
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                         <p className="text-[10px] uppercase font-bold tracking-widest text-slate-400 mb-1">Engineering Evidence</p>
                         <ul className="list-disc pl-4 text-xs text-slate-300 space-y-1">
                           {analysis.crossReportCorrelation.engineeringEvidence?.map((e: string, i: number) => (
                             <li key={i}>{e}</li>
                           ))}
                         </ul>
                      </div>
                      <div>
                         <p className="text-[10px] uppercase font-bold tracking-widest text-slate-400 mb-1">Report Relationships</p>
                         <ul className="list-disc pl-4 text-xs text-slate-300 space-y-1">
                           {analysis.crossReportCorrelation.reportRelationships?.map((r: string, i: number) => (
                             <li key={i}>{r}</li>
                           ))}
                         </ul>
                      </div>
                      <div>
                         <p className="text-[10px] uppercase font-bold tracking-widest text-slate-400 mb-1">Correlated Root Causes</p>
                         <ul className="list-disc pl-4 text-xs text-slate-300 space-y-1">
                           {analysis.crossReportCorrelation.correlatedRootCauses?.map((c: string, i: number) => (
                             <li key={i}>{c}</li>
                           ))}
                         </ul>
                      </div>
                      <div>
                         <p className="text-[10px] uppercase font-bold tracking-widest text-slate-400 mb-1">Report Dependency Graph</p>
                         <ul className="list-disc pl-4 text-xs text-slate-300 space-y-1">
                           {analysis.crossReportCorrelation.reportDependencyGraph?.map((d: string, i: number) => (
                             <li key={i}>{d}</li>
                           ))}
                         </ul>
                      </div>
                    </div>
                    {analysis.crossReportCorrelation.dataConfidence && (
                      <div>
                         <p className="text-[10px] uppercase font-bold tracking-widest text-slate-400 mb-1">Data Confidence Assessment</p>
                         <p className="text-xs text-slate-300 bg-slate-900/50 p-2 rounded">{analysis.crossReportCorrelation.dataConfidence}</p>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3 pt-2">
                  <h4 className="text-[10px] uppercase font-bold tracking-widest text-purple-400 flex items-center gap-2">
                    <BrainCircuit className="w-3 h-3" /> Cross-Report Correlation
                  </h4>
                  <div className="bg-purple-950/20 border border-purple-900/30 rounded-lg p-4 text-center">
                    <p className="text-xs text-slate-400">Data not available</p>
                  </div>
                </div>
              ))}

              {analysis.signoffReadiness ? (
                <div className="space-y-3 pt-2">
                  <h4 className="text-[10px] uppercase font-bold tracking-widest text-emerald-400 flex items-center gap-2">
                    <CheckCircle className="w-3 h-3" /> Signoff Readiness Assessment
                  </h4>
                  <div className="bg-emerald-950/20 border border-emerald-900/30 rounded-lg p-4 space-y-4">
                    <div className="flex items-center justify-between border-b border-emerald-900/30 pb-3">
                      <div>
                        <p className="text-[10px] uppercase font-bold tracking-widest text-emerald-400 mb-1">Overall Assessment</p>
                        <p className="text-sm font-bold text-slate-200">{analysis.signoffReadiness.classification || "Data not available"}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] uppercase font-bold tracking-widest text-emerald-400 mb-1">Readiness Score</p>
                        <p className="text-xl font-black font-mono text-emerald-400">{analysis.signoffReadiness.score !== undefined ? `${analysis.signoffReadiness.score}%` : "Data not available"}</p>
                      </div>
                    </div>
                    
                    <p className="text-xs text-slate-300 bg-slate-900/50 p-3 rounded leading-relaxed border border-slate-800/50">
                      {analysis.signoffReadiness.explanation || "Data not available"}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {analysis.signoffReadiness.criticalBlockers?.length > 0 && (
                        <div>
                           <p className="text-[10px] uppercase font-bold tracking-widest text-rose-400 mb-1 flex items-center gap-1">
                             <ShieldAlert className="w-3 h-3" /> Critical Blockers
                           </p>
                           <ul className="list-disc pl-4 text-xs text-rose-300/90 space-y-1">
                             {analysis.signoffReadiness.criticalBlockers?.map((b: string, i: number) => (
                               <li key={i}>{b}</li>
                             ))}
                           </ul>
                        </div>
                      )}
                      
                      {analysis.signoffReadiness.engineeringWarnings?.length > 0 && (
                        <div>
                           <p className="text-[10px] uppercase font-bold tracking-widest text-amber-400 mb-1 flex items-center gap-1">
                             <AlertTriangle className="w-3 h-3" /> Engineering Warnings
                           </p>
                           <ul className="list-disc pl-4 text-xs text-amber-300/90 space-y-1">
                             {analysis.signoffReadiness.engineeringWarnings?.map((w: string, i: number) => (
                               <li key={i}>{w}</li>
                             ))}
                           </ul>
                        </div>
                      )}

                      {analysis.signoffReadiness.healthyMetrics?.length > 0 && (
                        <div>
                           <p className="text-[10px] uppercase font-bold tracking-widest text-emerald-500 mb-1 flex items-center gap-1">
                             <CheckCircle className="w-3 h-3" /> Healthy Metrics
                           </p>
                           <ul className="list-disc pl-4 text-xs text-emerald-400/90 space-y-1">
                             {analysis.signoffReadiness.healthyMetrics?.map((m: string, i: number) => (
                               <li key={i}>{m}</li>
                             ))}
                           </ul>
                        </div>
                      )}

                      {analysis.signoffReadiness.optimizationPriorities?.length > 0 && (
                        <div>
                           <p className="text-[10px] uppercase font-bold tracking-widest text-cyan-400 mb-1 flex items-center gap-1">
                             <Zap className="w-3 h-3" /> Optimization Priorities
                           </p>
                           <ul className="list-decimal pl-4 text-xs text-cyan-300/90 space-y-1">
                             {analysis.signoffReadiness.optimizationPriorities?.map((p: string, i: number) => (
                               <li key={i}>{p}</li>
                             ))}
                           </ul>
                        </div>
                      )}
                    </div>
                    
                    <div className="flex flex-col md:flex-row gap-4 pt-3 border-t border-emerald-900/30">
                      {analysis.signoffReadiness.estimatedEffort && (
                        <div className="flex-1">
                           <p className="text-[10px] uppercase font-bold tracking-widest text-slate-400 mb-1">Estimated Effort</p>
                           <p className="text-xs text-slate-300">{analysis.signoffReadiness.estimatedEffort}</p>
                        </div>
                      )}
                      {analysis.signoffReadiness.dataConfidence && (
                        <div className="flex-1">
                           <p className="text-[10px] uppercase font-bold tracking-widest text-slate-400 mb-1">Data Confidence Assessment</p>
                           <p className="text-xs text-slate-300">{analysis.signoffReadiness.dataConfidence}</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 pt-2">
                  <h4 className="text-[10px] uppercase font-bold tracking-widest text-emerald-400 flex items-center gap-2">
                    <CheckCircle className="w-3 h-3" /> Signoff Readiness Assessment
                  </h4>
                  <div className="bg-emerald-950/20 border border-emerald-900/30 rounded-lg p-4 text-center">
                    <p className="text-xs text-slate-400">Data not available</p>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-4 gap-4">
              {(["timing", "ir", "drc", "congestion"] as const).map((cat) => (
                <div
                  key={cat}
                  className="bg-slate-950/80 border border-slate-800 p-3 rounded-lg flex flex-col items-center text-center gap-1"
                >
                  <span className="text-[10px] uppercase font-bold tracking-widest text-slate-400">
                    {cat}
                  </span>
                  <span
                    className={cn(
                      "text-sm font-black tracking-widest",
                      analysis?.severity?.[cat] === "LOW"
                        ? "text-emerald-400"
                        : analysis?.severity?.[cat] === "MEDIUM"
                          ? "text-amber-400"
                          : analysis?.severity?.[cat] === "HIGH"
                            ? "text-orange-500"
                            : analysis?.severity?.[cat] === "CRITICAL"
                              ? "text-rose-500"
                              : "text-slate-500",
                    )}
                  >
                    {analysis?.severity?.[cat] || "Data not available"}
                  </span>
                </div>
              ))}
            </div>

            {mode === "detailed" && analysis.recommendations &&
              analysis.recommendations.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-[10px] uppercase font-bold tracking-widest text-slate-500 flex items-center gap-2">
                    <Zap className="w-3 h-3 text-amber-400" /> AI Recovery
                    Recommendations
                  </h4>
                  <div className="space-y-3">
                    {analysis.recommendations?.map((rec, i) => (
                      <div
                        key={i}
                        className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2 relative overflow-hidden group"
                      >
                        <div className="absolute top-0 left-0 w-1 h-full bg-gradient-to-b from-purple-500 to-cyan-500 opacity-50" />
                        <div className="pl-3">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="w-5 h-5 rounded-full bg-cyan-900/50 border border-cyan-500/30 flex items-center justify-center text-[10px] font-bold text-cyan-400 shrink-0">
                                {rec.recommendedFixOrder}
                              </div>
                              <h5 className="text-sm font-bold text-slate-200">
                                {rec.issue}
                              </h5>
                            </div>
                            <span
                              className={cn(
                                "text-[9px] uppercase font-bold tracking-widest px-2 py-0.5 rounded",
                                rec.priority === "CRITICAL"
                                  ? "bg-rose-500/20 text-rose-400"
                                  : rec.priority === "HIGH"
                                    ? "bg-orange-500/20 text-orange-400"
                                    : rec.priority === "MEDIUM"
                                      ? "bg-amber-500/20 text-amber-400"
                                      : "bg-emerald-500/20 text-emerald-400",
                              )}
                            >
                              {rec.priority} PRIORITY
                            </span>
                          </div>
                          <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-4">
                            {rec.evidence && (
                              <div className="col-span-1 md:col-span-2 bg-slate-950/50 p-2 rounded border border-slate-800">
                                <p className="text-[10px] uppercase text-slate-500 font-bold mb-1">
                                  Parsed Evidence
                                </p>
                                <p className="text-xs text-slate-400 font-mono">
                                  {rec.evidence}
                                </p>
                              </div>
                            )}
                            <div>
                              <p className="text-[10px] uppercase text-slate-500 font-bold mb-1">
                                Root Cause
                              </p>
                              <p className="text-xs text-slate-400">
                                {rec.rootCause}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] uppercase text-slate-500 font-bold mb-1">
                                Cause & Effect
                              </p>
                              <p className="text-xs text-slate-400">
                                {rec.causeAndEffectReasoning}
                              </p>
                            </div>

                            <div className="col-span-1 md:col-span-2 bg-slate-900/30 p-2 rounded border border-slate-800/50">
                              <p className="text-[10px] uppercase text-cyan-500 font-bold mb-1">
                                Recovery Plan & Expected Improvement
                              </p>
                              <p className="text-xs text-cyan-400">
                                {rec.expectedImprovement}
                              </p>
                              {rec.tclEcoSuggestion && (
                                <div className="mt-2 bg-slate-950 p-2 rounded border border-slate-800 font-mono text-[10px] text-emerald-400 whitespace-pre-wrap">
                                  {rec.tclEcoSuggestion}
                                </div>
                              )}
                            </div>

                            <div>
                              <p className="text-[10px] uppercase text-slate-500 font-bold mb-1">
                                Engineering Risks
                              </p>
                              <p className="text-xs text-amber-400/80">
                                {rec.engineeringRisks}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] uppercase text-slate-500 font-bold mb-1">
                                Verification Steps
                              </p>
                              <p className="text-xs text-slate-400">
                                {rec.verificationSteps}
                              </p>
                            </div>
                          </div>
                          <div className="mt-3 bg-slate-900 border border-slate-800 px-3 py-2 rounded text-xs text-slate-400 font-mono flex flex-col md:flex-row md:items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Activity className="w-3 h-3 text-emerald-400" />
                              <span>
                                Impact:{" "}
                                <span className="text-emerald-300">
                                  {rec.impactAssessment}
                                </span>
                              </span>
                            </div>
                            <div className="flex items-center gap-2 border-t md:border-t-0 md:border-l border-slate-700 pt-2 md:pt-0 md:pl-3 opacity-80">
                              <CheckCircle className="w-3 h-3 text-purple-400" />
                              <span className="text-[10px] text-slate-500">
                                Confidence ({rec.confidenceScoreLevel}):{" "}
                                <span className="text-purple-300">
                                  {rec.confidenceReasoning}
                                </span>
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {mode === "detailed" && analysis.recommendedActionSequence &&
              analysis.recommendedActionSequence.length > 0 && (
                <div className="space-y-3 pt-2">
                  <h4 className="text-[10px] uppercase font-bold tracking-widest text-slate-500 flex items-center gap-2">
                    <Activity className="w-3 h-3 text-cyan-400" /> Recommended
                    Action Sequence
                  </h4>
                  <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-4">
                    <div className="space-y-4">
                      {analysis.recommendedActionSequence?.map((step, i) => (
                        <div key={i} className="flex gap-3">
                          <div className="flex flex-col items-center">
                            <div className="w-6 h-6 rounded-full bg-cyan-900/50 border border-cyan-500/30 flex items-center justify-center text-xs font-bold text-cyan-400">
                              {step.step || i + 1}
                            </div>
                            {i <
                              (analysis.recommendedActionSequence?.length ??
                                0) -
                                1 && (
                              <div className="w-px h-full bg-slate-800 my-1" />
                            )}
                          </div>
                          <div className="pb-2">
                            <h5 className="text-sm font-bold text-slate-200">
                              {step.action}
                            </h5>
                            <p className="text-xs text-slate-400 mt-1">
                              {step.rationale}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

            {mode === "detailed" && analysis.engineeringKnowledgeGraph && (
              <div className="space-y-3 pt-4 border-t border-slate-800/50 mt-4">
                <h4 className="text-[10px] uppercase font-bold tracking-widest text-indigo-400 flex items-center gap-2">
                  <Network className="w-3 h-3" /> Engineering Knowledge Graph
                </h4>
                {analysis.engineeringKnowledgeGraph.fallbackMessage && (
                  <div className="bg-indigo-950/20 border border-indigo-900/30 rounded p-3 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-indigo-400" />
                    <p className="text-xs text-indigo-300">{analysis.engineeringKnowledgeGraph.fallbackMessage}</p>
                  </div>
                )}
                
                <div className="space-y-4">
                  {analysis.engineeringKnowledgeGraph.graphIntelligence && (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                      {analysis.engineeringKnowledgeGraph.graphIntelligence.criticalNodes && (
                        <div className="bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                          <h6 className="text-[10px] uppercase font-bold text-rose-400 mb-2">Critical Nodes</h6>
                          <div className="flex flex-wrap gap-1.5">
                            {analysis.engineeringKnowledgeGraph.graphIntelligence.criticalNodes.map((nodeId, i) => {
                              const n = analysis.engineeringKnowledgeGraph?.nodes?.find(n => n.id === nodeId);
                              return n ? <span key={i} className="text-[10px] px-2 py-0.5 rounded bg-rose-950/30 text-rose-300 border border-rose-900/30">{n.label}</span> : null;
                            })}
                          </div>
                        </div>
                      )}
                      {analysis.engineeringKnowledgeGraph.graphIntelligence.mostInfluentialNodes && (
                        <div className="bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                          <h6 className="text-[10px] uppercase font-bold text-amber-400 mb-2">Most Influential Nodes</h6>
                          <div className="flex flex-wrap gap-1.5">
                            {analysis.engineeringKnowledgeGraph.graphIntelligence.mostInfluentialNodes.map((nodeId, i) => {
                              const n = analysis.engineeringKnowledgeGraph?.nodes?.find(n => n.id === nodeId);
                              return n ? <span key={i} className="text-[10px] px-2 py-0.5 rounded bg-amber-950/30 text-amber-300 border border-amber-900/30">{n.label}</span> : null;
                            })}
                          </div>
                        </div>
                      )}
                      {analysis.engineeringKnowledgeGraph.graphIntelligence.bottleneckRelationships && (
                        <div className="bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                          <h6 className="text-[10px] uppercase font-bold text-purple-400 mb-2">Bottlenecks</h6>
                          <div className="flex flex-wrap gap-1.5">
                            <span className="text-[10px] text-purple-300">{analysis.engineeringKnowledgeGraph.graphIntelligence.bottleneckRelationships.length} detected</span>
                          </div>
                        </div>
                      )}
                      {analysis.engineeringKnowledgeGraph.graphIntelligence.highRiskDomains && (
                        <div className="bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                          <h6 className="text-[10px] uppercase font-bold text-emerald-400 mb-2">High Risk Domains</h6>
                          <div className="flex flex-wrap gap-1.5">
                            {analysis.engineeringKnowledgeGraph.graphIntelligence.highRiskDomains.map((domain, i) => (
                              <span key={i} className="text-[10px] px-2 py-0.5 rounded bg-emerald-950/30 text-emerald-300 border border-emerald-900/30">{domain}</span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {/* Nodes List */}
                    <div className="lg:col-span-1 bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                      <h5 className="text-[10px] uppercase font-bold text-slate-500 mb-3">Engineering Nodes</h5>
                      <div className="space-y-2 max-h-[400px] overflow-y-auto pr-1 custom-scrollbar">
                        {analysis.engineeringKnowledgeGraph.nodes?.map((node, idx) => (
                          <div key={`${node.id}-${idx}`} className="flex flex-col p-2 rounded bg-slate-900 border border-slate-800/50 gap-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-300">{node.label}</span>
                              <span className="text-[9px] px-2 py-0.5 rounded-full bg-indigo-950/50 text-indigo-400 border border-indigo-900/30 uppercase tracking-widest">
                                {node.type}
                              </span>
                            </div>
                            {(node.domain || node.criticality) && (
                              <div className="flex items-center gap-2 mt-1">
                                {node.domain && <span className="text-[9px] text-slate-500 font-mono">[{node.domain}]</span>}
                                {node.criticality && (
                                  <span className={cn(
                                    "text-[9px] uppercase tracking-widest font-bold",
                                    node.criticality === "Critical" ? "text-rose-400" :
                                    node.criticality === "High" ? "text-amber-400" :
                                    node.criticality === "Medium" ? "text-emerald-400" : "text-slate-500"
                                  )}>
                                    {node.criticality}
                                  </span>
                                )}
                              </div>
                            )}
                            {node.description && <p className="text-[10px] text-slate-400 leading-tight mt-1">{node.description}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                    
                    {/* Relationships/Edges */}
                    <div className="lg:col-span-2 bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                      <h5 className="text-[10px] uppercase font-bold text-slate-500 mb-3">Causal Chains & Relationships</h5>
                      <div className="space-y-3 max-h-[400px] overflow-y-auto pr-1 custom-scrollbar">
                        {analysis.engineeringKnowledgeGraph.edges?.map((edge, idx) => {
                          const sourceNode = analysis.engineeringKnowledgeGraph?.nodes?.find((n: any) => n.id === edge.source);
                          const targetNode = analysis.engineeringKnowledgeGraph?.nodes?.find((n: any) => n.id === edge.target);
                          return (
                            <div key={idx} className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 relative group overflow-hidden">
                              <div className="flex flex-col md:flex-row md:items-center gap-3">
                                
                                <div className="flex-1 flex flex-col md:flex-row md:items-center gap-2 text-xs">
                                  <span className="font-bold text-slate-200">{sourceNode?.label || edge.source}</span>
                                  <div className="flex items-center gap-2 text-indigo-400">
                                    <div className="h-px w-4 bg-indigo-500/30" />
                                    <span className="text-[10px] uppercase tracking-wider font-mono">{edge.relationship}</span>
                                    <div className="flex items-center">
                                      <div className="h-px w-4 bg-indigo-500/30" />
                                      <ArrowRight className="w-3 h-3 -ml-1 text-indigo-500/50" />
                                    </div>
                                  </div>
                                  <span className="font-bold text-slate-200">{targetNode?.label || edge.target}</span>
                                </div>
                                
                                <div className="flex items-center gap-2 border-t md:border-t-0 md:border-l border-slate-700/50 pt-2 md:pt-0 md:pl-3">
                                  <span className={cn(
                                    "text-[9px] px-2 py-0.5 rounded-full uppercase tracking-widest border",
                                    (edge.confidence || (edge as any).confidenceLevel) === "High" ? "bg-emerald-950/30 text-emerald-400 border-emerald-900/30" :
                                    (edge.confidence || (edge as any).confidenceLevel) === "Medium" ? "bg-amber-950/30 text-amber-400 border-amber-900/30" :
                                    "bg-rose-950/30 text-rose-400 border-rose-900/30"
                                  )}>
                                    {(edge.confidence || (edge as any).confidenceLevel)} Conf
                                  </span>
                                </div>
                              </div>
                              
                              <div className="mt-3 pt-3 border-t border-slate-800/50 space-y-2">
                                {edge.engineeringExplanation && (
                                  <div>
                                    <p className="text-[10px] uppercase text-slate-500 font-bold mb-0.5">Engineering Explanation</p>
                                    <p className="text-xs text-slate-300 leading-snug">{edge.engineeringExplanation}</p>
                                  </div>
                                )}
                                {((edge as any).evidence || edge.evidenceReferences) && (
                                  <div>
                                    <p className="text-[10px] uppercase text-slate-500 font-bold mb-0.5">Evidence</p>
                                    {edge.evidenceReferences ? (
                                       <ul className="list-disc pl-4 text-xs text-slate-400 italic font-mono space-y-0.5">
                                         {edge.evidenceReferences.map((ev, i) => <li key={i}>{ev}</li>)}
                                       </ul>
                                    ) : (
                                       <p className="text-xs text-slate-400 italic font-mono">"{(edge as any).evidence}"</p>
                                    )}
                                  </div>
                                )}
                                {edge.conflictingEvidence && (
                                  <div>
                                    <p className="text-[10px] uppercase text-amber-500/70 font-bold mb-0.5">Conflicting Evidence</p>
                                    <p className="text-xs text-amber-400/80 italic font-mono">{edge.conflictingEvidence}</p>
                                  </div>
                                )}
                                {edge.missingReportsToImproveConfidence && edge.missingReportsToImproveConfidence.length > 0 && (
                                  <div>
                                    <p className="text-[10px] uppercase text-rose-500/70 font-bold mb-0.5">Missing Reports</p>
                                    <p className="text-xs text-rose-400/80 italic font-mono">Need: {edge.missingReportsToImproveConfidence.join(", ")}</p>
                                  </div>
                                )}
                                <div className="flex gap-4">
                                  {edge.supportingReports && edge.supportingReports.length > 0 && (
                                    <div>
                                      <p className="text-[10px] uppercase text-slate-500 font-bold mb-0.5">Reports</p>
                                      <div className="flex gap-1 flex-wrap">
                                        {edge.supportingReports.map((r, i) => <span key={i} className="text-[9px] px-1 bg-slate-800 text-slate-400 rounded">{r}</span>)}
                                      </div>
                                    </div>
                                  )}
                                  {edge.supportingMetrics && edge.supportingMetrics.length > 0 && (
                                    <div>
                                      <p className="text-[10px] uppercase text-slate-500 font-bold mb-0.5">Metrics</p>
                                      <div className="flex gap-1 flex-wrap">
                                        {edge.supportingMetrics.map((r, i) => <span key={i} className="text-[9px] px-1 bg-indigo-900/30 text-indigo-300 rounded border border-indigo-500/20">{r}</span>)}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {mode === "detailed" && analysis.predictionEngine && (
              <div className="space-y-3 pt-4 border-t border-slate-800/50 mt-4">
                <h4 className="text-[10px] uppercase font-bold tracking-widest text-pink-400 flex items-center gap-2">
                  <TrendingUp className="w-3 h-3" /> Prediction Engine
                </h4>
                
                <div className="bg-pink-950/20 border border-pink-900/30 rounded-lg p-4 space-y-4">
                  <div className="flex flex-col md:flex-row items-center justify-between border-b border-pink-900/30 pb-4 gap-4">
                    <div className="flex-1">
                      <p className="text-[10px] uppercase font-bold tracking-widest text-pink-400 mb-1">Overall Prediction</p>
                      <p className="text-sm font-bold text-slate-200">{analysis.predictionEngine.overallPrediction || "Data not available"}</p>
                    </div>
                    <div className="text-center md:text-right flex-shrink-0">
                      <p className="text-[10px] uppercase font-bold tracking-widest text-pink-400 mb-1">Probability of Success</p>
                      <p className="text-2xl font-black font-mono text-pink-400">{analysis.predictionEngine.probabilityOfSuccess !== undefined ? `${analysis.predictionEngine.probabilityOfSuccess}%` : "N/A"}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="bg-slate-900/50 p-3 rounded border border-slate-800/50">
                      <p className="text-[10px] uppercase font-bold tracking-widest text-orange-400 mb-1">Primary Future Risk</p>
                      <p className="text-sm text-slate-300 font-bold">{analysis.predictionEngine.primaryFutureRisk || "Data not available"}</p>
                    </div>
                    <div className="bg-slate-900/50 p-3 rounded border border-slate-800/50">
                      <p className="text-[10px] uppercase font-bold tracking-widest text-cyan-400 mb-1">Optimization Impact Forecast</p>
                      <div className="space-y-1">
                        <p className="text-xs text-slate-300"><span className="text-slate-500">Action:</span> {analysis.predictionEngine.optimizationImpactForecast?.highestPriorityOptimization || "Data not available"}</p>
                        <p className="text-xs text-slate-300"><span className="text-slate-500">Result:</span> {analysis.predictionEngine.optimizationImpactForecast?.expectedImprovement || "Data not available"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 border-t border-pink-900/30 pt-4">
                    <div>
                      <p className="text-[10px] uppercase font-bold tracking-widest text-slate-500 mb-2">Predicted Failure Sequence</p>
                      {analysis.predictionEngine.predictedFailureSequence?.length > 0 ? (
                        <ul className="list-decimal pl-4 text-xs text-slate-400 space-y-1 font-mono">
                          {analysis.predictionEngine.predictedFailureSequence.map((seq, idx) => (
                            <li key={idx}>{seq}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-slate-500 italic">No sequence predicted.</p>
                      )}
                    </div>
                    <div>
                      <p className="text-[10px] uppercase font-bold tracking-widest text-slate-500 mb-2">Evidence & Assumptions</p>
                      <ul className="list-disc pl-4 text-xs text-slate-400 space-y-1 italic">
                        {analysis.predictionEngine.evidenceUsed?.map((ev, idx) => (
                          <li key={`ev-${idx}`}>{ev}</li>
                        ))}
                        {analysis.predictionEngine.assumptions?.map((assm, idx) => (
                          <li key={`assm-${idx}`}>{assm}</li>
                        ))}
                      </ul>
                      {(!analysis.predictionEngine.evidenceUsed?.length && !analysis.predictionEngine.assumptions?.length) && (
                        <p className="text-xs text-slate-500 italic">No evidence or assumptions recorded.</p>
                      )}
                    </div>
                    <div>
                      <p className="text-[10px] uppercase font-bold tracking-widest text-slate-500 mb-2">Confidence & Missing Info</p>
                      <p className={cn(
                        "text-[10px] inline-block px-2 py-0.5 rounded-full uppercase tracking-widest border mb-2",
                        analysis.predictionEngine.predictionConfidence === "High" ? "bg-emerald-950/30 text-emerald-400 border-emerald-900/30" :
                        analysis.predictionEngine.predictionConfidence === "Medium" ? "bg-amber-950/30 text-amber-400 border-amber-900/30" :
                        "bg-rose-950/30 text-rose-400 border-rose-900/30"
                      )}>
                        {analysis.predictionEngine.predictionConfidence || "Unknown"} Confidence
                      </p>
                      {analysis.predictionEngine.missingInformation?.length > 0 ? (
                        <ul className="list-disc pl-4 text-[10px] text-slate-500 space-y-1">
                          {analysis.predictionEngine.missingInformation.map((info, idx) => (
                            <li key={idx}>{info}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[10px] text-slate-500 italic">No missing information noted.</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
