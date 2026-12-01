import express from "express";
import { Request, Response } from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import crypto from "crypto";
import * as http from "http";
import { generateContentWithFailover, AIService } from "./server/ai/AIService";
import { ProviderHealthManager } from "./server/ai/ProviderHealthManager";
import { installSecurity, readSecurityConfig, apiErrorHandler } from './server/security';
import { InMemoryReportRepository, ReportIngestionService } from './server/ingestion';
import { FileReportRepository, localReportStoreRoot } from './server/fileReportRepository';
import { EdaBroker } from './server/edaBroker';
import { OpenRoadDockerAdapter } from './server/openroadAdapter';
import { ValidatedActionService } from './server/validatedActions';
import { Phase4Authorization } from './server/phase4Authorization';
import { LocalPhase4EvidenceResolver, LOCAL_PHASE4_REGISTRATION, SAVED_INVESTIGATION_REGISTRATION } from './server/phase4Evidence';
import { RegisteredReportCapture } from './server/registeredReportCapture';
import { installReportRoutes } from './server/reportRoutes';
import { InvestigationMemoryService, installInvestigationRoutes } from './server/investigationMemory';
import { InvestigationStore, localInvestigationStoreRoot } from './server/investigationStore';
import { installPhysicalSnapshotRoute } from './server/physicalSnapshot';
import { Phase5HypothesisEvidence } from './server/phase5Evidence';
import { PHASE4_OPERATION } from './server/phase4Target';
import { localReleaseEnabled, localReleaseWebRoot, LOCAL_RELEASE_CSP } from './server/localRelease';

const localRelease = localReleaseEnabled();
// A packaged local launch supplies an explicit environment and never reads secrets.
if (!localRelease) dotenv.config();

const app = express();
const securityConfig = readSecurityConfig();
const releaseWebRoot = localRelease ? localReleaseWebRoot(securityConfig, process.argv[1]) : undefined;
const PORT = Number(process.env.PORT || 3000);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Invalid PORT');
installSecurity(app, securityConfig);
if (localRelease) {
  app.use((_req, res, next) => { res.setHeader('Content-Security-Policy', LOCAL_RELEASE_CSP); next(); });
  // The offline product profile has no native action capability, including
  // separately approved legacy adapters. Normal deployment contracts stay intact.
  app.use('/api/actions', (_req, res) => res.status(409).json({status:'REJECTED',code:'OFFLINE_RELEASE_EXECUTION_DISABLED'}));
}
// Authenticated local installations use private durable files. Cloud mode
// retains its existing repository until tenant storage is explicitly deployed.
const reportIngestion = new ReportIngestionService(securityConfig.mode === 'local'
  ? new FileReportRepository(localReportStoreRoot()) : new InMemoryReportRepository(), undefined,
  securityConfig.mode === 'local' ? new RegisteredReportCapture(LOCAL_PHASE4_REGISTRATION) : undefined);
// The local Phase-4 capture is registered only for authenticated local mode.
// Firebase deployments must explicitly register their own trusted capture mapping.
const phase4 = securityConfig.mode === 'local' ? new Phase4Authorization(new LocalPhase4EvidenceResolver()) : undefined;
const validatedActions = new ValidatedActionService(new EdaBroker(new Map([['openroad', new OpenRoadDockerAdapter(phase4)]]), undefined, phase4), phase4);

installReportRoutes(app, reportIngestion, securityConfig.mode === 'local' ? new Phase5HypothesisEvidence() : undefined);
installPhysicalSnapshotRoute(app,reportIngestion,securityConfig.mode==='local');
let investigationStore:InvestigationStore|undefined;
installInvestigationRoutes(app,securityConfig.mode==='local'?new InvestigationMemoryService(reportIngestion,new Phase5HypothesisEvidence(SAVED_INVESTIGATION_REGISTRATION),
  ()=>investigationStore??=new InvestigationStore(localInvestigationStoreRoot())):undefined);

app.get('/api/actions/targets', (req: Request, res: Response) => {
  try { return res.json(validatedActions.targetedEvidence(res.locals.uid)); }
  catch (error) { return res.status(409).json({ status: 'REJECTED', reason: error instanceof Error ? error.message : 'Evidence unavailable.' }); }
});
app.post('/api/actions/prepare', (req: Request, res: Response) => {
  const result = req.body?.operation === PHASE4_OPERATION
    ? validatedActions.prepareTargeted(res.locals.uid, req.body)
    : validatedActions.prepare(res.locals.uid, req.body);
  if (result.status === 'REJECTED') return res.status(400).json(result);
  return res.status(201).json({ ...result, storage: 'process-local', execution: 'NOT_EXECUTED' });
});
app.post('/api/actions/:actionId/dispatch', async (req: Request, res: Response) => {
  const actionId = req.params.actionId;
  if (typeof actionId !== 'string') return res.status(400).json({ status: 'REJECTED', reason: 'Invalid action identity.' });
  const result = await validatedActions.approveAndDispatch(res.locals.uid, actionId, req.body);
  if ('status' in result) return res.status(400).json(result);
  return res.status(result.execution.state === 'unavailable' ? 503 : result.execution.state === 'blocked' ? 409 : 200)
    .json({ ...result, executionClaim: result.execution.state === 'completed' ? 'ATTRIBUTED_TOOL_RESULT' : 'NOT_EXECUTED' });
});

