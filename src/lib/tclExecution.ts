export interface ToolEnvInfo {
  toolType: string;
  toolAvailable: boolean;
  missingTool: string | null;
  diagnostics: string;
  routedShell?: string;
}

export interface TclExecutionResult {
  success: boolean;
  stdout: string;
  stderr: string;
  executionTime: number;
  exitCode: number;
  toolEnv?: ToolEnvInfo;
}

export interface TclSafetyDiagnostics {
  safe: boolean;
  validationErrors: string[];
  blockedCommands: string[];
  timeoutTriggered: boolean;
}

export interface TclParsedResult {
  status: "SUCCESS" | "FAILED" | "WARNING" | "UNAVAILABLE";
  warnings: string[];
  errors: string[];
  diagnostics: string[];
  parsedMetrics: Record<string, any>;
  confidence: "LOW" | "MEDIUM" | "HIGH" | "VERIFIED";
}

export interface TclExecutionSession {
  id: string;
  timestamp: string;
  script: string;
  success: boolean;
  stdout: string;
  stderr: string;
  diagnostics: TclParsedResult;
  executionTime: number;
  confidence: "LOW" | "MEDIUM" | "HIGH" | "VERIFIED";
  metadata: Record<string, any>;
  toolEnv?: ToolEnvInfo;
}

import { liveSessionClient } from "./sessionClient";

export async function runTclExecution(script: string): Promise<{
  safe: boolean;
  validationErrors: string[];
  blockedCommands: string[];
  timeoutTriggered: boolean;
  result: TclExecutionResult | null;
  status?: "EXECUTION_UNAVAILABLE";
  toolEnv?: ToolEnvInfo;
}> {
  try {
    // Prevent potentially dangerous commands even in single-cmd runs
    const validationErrors: string[] = [];
    const blockedCommands: string[] = [];
    const blacklisted = ["exec", "eval", "source", "open", "socket", "file"];
    
    const lines = script.toLowerCase().split("\n");
    for (const line of lines) {
      for (const cmd of blacklisted) {
        if (new RegExp(`\\b${cmd}\\b`).test(line)) {
          blockedCommands.push(cmd);
          validationErrors.push(`Blocked command detected: ${cmd}`);
        }
      }
    }
  
    if (validationErrors.length > 0) {
        return {
           safe: false,
           validationErrors,
           blockedCommands,
           timeoutTriggered: false,
           result: null
        };
    }

    if (liveSessionClient.session && liveSessionClient.session.status !== "DISCONNECTED") {
        const start = Date.now();
        const res: any = await liveSessionClient.execute(script);
        
        return {
           safe: true,
           validationErrors: [],
           blockedCommands: [],
           timeoutTriggered: !!res.timeoutTriggered,
           result: {
              success: !!res.success,
              stdout: res.stdout || "",
              stderr: res.stderr || (res.error ? String(res.error) : ""),
              executionTime: Date.now() - start,
              exitCode: res.success ? 0 : 1,
              toolEnv: {
                  toolType: liveSessionClient.session.toolType,
                  toolAvailable: true,
                  missingTool: null,
                  diagnostics: "Executed via live session.",
                  routedShell: liveSessionClient.session.routedShell
              }
           },
           toolEnv: {
               toolType: liveSessionClient.session.toolType,
               toolAvailable: true,
               missingTool: null,
               diagnostics: "Executed via live session.",
               routedShell: liveSessionClient.session.routedShell
           }
        };
    }

    const response = await fetch("/api/execute-tcl", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script })
    });
    
    // We expect 500 when tclsh is missing but it returns the json as well
    const data = await response.json().catch(() => null);
    
    if (!data) {
        return {
            safe: true,
            validationErrors: [],
            blockedCommands: [],
            timeoutTriggered: false,
            result: null,
            status: "EXECUTION_UNAVAILABLE"
        };
    }
    
    if (data.stderr && data.stderr.includes("EXECUTION_UNAVAILABLE")) {
      return {
        safe: true,
        validationErrors: [],
        blockedCommands: [],
        timeoutTriggered: false,
        result: null,
        status: "EXECUTION_UNAVAILABLE",
        toolEnv: data.toolEnv
      };
    }
    
    return {
      safe: data.safe,
      validationErrors: data.validationErrors || [],
      blockedCommands: data.blockedCommands || [],
      timeoutTriggered: data.timeoutTriggered || false,
      result: {
        success: data.success,
        stdout: data.stdout,
        stderr: data.stderr,
        executionTime: data.executionTime,
        exitCode: data.exitCode,
        toolEnv: data.toolEnv
      }
    };

  } catch (err) {
    return {
      safe: true,
      validationErrors: [],
      blockedCommands: [],
      timeoutTriggered: false,
      result: null,
      status: "EXECUTION_UNAVAILABLE"
    };
  }
}

export function parseExecutionResult(result: TclExecutionResult): TclParsedResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  const diagnostics: string[] = [];
  const parsedMetrics: Record<string, any> = {};

  const lines = (result.stdout + "\\n" + result.stderr).split("\\n");

  for (const line of lines) {
    if (line.match(/warning/i)) warnings.push(line.trim());
    if (line.match(/error/i)) errors.push(line.trim());
    
    // Parse simulated layout or timing metrics from TCL output if any
    const wnsMatch = line.match(/WNS\\s*[:=]\\s*(-?\\d+(?:\\.\\d+)?)/i);
    if (wnsMatch) parsedMetrics.wns = wnsMatch[1];
    
    const drcMatch = line.match(/DRC\\s*errors?.*?(\\d+)/i);
    if (drcMatch) parsedMetrics.drc = parseInt(drcMatch[1]);
  }

  let status: "SUCCESS" | "FAILED" | "WARNING" | "UNAVAILABLE" = "SUCCESS";
  if (!result.success || errors.length > 0 || result.exitCode !== 0) status = "FAILED";
  else if (warnings.length > 0) status = "WARNING";

  // Free-form TCL is an experimental UI feature, not the evidence-bound
  // broker path. Even a process exit code cannot make its interpretation a
  // verified engineering result.
  const confidence: "LOW" | "MEDIUM" | "HIGH" | "VERIFIED" = "LOW";

  diagnostics.push(`Parsed ${warnings.length} warnings and ${errors.length} errors from experimental, unvalidated TCL output.`);

  return {
    status,
    warnings,
    errors,
    diagnostics,
    parsedMetrics,
    confidence
  };
}
