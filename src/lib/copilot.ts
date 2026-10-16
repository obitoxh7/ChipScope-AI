export interface CopilotIntentResult {
  intentType: "ANALYZE" | "EXECUTE" | "ECO" | "NAVIGATE" | "UNKNOWN";
  confidence: number;
  actionPlan: string;
  generatedTcl: string;
  targetTool?: string;
}

export async function detectCopilotIntent(request: string, history: any[], currentMetrics: any, fileContext: any): Promise<CopilotIntentResult> {
  
  const generateLocalFallback = (req: string, metrics: any, errorMsg?: string): CopilotIntentResult => {
     throw new Error("Cloud AI unavailable: " + errorMsg);
  };

  let attempts = 0;
  let lastError = "";

  while (attempts < 3) {
    try {
      const res = await fetch("/api/copilot/intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request, history, currentMetrics, fileContext })
      });
      
      if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          const errMsg = errData.error || res.statusText;
          if (res.status === 429 || res.status === 503) {
             lastError = "429: Rate limit or Quota exceeded";
             throw new Error(lastError);
          }
          throw new Error(`Failed to detect intent: ${res.status} ${errMsg}`);
      }
      
      const data = await res.json();
      if (data.confidence < 0.3) {
         if (currentMetrics) {
            throw new Error(`Cloud AI unavailable: ${lastError || "Low confidence"}`);
         }
         return {
           ...data,
           intentType: "UNKNOWN",
           actionPlan: "I couldn't confidently parse that requirement. Could you rephrase it focusing on specific EDA metrics (timing, physical, power)?"
         };
      }
      return data;
    } catch (error: any) {
      lastError = error.message;
      attempts++;
      if (lastError.includes("429")) {
          // If we hit quota, don't wait aggressively, fall back quicker
          if (attempts >= 2) break;
          await new Promise(r => setTimeout(r, 2000 * attempts));
      } else {
         await new Promise(r => setTimeout(r, 1000 * attempts));
      }
    }
  }

  throw new Error(`Cloud AI unavailable: ${lastError || "Low confidence"}`);
}

export async function explainExecution(
  request: string,
  stdout: string,
  stderr: string,
  tcl: string,
  exitCode: number,
  errorType?: string,
  requiredTool?: string
): Promise<string> {
  const res = await fetch("/api/copilot/explain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request, stdout, stderr, tcl, exitCode, errorType, requiredTool })
  });
  
  if (!res.ok) {
     if (res.status === 429) {
         return "Cloud AI temporarily unavailable — local deterministic engine active. Execution failed or completed check the stdout logs.";
     }
     throw new Error("Failed to explain execution");
  }
  const data = await res.json();
  return data.explanation;
}