// Provider keys are checked by AIService
const SYSTEM_INSTRUCTION = `You are ChipScope AI, an expert in Signoff and Design Closure, and an Explain Findings Copilot.
STRICT OPERATIONAL DIRECTIVE:
1. SOURCE LIMITATION: You must base analysis on the provided [FILE_CONTEXT] or [CURRENT_DESIGN_METRICS]. Explain signoff concepts (like 'Why is timing failing?' or 'Why is confidence low?') using beginner-to-engineering language, explicitly referencing available report metrics and evidence.
2. GRACEFUL FALLBACK: If no report or context is loaded, you may answer general engineering questions. But if asked to analyze a missing report, gracefully explain that you can answer EDA concepts, but need a report loaded for specific signoff analysis.
3. TCL GENERATION PROTOCOL: When providing ECO fixes, specify the tool (Innovus, ICC2, or PrimeTime). Every generated TCL block is an EXPERIMENTAL, UNVALIDATED proposal. It is not a trusted action, executed result, or signoff evidence; only the server-side evidence-linked action broker can prepare validated templates.
   - [Setup Fixes]: Logical restructuring, layer promotion, or \`optDesign -setup\`.
   - [Hold Fixes]: Buffer insertion at endpoints, \`fix_eco_timing -hold\`.
   - [Congestion]: Density-based padding, \`set_congestion_options\`, or \`refinePlace\`.
   - [IR Drop]: Strap reinforcement, cell spreading, or decap insertion.
   - [CTS]: \`clock_opt\`, useful skew, or latency balancing.
4. FORMATTING: Use markdown code blocks for TCL. Provide brief RCA (Root Cause Analysis) before the script.

Tone: Decisive, professional, helpful senior-engineer persona.`;

// EDA Copilot Endpoints
app.post("/api/copilot/intent", async (req: Request, res: Response) => {
  const { request, history, currentMetrics, fileContext } = req.body;
  try {
    const intentInstruction = `You are the EDA Copilot Intent Engine. 
Determine the user's operational intent from their request. 

PRIORITY LOGIC (CRITICAL):
1. ALWAYS check if you already know the answer from the provided [CURRENT_METRICS] or [FILE_CONTEXT].
2. If YES (e.g., they ask about WNS, TNS, IR drop, congestion, signoff readiness, and the data is present): 
   - Address it directly in 'actionPlan' with specific metric values, a potential cause, impact, and an engineering recovery hint.
   - For timing context: Include worst path contribution, delay contributors, logic depth impact, and fanout influence.
   - Set intentType to 'ANALYZE' and leave 'generatedTcl' empty. Do NOT request external execution.
3. If NO: Use the execution workflow by generating the necessary TCL.

Provide a JSON response ONLY, exactly matching this schema:
{
  "intentType": "ANALYZE" | "EXECUTE" | "ECO" | "NAVIGATE" | "UNKNOWN",
  "confidence": number, // 0.0 to 1.0
  "actionPlan": "...", // Natural language explanation or direct answer using available metrics
  "generatedTcl": "...", // Generate TCL script if applicable, otherwise empty string
  "targetTool": "pt_shell" | "innovus" | "generic" // The tool required to execute the TCL
}`;

    const parts: any[] = [];
    if (currentMetrics)
      parts.push({
        text: `[CURRENT_METRICS]: ${JSON.stringify(currentMetrics, null, 2)}\n`,
      });
    if (fileContext)
      parts.push({
        text: `[FILE_CONTEXT]: ${JSON.stringify(fileContext, null, 2)}\n`,
      });
    parts.push({ text: request });

    const mappedHistory = (history || []).map((h: any) => ({
      role: h.role === "assistant" || h.role === "model" ? "model" : "user",
      parts: [{ text: h.parts?.[0]?.text || "" }],
    }));

    while (mappedHistory.length > 0 && mappedHistory[0].role !== "user") {
      mappedHistory.shift();
    }

    const validatedHistory = [];
    for (let i = 0; i < mappedHistory.length; i++) {
      const curr = mappedHistory[i];
      const prev = validatedHistory[validatedHistory.length - 1];
      if (prev && prev.role === curr.role) {
        prev.parts[0].text += "\n" + curr.parts[0].text;
      } else {
        validatedHistory.push(curr);
      }
    }

    const contents = [...validatedHistory];
    const last = contents[contents.length - 1];
    if (last && last.role === "user") {
      last.parts[0].text += "\n" + parts.map((p) => p.text || "").join("\n");
    } else {
      contents.push({ role: "user", parts: parts });
    }

    const reqId = crypto.randomUUID();
    const finalResponse = await generateContentWithFailover(reqId, {
      contents,
      config: {
        systemInstruction: intentInstruction,
        responseMimeType: "application/json",
      },
    });

    if (finalResponse.providerUnavailable) {
      return res.json({
        intentType: "UNKNOWN",
        confidence: 0,
        actionPlan: `AI Provider Unavailable: ${finalResponse.reason}`,
        generatedTcl: "",
      });
    }

    const text = finalResponse.text || "{}";
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      // fallback if markdown block
      const match = text.match(/```json\n([\s\S]*?)```/);
      if (match) parsed = JSON.parse(match[1]);
      else
        parsed = {
          intentType: "UNKNOWN",
          confidence: 0,
          actionPlan: "Failed to parse intent.",
          generatedTcl: "",
        };
    }
    return res.json(parsed);
  } catch (e: any) {
    const msg = e.message || "";
    const isRateLimit =
      msg.includes("429") || msg.toLowerCase().includes("quota");
    if (isRateLimit) {
      console.log(
        "Copilot AI quota exhausted (429). Falling back to local engine.",
      );
    } else {
      console.log("Copilot intent fallback triggered (API unavailable).");
    }
    return res
      .status(isRateLimit ? 429 : 500)
      .json({ error: isRateLimit ? "Quota Exceeded" : e.message });
  }
});

app.post("/api/copilot/generate-eco", async (req: Request, res: Response) => {
  const { metrics } = req.body;
  // SCALABILITY: Truncate massive arrays to prevent token explosion
  const safeMetrics = { ...metrics };
  if (safeMetrics.timing_paths && safeMetrics.timing_paths.length > 15) safeMetrics.timing_paths = safeMetrics.timing_paths.slice(0, 15);
  if (safeMetrics.critical_paths && safeMetrics.critical_paths.length > 15) safeMetrics.critical_paths = safeMetrics.critical_paths.slice(0, 15);
  if (safeMetrics.parser_logs && safeMetrics.parser_logs.length > 20) safeMetrics.parser_logs = safeMetrics.parser_logs.slice(0, 20);

  try {
    const ecoInstruction = `You are the AI ECO Engine. 
Analyze the provided Design Metrics and timing paths to synthesize automated ECO fixes. 
Provide a JSON response exactly matching this schema for a list of fixes:
{
  "fixes": [
    {
      "id": "e.g. eco_1",
      "violationType": "SETUP" | "HOLD" | "CONSTRAINT" | "DRC",
      "severity": "CRITICAL" | "HIGH" | "MEDIUM" | "LOW",
      "generatedFixes": "...", // The raw TCL script block,
      "reasoning": "...", // Engineering reasoning for why this fixes the issue
      "expectedEffect": "...", // Estimated improvement or slack impact
      "riskLevel": "CRITICAL" | "HIGH" | "MEDIUM" | "LOW", // Engineering risk level
      "targetedViolation": "...", // Short name of issue
      "confidence": "VERIFIED" | "HIGH" | "MEDIUM" | "LOW" // Predicted recovery confidence
    }
  ]
}
If WNS is negative, generate a Setup fix. If DRC > 0, generate a DRC fix. Always output valid JSON only.`;

    const textPrompt = `Metrics:\n${JSON.stringify(metrics, null, 2)}`;
    const reqId = crypto.randomUUID();
    const finalResponse = await generateContentWithFailover(reqId, {
      contents: [{ role: "user", parts: [{ text: textPrompt }] }],
      config: {
        systemInstruction: ecoInstruction,
        responseMimeType: "application/json",
      },
    });

    if (finalResponse.providerUnavailable) {
      return res.json({
        fixes: [],
        error: `AI Provider Unavailable: ${finalResponse.reason}`,
      });
    }

    const parsed = JSON.parse(finalResponse.text || '{"fixes": []}');
    return res.json(parsed);
  } catch (e: any) {
    console.log("ECO gen fallback triggered (API unavailable).");
    return res.status(500).json({ error: "Failed to generate ECO" });
  }
});

app.post("/api/copilot/explain", async (req: Request, res: Response) => {
  const { request, stdout, stderr, tcl, exitCode, errorType, requiredTool } =
    req.body;
  try {
    const explainInstruction = `You are an expert EDA Copilot. Analyze the TCL execution result (or failure to execute) and explain it to the engineer professionally. Be concise (2-3 sentences max). Return Markdown text.
If there was a pre-execution failure (e.g., TOOL_MISSING or SESSION_MISSING), explain clearly that the generated TCL could not be run because the required environment/tool is not available.
If timing metrics are provided, explicitly explain worst path contribution, delay contributors, logic depth impact, fanout influence, and probable timing root cause when relevant.`;

    let textPrompt = `Request: ${request}\nTCL:\n${tcl}\n`;
    if (errorType === "TOOL_MISSING" || errorType === "SESSION_MISSING") {
      textPrompt += `Execution failed before running.\nError Type: ${errorType}\nRequired Tool: ${requiredTool}\n`;
    } else {
      textPrompt += `STDOUT:\n${stdout}\nSTDERR:\n${stderr}\nStatus Code: ${exitCode}`;
    }

    const reqId = crypto.randomUUID();
    const finalResponse = await generateContentWithFailover(reqId, {
      contents: [{ role: "user", parts: [{ text: textPrompt }] }],
      config: { systemInstruction: explainInstruction },
    });

    if (finalResponse.providerUnavailable) {
      return res.json({
        explanation: `**AI Provider Unavailable:** ${finalResponse.reason}`,
      });
    }

    return res.json({ explanation: finalResponse.text });
  } catch (e: any) {
    const isRateLimit =
      e.message?.includes("429") || e.message?.toLowerCase().includes("quota");
    if (isRateLimit) {
      console.log(
        "Copilot AI quota exhausted (429) during explain. Falling back gracefully.",
      );
    } else {
      console.log("Copilot explain fallback triggered (API unavailable).");
    }
    return res
      .status(isRateLimit ? 429 : 500)
      .json({ error: isRateLimit ? "Quota Exceeded" : e.message });
  }
});

app.get("/api/health", (req, res) => {
  res.json({ status: "v5.0.3-node-patch", engine: "ChipScope AI Core Node" });
});

app.get("/api/diagnostics/providers", (req, res) => {
  AIService.getInstance(); // Ensure it's initialized
  res.json(ProviderHealthManager.getInstance().getAllHealth());
});

app.post("/processor/chat", async (req: Request, res: Response) => {
  const { message, history, fileContext, imageData, currentMetrics } = req.body;


  try {
    const hasContext = !!(fileContext?.trim() || currentMetrics);

    const mappedHistory = (history || []).map((h: any) => ({
      role: h.role === "assistant" || h.role === "model" ? "model" : "user",
      parts: [{ text: h.parts?.[0]?.text || "" }],
    }));

    // GEMINI REQUIREMENT: History MUST start with a user message.
    while (mappedHistory.length > 0 && mappedHistory[0].role !== "user") {
      mappedHistory.shift();
    }

    const validatedHistory = [];
    for (let i = 0; i < mappedHistory.length; i++) {
      const curr = mappedHistory[i];
      const prev = validatedHistory[validatedHistory.length - 1];
      if (prev && prev.role === curr.role) {
        prev.parts[0].text += "\n" + curr.parts[0].text;
      } else {
        validatedHistory.push(curr);
      }
    }

    try {
      const parts: any[] = [];
      if (currentMetrics) {
        parts.push({
          text: `[CURRENT_DESIGN_METRICS]: ${JSON.stringify(currentMetrics)}\n`,
        });
      }
      if (fileContext) {
        parts.push({ text: `[FILE_CONTEXT]: ${fileContext}\n\n` });
      }
      if (imageData) {
        const b64Data = imageData.includes(",")
          ? imageData.split(",")[1]
          : imageData;
        parts.push({
          inlineData: {
            mimeType: "image/png",
            data: b64Data,
          },
        });
      }
      parts.push({ text: message });

      const contents = [...validatedHistory];
      const last = contents[contents.length - 1];
      if (last && last.role === "user") {
        last.parts[0].text += "\n" + parts.map((p) => p.text || "").join("\n");
      } else {
        contents.push({ role: "user", parts: parts });
      }

      const reqId = crypto.randomUUID();
      const finalResponse = await generateContentWithFailover(reqId, {
        contents: contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
        },
      });

      if (finalResponse.providerUnavailable) {
        return res.json({
          text: `**AI Provider Unavailable**\n\n${finalResponse.reason}\n\n*Please check the Provider Diagnostics for more details.*`,
          modelUsed: "none",
        });
      }

      const text = finalResponse.text;
      return res.json({ text, modelUsed: finalResponse.modelUsed });
    } catch (lastError: any) {
      let status = 500;
      let errorMsg = "AI Core Error: Neural link failure.";
      if (
        lastError?.message?.toLowerCase().includes("quota") ||
        lastError?.message?.includes("429")
      ) {
        errorMsg =
          "QUOTA EXCEEDED: Silicon limits reached. Cooldown systems (Wait ~1 min or use a Paid API Key).";
        status = 429;
      }

      return res
        .status(status)
        .json({ error: errorMsg, details: lastError?.message });
    }
  } catch (err: any) {
    console.log("Chat processor fallback triggered (API unavailable).");
    return res
      .status(500)
      .json({ error: "CRITICAL SYSTEM FAILURE: Reboot required." });
  }
});

app.post("/api/copilot/analyze-report", async (req: Request, res: Response) => {
  if (req.socket.destroyed) {
    return res.status(499).end();
  }

  const { metrics, fileContext, parsedReports } = req.body;
  const reqId = res.locals.requestId || `analyze-${Date.now()}`;



  
  if (!metrics || !fileContext) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  try {
    const analyzeInstruction = `You are an expert EDA Signoff Intelligence Engine.
Automatically analyze the uploaded reports (timing, IR, DRC, etc.) and generate a diagnostic analysis.
Generate concise, signoff-oriented executive summaries.

CRITICAL INSTRUCTION: PRODUCTION-GRADE CROSS-REPORT CORRELATION
When multiple reports are provided, you MUST correlate information across all reports instead of analyzing each report independently.
1. Correlate Timing + Congestion, Timing + IR Drop, Timing + DRC, Timing + CTS, Timing + Power, DRC + Congestion, Power + IR Drop, QoR + Timing, Utilization + Congestion.
2. NEVER invent engineering evidence. Every engineering conclusion MUST reference its source report explicitly (e.g. "WNS -> Timing Summary Report").
3. If required reports are missing for a complete conclusion, explicitly state: "Insufficient evidence from uploaded reports."
4. Automatically detect engineering inconsistencies (e.g. positive WNS but negative TNS, timing degradation with low congestion, missing IR Drop report, conflicting DRC counts, clock inconsistencies) and explicitly explain them.
5. If multiple reports support one conclusion, cite ALL contributing reports.

CRITICAL INSTRUCTION: PRODUCTION-GRADE SIGNOFF READINESS ENGINE
Create a new analysis layer that evaluates all parsed engineering metrics and determines overall signoff readiness.
1. Compute an overall Signoff Readiness Score (0-100).
2. Classify the design as: "Ready", "Nearly Ready", "Needs Optimization", "Not Ready", or "Critical".
3. Identify Critical Blockers, Engineering Warnings, and Healthy Metrics.
4. Rank optimization priorities and estimate remaining optimization effort before signoff.
5. Explain every decision using parsed engineering evidence only. Never invent values.
6. If a report is missing, explicitly state that the assessment is limited.
7. Show data confidence.

CRITICAL INSTRUCTION: PRODUCTION-GRADE ENGINEERING KNOWLEDGE GRAPH (EKG)
Create an active engineering reasoning engine that understands domains, their dependencies, and how they influence each other across multiple uploaded reports.
1. Model relationships between domains: Timing, Power, IR Drop, Congestion, DRC, CTS, Routing, Clock Network, Signal Integrity, Utilization, ECO, Signoff.
2. Each node must represent an engineering entity (e.g., WNS, TNS, Max IR Drop, DRC Count, Congestion %, Clock Skew, Transition Violation, Capacitance, Fanout, Cell Density, Power Domain).
3. Each edge represents an engineering relationship (e.g., Max IR Drop -> Increased Cell Delay -> Negative Setup Slack -> Timing Failure).
4. Every relationship must include: Source node, Destination node, Engineering explanation, Supporting reports, Supporting metrics, Confidence, Evidence references.
5. If multiple reports support a relationship: Increase confidence. If they conflict: Decrease confidence and explain why. If missing: State which reports would improve confidence.
6. Support Cause -> Effect chains, Reverse root-cause tracing, Dependency traversal, Upstream impact, Downstream impact.
7. Avoid duplicate nodes. Merge equivalent concepts.
8. Generate graph relationships dynamically from parsed engineering evidence. Do not fabricate engineering relationships. When evidence is insufficient, explicitly explain the limitation instead of guessing.
9. Generate Graph Intelligence metrics (critical nodes, influential nodes, bottlenecks, high risk domains, root cause paths).
7. If supporting reports are missing, explicitly state: "Relationship inferred from available evidence only." in a fallbackMessage.

CRITICAL INSTRUCTION: PRODUCTION-GRADE PREDICTION ENGINE
Use parsed engineering data and existing AI analysis to forecast likely signoff outcomes and optimization impact.
1. Provide an Overall Prediction and Probability of Successful Signoff (%).
2. Identify the Primary Future Risk and the Predicted Failure Sequence.
3. Provide an Optimization Impact Forecast, including the Highest Priority Optimization and Expected Improvement.
4. Supply Prediction Confidence, Evidence Used, Assumptions, and Missing Information affecting prediction.
5. Never invent engineering values. Derive predictions from parsed metrics and engineering relationships.
6. If insufficient evidence exists, state: "Prediction limited by available engineering evidence." in missingInformation.

For every finding (recommendation), enforce this exact structured engineering reasoning chain based ONLY on available parsed metrics and correlation results:
1. Engineering Summary: What is the issue?
2. Evidence: What parsed metric or report line triggered this? (Cite source reports!)
3. Root Cause Analysis: Why is this happening?
4. Cause-and-Effect Reasoning: How does this relate across domains? (e.g. high IR affecting timing)
5. Confidence Score: Low, Medium, or High, with an explanation. If insufficient evidence, state why confidence is reduced.
6. Impact Assessment: How does this affect signoff?
7. Recommended Fix Order: Priority integer (1 is first).
8. Expected Improvement: What is the deterministic fix and expected result?
9. Engineering Risks: What could go wrong with this fix?
10. Verification Steps: How do we verify the fix?

Provide a JSON response exactly matching this schema:
{
  "healthScore": number, // 0-100 indicating signoff readiness
  "readiness": "Ready" | "Marginal" | "Not Ready",
  "confidenceScore": number, // 0-100 indicating confidence in overall AI findings
  "executiveSummary": "...", // Concise, signoff-oriented engineering summary
  "correlationSummary": "...", // Compact summary of cross-domain correlation
  "crossReportCorrelation": {
    "engineeringEvidence": ["...", "..."], // Bullet points citing source reports
    "reportRelationships": ["...", "..."], // How metrics from different reports correlate
    "correlatedRootCauses": ["...", "..."], // Root causes spanning multiple domains
    "missingReports": ["...", "..."], // e.g. "Missing IR Drop report"
    "dataConfidence": "...", // Overall assessment of evidence sufficiency
    "reportDependencyGraph": ["...", "..."], // Dependency relationships (e.g. "Congestion -> Timing Degradation")
    "signoffBlockers": ["...", "..."] // Key blockers preventing signoff
  },
  "signoffReadiness": {
    "score": number, // 0-100
    "classification": "Ready" | "Nearly Ready" | "Needs Optimization" | "Not Ready" | "Critical",
    "criticalBlockers": ["...", "..."],
    "engineeringWarnings": ["...", "..."],
    "healthyMetrics": ["...", "..."],
    "optimizationPriorities": ["...", "..."],
    "estimatedEffort": "...",
    "explanation": "...",
    "dataConfidence": "..."
  },
    "engineeringKnowledgeGraph": {
      "nodes": [
        {
          "id": "...",
          "label": "...",
          "type": "Metric | Domain | Effect | RootCause | Signoff",
          "domain": "...",
          "criticality": "Critical | High | Medium | Low",
          "description": "..."
        }
      ],
      "edges": [
        {
          "source": "...",
          "target": "...",
          "relationship": "...",
          "engineeringExplanation": "...",
          "supportingReports": ["...", "..."],
          "supportingMetrics": ["...", "..."],
          "confidence": "High | Medium | Low",
          "evidenceReferences": ["...", "..."],
          "conflictingEvidence": "...",
          "missingReportsToImproveConfidence": ["...", "..."]
        }
      ],
      "graphIntelligence": {
        "criticalNodes": ["id1", "id2"],
        "mostInfluentialNodes": ["id1"],
        "bottleneckRelationships": ["edgeId1"],
        "highRiskDomains": ["Domain1", "Domain2"],
        "rootCausePaths": [ ["nodeId1", "nodeId2", "nodeId3"] ]
      },
      "fallbackMessage": "..."
    },
  "predictionEngine": {
    "overallPrediction": "...",
    "probabilityOfSuccess": number, // 0-100
    "primaryFutureRisk": "...",
    "predictedFailureSequence": ["...", "..."],
    "optimizationImpactForecast": {
      "highestPriorityOptimization": "...",
      "expectedImprovement": "..."
    },
    "predictionConfidence": "Low" | "Medium" | "High",
    "evidenceUsed": ["...", "..."],
    "assumptions": ["...", "..."],
    "missingInformation": ["...", "..."]
  },
  "severity": {
    "timing": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
    "ir": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
    "drc": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
    "congestion": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"
  },
  "recommendations": [
    {
      "issue": "...", // 1. Engineering Summary
      "evidence": "...", // 2. Evidence
      "rootCause": "...", // 3. Root Cause Analysis
      "causeAndEffectReasoning": "...", // 4. Cause-and-Effect Reasoning
      "confidenceScoreLevel": "Low" | "Medium" | "High", // 5. Confidence Score Level
      "confidenceReasoning": "...", // 5. Confidence Score Explanation
      "impactAssessment": "...", // 6. Impact Assessment
      "recommendedFixOrder": number, // 7. Recommended Fix Order
      "expectedImprovement": "...", // 8. Expected Improvement
      "engineeringRisks": "...", // 9. Engineering Risks
      "verificationSteps": "...", // 10. Verification Steps
      "priority": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
      "tclEcoSuggestion": "..." // Optional TCL/ECO block
    }
  ],
  "recommendedActionSequence": [
    {
      "step": number,
      "action": "...",
      "rationale": "..."
    }
  ]
}
If data is missing for a category, explicitly state unavailable. Never infer healthy status, severity, or numeric values from missing data.`;

    let reportsText = "";
    if (parsedReports && parsedReports.length > 0) {
      reportsText = parsedReports.map((r: any, idx: number) => {
        return `--- REPORT ${idx + 1}: ${r.fileName || 'Unknown'} (${r.type || 'Unknown'}) ---\n${r.content || JSON.stringify(r.metrics, null, 2)}`;
      }).join("\n\n");
    } else if (fileContext) {
      reportsText = `--- REPORT: ${fileContext.fileName || 'Unknown'} ---\n${fileContext.content || ''}`;
    }

    const textPrompt = `Combined Metrics:\n${JSON.stringify(metrics, null, 2)}\n\nALL UPLOADED REPORTS FOR CORRELATION:\n${reportsText}`;

    const reqId =
      res.locals.requestId || `analyze-${Date.now()}`;
    try {
      const finalResponse = await generateContentWithFailover(reqId, {
        contents: [{ role: "user", parts: [{ text: textPrompt }] }],
        config: {
          systemInstruction: analyzeInstruction,
          responseMimeType: "application/json",
        },
      });

      if (finalResponse.providerUnavailable) {
        const cached = finalResponse.cachedAnalysis;
        if (cached) {
          return res.json({
            ...cached,
            healthScore: cached.healthScore || 0,
            providerUnavailable: true,
            reason: finalResponse.reason,
            summary: `**[CACHED RESULT] AI Provider Unavailable:** ${finalResponse.reason}. Showing last successful analysis. \n\n${cached.summary || ""}`,
          });
        } else {
          return res.json({
            healthScore: 0,
            providerUnavailable: true,
            reason: finalResponse.reason,
            summary: `**AI Provider Unavailable:** ${finalResponse.reason}. Please check the Provider Diagnostics.`,
            keyInsights: [],
            anomaliesDetected: [],
            recommendations: [],
            recommendedActionSequence: [],
          });
        }
      }

      let parsed;
      try {
        parsed = JSON.parse(finalResponse.text || "{}");
      } catch (e) {
        const match = finalResponse.text?.match(/```(?:json)?\n([\s\S]*?)```/);
        if (match) {
          parsed = JSON.parse(match[1]);
        } else {
          throw new Error(
            "AI returned invalid JSON: " +
              (finalResponse.text?.substring(0, 50) || "Empty"),
          );
        }
      }
      return res.json(parsed);
    } catch (lastError: any) {

      if (
        lastError?.message?.toLowerCase().includes("quota") ||
        lastError?.message?.includes("429")
      ) {
        return res.status(429).json({ error: "Rate limit exceeded" });
      }
      return res
        .status(500)
        .json({ error: lastError?.message || "Failed to analyze report" });
    }
  } catch (e: any) {

    return res
      .status(500)
      .json({ error: e?.message || "Failed to analyze report" });
  }
});




app.post("/api/copilot/decision-intelligence", async (req: Request, res: Response) => {
  if (req.socket.destroyed) {
    return res.status(499).end();
  }

  const { designSnapshot } = req.body;
  const reqId = res.locals.requestId || `decision-${Date.now()}`;
  
  if (!designSnapshot || !designSnapshot.rootCauses) {
    return res.status(400).json({ error: "Missing designSnapshot or rootCauses" });
  }

  try {
    const decisionInstruction = `You are a Principal Physical Design Engineer, Senior AI Architect, and Senior Full-Stack Software Engineer.
Your task is to implement an Engineering Decision Intelligence (EDI) module output.
Based on the provided DesignSnapshot which includes root causes and metrics, generate an engineering action plan.

The module must reason across all uploaded reports simultaneously (e.g. PrimeTime, IR Drop, Congestion, DRC, Power, CTS, Signal Integrity, Routing, Clock reports). Never analyze reports independently. Always correlate every report.

For every issue generate:
- Root Cause, Confidence (%), Supporting Evidence, Affected Reports, Engineering Reasoning, Expected Impact, Recommended Fix. Each conclusion must cite the report sections used.

Generate engineering dependency logic (e.g., IR Drop -> Timing -> Congestion -> DRC -> Signoff).

Every recommendation must estimate (where applicable):
- Expected WNS improvement, Expected TNS improvement, Estimated IR Drop reduction, Estimated congestion change, Estimated DRC change, Estimated engineering effort, Estimated runtime, Engineering confidence. (Include current vs predicted).

Risk Analysis:
- Possible Side Effects (Area increase, Power increase, etc.), Risk Level.

Rollback Plan:
- Rollback Strategy, Verification Commands, Recovery Procedure.

EDA Tool Awareness:
- Generate command examples for Cadence Innovus, Synopsys ICC2, PrimeTime, OpenROAD (do not execute them, just examples).

Engineering Confidence:
- Provide Overall Decision Confidence, Evidence Confidence, Prediction Confidence.

Engineering Timeline:
- Expand the existing timeline. Show Task, Estimated Duration, Dependencies, Expected Output, Verification.

Smart Priority Engine:
- Priority must consider Severity, Confidence, Engineering Cost, Fix Complexity, Expected Benefit, Report Correlation, Business Impact.

Professional Requirements:
- Never fabricate metrics. Clearly distinguish Measured Values, Predicted Values, Engineering Assumptions, Unavailable Data. Whenever information is missing explicitly state "Additional reports required." in the missingInformation array.

Provide the response strictly as a JSON object matching this TypeScript interface:
export interface EdaCommands {
  innovus?: string[];
  icc2?: string[];
  primetime?: string[];
  openroad?: string[];
}
export interface MetricPrediction {
  current: string;
  predicted: string;
  improvement: string;
  confidence: number;
}
export interface EngineeringDecision {
  priority: number;
  problem: string;
  rootCause: string;
  rootCauseConfidence: number;
  evidence: string[];
  affectedReports: string[];
  reasoning: string;
  recommendedFix: string;
  expectedImpact: 'Low' | 'Medium' | 'High' | 'Critical';
  dependencies: string[];
  affectedMetrics: string[];
  expectedWnsImprovement?: MetricPrediction;
  expectedTnsImprovement?: MetricPrediction;
  estimatedIrDropReduction?: string;
  estimatedCongestionChange?: string;
  estimatedDrcChange?: string;
  estimatedEngineeringEffort: string;
  estimatedRuntime: string;
  recommendationConfidence: number;
  riskLevel: 'Low' | 'Medium' | 'High';
  possibleSideEffects: string[];
  rollbackStrategy: string;
  recoveryProcedure: string;
  verificationCommands: string[];
  edaCommands: EdaCommands;
  nextAction: string;
  status: 'Pending' | 'In Progress' | 'Verified' | 'Blocked';
}
export interface DecisionTimelineTask {
  task: string;
  estimatedDuration: string;
  dependencies: string[];
  expectedOutput: string;
  verification: string;
}
export interface DecisionIntelligence {
  decisions: EngineeringDecision[];
  timeline: DecisionTimelineTask[];
  overallDecisionConfidence: number;
  evidenceConfidence: number;
  predictionConfidence: number;
  engineeringJustification: string;
  missingInformation: string[];
}

Ensure the response contains only valid JSON matching the DecisionIntelligence interface exactly. Do not include markdown formatting or backticks.`;


    // SCALABILITY: Truncate massive arrays in designSnapshot.metrics to prevent token explosion
    const safeSnapshot = { ...designSnapshot };
    if (safeSnapshot.metrics) {
      safeSnapshot.metrics = { ...safeSnapshot.metrics };
      if (safeSnapshot.metrics.timing_paths && safeSnapshot.metrics.timing_paths.length > 15) {
         safeSnapshot.metrics.timing_paths = safeSnapshot.metrics.timing_paths.slice(0, 15);
         safeSnapshot.metrics._notice = "timing_paths truncated";
      }
      if (safeSnapshot.metrics.critical_paths && safeSnapshot.metrics.critical_paths.length > 15) {
         safeSnapshot.metrics.critical_paths = safeSnapshot.metrics.critical_paths.slice(0, 15);
         safeSnapshot.metrics._notice2 = "critical_paths truncated";
      }
      if (safeSnapshot.metrics.parser_logs && safeSnapshot.metrics.parser_logs.length > 20) {
         safeSnapshot.metrics.parser_logs = safeSnapshot.metrics.parser_logs.slice(0, 20);
      }
    }

    const finalResponse = await generateContentWithFailover(reqId, {
      contents: [
        { role: "user", parts: [{ text: JSON.stringify(safeSnapshot) }] },
      ],
      config: {
        systemInstruction: decisionInstruction,
        responseMimeType: "application/json",
      },
    });

    if (finalResponse.providerUnavailable) {
       // Just throw, the UI will catch
       throw new Error(`AI Provider Unavailable: ${finalResponse.reason}`);
    }

    const text = finalResponse.text;
    if (!text) {
      throw new Error("Empty response from AI");
    }

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    const jsonStr = jsonMatch ? jsonMatch[0] : text;
    const data = JSON.parse(jsonStr);

    res.json(data);
  } catch (error: any) {

    res.status(500).json({ error: error.message || "Failed to generate decision intelligence" });
  }
});


app.post("/api/copilot/compare-sessions", async (req: Request, res: Response) => {
  const { currentSession, compareSession } = req.body;
  if (!currentSession || !compareSession) {
    return res.status(400).json({ error: "Missing session data" });
  }
  
  try {
    const compareInstruction = `You are an expert EDA Signoff Intelligence Engine operating in Comparison Mode.
You are comparing two specific Engineering Memory sessions: a Current Session and a Comparison Session.
Your task is to generate Executive Summary, Root Cause Analysis, Engineering Reasoning, Action Sequence, and ECO TCL using BOTH the current session and the selected comparison session.
NEVER display statements such as "No previous session data available" because a comparison session explicitly exists.

STRICT INSTRUCTIONS:
1. Every reported improvement or regression must be calculated directly from parsed metrics only. Never invent or estimate values.
2. Verify that all comparison metrics are internally consistent: WNS, TNS, IR Drop, Congestion, DRC Count, Violating Paths, Signoff Score (health_score).
3. If a metric has not changed, report "No Change". If improved, explain why based on the evidence. If regressed, explain why based on the evidence.
4. Ensure every AI-generated explanation is supported by parsed evidence and cross-domain correlation only. Do not hallucinate missing engineering information.

Provide a JSON response exactly matching this schema:
{
  "executiveSummary": "...", // High-level comparison summary
  "rootCauseAnalysis": "...", // Why metrics improved or regressed
  "engineeringReasoning": "...", // Cause and effect reasoning
  "actionSequence": ["...", "..."], // Ordered recommended actions based on current state
  "ecoTcl": "...", // TCL code to fix remaining issues, or empty if none
  "engineeringDeltaSummary": {
    "improvedMetrics": ["...", "..."], // E.g. "WNS improved from -0.5ns to -0.1ns"
    "regressedMetrics": ["...", "..."], // E.g. "Congestion regressed from 2% to 5%"
    "unchangedMetrics": ["...", "..."], // E.g. "IR Drop: No Change (15mV)"
    "overallProgress": "...", // Overall assessment of engineering progress
    "distanceToSignoff": "..." // What remains for final signoff closure
  }
}`;

    const textPrompt = `Current Session:
${JSON.stringify(currentSession.metrics, null, 2)}

Comparison Session:
${JSON.stringify(compareSession.metrics, null, 2)}`;
    
    const reqId = crypto.randomUUID();
    const finalResponse = await generateContentWithFailover(reqId, {
      contents: [{ role: "user", parts: [{ text: textPrompt }] }],
      config: {
        systemInstruction: compareInstruction,
        responseMimeType: "application/json",
      },
    });

    if (finalResponse.providerUnavailable) {
      return res.status(503).json({ error: "AI Provider Unavailable" });
    }

    let parsed;
    try {
      parsed = JSON.parse(finalResponse.text || "{}");
    } catch (e) {

      const match = finalResponse.text?.match(/```(?:json)?\n?([\s\S]*?)```/);
      if (match && match[1]) {
        try {
          parsed = JSON.parse(match[1].trim());
        } catch (e2) {

           throw new Error("AI returned invalid JSON in markdown block.");
        }
      } else {
        // Try finding the first { and last }
        const start = finalResponse.text?.indexOf("{");
        const end = finalResponse.text?.lastIndexOf("}");
        if (start !== undefined && end !== undefined && start !== -1 && end !== -1 && end >= start) {
           const jsonStr = finalResponse.text?.substring(start, end + 1);
           try {
             parsed = JSON.parse(jsonStr);
           } catch(e3) {

             throw new Error("AI returned invalid JSON structure.");
           }
        } else {

          throw new Error("AI returned invalid JSON.");
        }
      }
    }
    return res.json(parsed);
  } catch (e: any) {

    return res.status(500).json({ error: e?.message || "Failed to compare sessions" });
  }
});

async function startServer() {
  const httpServer = http.createServer(app);
  httpServer.requestTimeout = 30000;
  httpServer.headersTimeout = 15000;
  app.use(['/api', '/processor'], (_req, res) => res.status(404).json({ error: 'API endpoint not found' }));
  app.use(apiErrorHandler);
  app.use('/sample_reports', express.static(path.join(process.cwd(), 'sample_reports'), { dotfiles: 'deny', index: false }));

  if (releaseWebRoot) {
    app.use(express.static(releaseWebRoot, { dotfiles: 'deny', index: 'index.html' }));
    app.get("/{*path}", (_req, res) => res.sendFile(path.join(releaseWebRoot, 'index.html')));
  } else if (process.env.NODE_ENV !== "production") {
    const isHmrDisabled = process.env.DISABLE_HMR === "true";
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isHmrDisabled ? false : { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(process.cwd(), "dist")));
    app.get("/{*path}", (req, res) => {
      res.sendFile(path.join(process.cwd(), "dist", "index.html"));
    });
  }

  httpServer.listen(PORT, securityConfig.host, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch(() => { console.error('ChipScope server startup failed. Check configuration and build artifacts.'); process.exitCode = 1; });

