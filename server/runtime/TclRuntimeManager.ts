import { spawnSync, spawn } from "child_process";
import os from "os";
import path from "path";
import fs from "fs/promises";
import crypto from "crypto";

/**
 * Execution state enum for TCL runtime lifecycle
 */
export enum ExecutionState {
  READY = "READY",
  RUNNING = "RUNNING",
  SUCCESS = "SUCCESS",
  TCL_RUNTIME_MISSING = "TCL_RUNTIME_MISSING",
  EDA_TOOL_MISSING = "EDA_TOOL_MISSING",
  SESSION_MISSING = "SESSION_MISSING",
  TIMEOUT = "TIMEOUT",
  EXECUTION_ERROR = "EXECUTION_ERROR",
  INVALID_SCRIPT = "INVALID_SCRIPT",
}

/**
 * Error type classification
 */
export enum ErrorType {
  TCL_RUNTIME_MISSING = "TCL_RUNTIME_MISSING",
  EDA_TOOL_MISSING = "EDA_TOOL_MISSING",
  SESSION_MISSING = "SESSION_MISSING",
  TIMEOUT = "TIMEOUT",
  EXECUTION_ERROR = "EXECUTION_ERROR",
  INVALID_SCRIPT = "INVALID_SCRIPT",
}

/**
 * Structured execution result
 */
export interface ExecutionResult {
  available: boolean;
  runtime: string;
  executionState: ExecutionState;
  errorType?: ErrorType;
  message: string;
  installationRequired: boolean;
  diagnostics?: string;
}

/**
 * Tool detection result
 */
export interface ToolDetectionResult {
  available: boolean;
  toolName: string;
  toolType: "tclsh" | "innovus" | "tempus" | "primetime" | "icc2";
  executablePath?: string;
  platform: string;
  diagnostics: string;
}

/**
 * TCL script execution result
 */
export interface TclExecutionResult {
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  signal?: string | null;
  executionTimeMs: number;
  timeout: boolean;
  tool: string;
  runtime: string;
  executionState: ExecutionState;
  errorType?: ErrorType;
  diagnostics?: string;
  processKilled?: boolean;
}

/**
 * Execution options (working directory, environment variables)
 */
export interface ExecutionOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * Environment detection result
 */
export interface EnvironmentDetection {
  platform: string;
  platformName: "Windows" | "Linux" | "macOS" | "Unknown";
  homeDir: string;
  tmpDir: string;
  pathSeparator: string;
  arch: string;
}

/**
 * Runtime detection and TCL execution manager
 * Provides cross-platform, production-grade TCL runtime management
 */
export class TclRuntimeManager {
  private static platformName: "Windows" | "Linux" | "macOS" | "Unknown" =
    "Unknown";
  private static detectionCache: Map<string, ToolDetectionResult> = new Map();

  /**
   * Detect the operating system using Node.js platform APIs
   */
  static detectEnvironment(): EnvironmentDetection {
    const platform = os.platform();
    let platformName: "Windows" | "Linux" | "macOS" | "Unknown" = "Unknown";

    if (platform === "win32") platformName = "Windows";
    else if (platform === "linux") platformName = "Linux";
    else if (platform === "darwin") platformName = "macOS";

    this.platformName = platformName;

    return {
      platform,
      platformName,
      homeDir: os.homedir(),
      tmpDir: os.tmpdir(),
      pathSeparator: path.sep,
      arch: os.arch(),
    };
  }

  /**
   * Log diagnostic information with sensitive data filtering
   */
  private static logDiagnostic(message: string): void {
    // Never expose API keys, environment secrets, or sensitive filesystem information
    const sanitized = message
      .replace(/CHIPSCOPE_[A-Z_]*PATH=.*?(?:\s|$)/g, "CHIPSCOPE_*_PATH=***")
      .replace(/SOCE_SERVER[=:\s]+([^\s\n]+)/gi, "SOCE_SERVER=***")
      .replace(/SOCE_PORT[=:\s]+([^\s\n]+)/gi, "SOCE_PORT=***")
      .replace(/SYNOPSYS_LICENSE_QUEUE[=:\s]+([^\s\n]+)/gi, "SYNOPSYS_LICENSE_QUEUE=***")
      .replace(/[A-Z_]*KEY=.*?(?:\s|$)/g, "***_KEY=***")
      .replace(/[A-Z_]*SECRET=.*?(?:\s|$)/g, "***_SECRET=***");
    console.log(sanitized);
  }

  /**
   * Detect and collect license-related environment variables
   * These are critical for EDA tools to communicate with license servers
   */
  static detectLicenseEnvironment(): Record<string, string> {
    const licenseEnv: Record<string, string> = {};

    // Cadence license variables
    const cadenceVars = ["CDS_LIC_FILE", "SOCE_SERVER", "SOCE_PORT", "CDS_INST_DIR", "CDS_CDSHOME"];
    for (const varName of cadenceVars) {
      if (process.env[varName]) {
        licenseEnv[varName] = process.env[varName]!;
      }
    }

    // Synopsys license variables
    const synopsysVars = [
      "SYNOPSYS_LICENSE_QUEUE",
      "SNP_METERING_SERVER",
      "PT_LICENSE_QUEUE",
      "IC_COMPILER_HOME",
      "SNPSLMD_LICENSE_FILE",
      "LM_LICENSE_FILE",
    ];
    for (const varName of synopsysVars) {
      if (process.env[varName]) {
        licenseEnv[varName] = process.env[varName]!;
      }
    }

    // Generic license variables
    const genericVars = ["LM_LICENSE_FILE"];
    for (const varName of genericVars) {
      if (process.env[varName] && !licenseEnv[varName]) {
        licenseEnv[varName] = process.env[varName]!;
      }
    }

    // Platform-specific library paths
    if (process.platform === "linux" && process.env.LD_LIBRARY_PATH) {
      licenseEnv.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH;
    }
    if (process.platform === "darwin" && process.env.DYLD_LIBRARY_PATH) {
      licenseEnv.DYLD_LIBRARY_PATH = process.env.DYLD_LIBRARY_PATH;
    }

    return licenseEnv;
  }

  /**
   * Validate and normalize a working directory path
   * Returns null if directory doesn't exist or isn't accessible
   */
  static validateWorkingDirectory(cwd?: string): string | null {
    if (!cwd) {
      return process.cwd();
    }

    try {
      const stats = require("fs").statSync(cwd);
      if (!stats.isDirectory()) {
        this.logDiagnostic(`[WARN] cwd is not a directory: ${cwd}`);
        return null;
      }
      return cwd;
    } catch (err: any) {
      this.logDiagnostic(`[WARN] cwd validation failed: ${err.message}`);
      return null;
    }
  }

  /**
   * Merge and sanitize environment variables for child process
   * Preserves required system variables while adding custom overrides
   */
  private static buildExecutionEnvironment(
    options?: ExecutionOptions,
  ): Record<string, string> {
    const mergedEnv: Record<string, string> = { ...process.env };

    // Add license environment variables if not already present
    const licenseEnv = this.detectLicenseEnvironment();
    for (const [key, value] of Object.entries(licenseEnv)) {
      if (!mergedEnv[key]) {
        mergedEnv[key] = value;
      }
    }

    // Apply user-provided environment overrides
    if (options?.env) {
      for (const [key, value] of Object.entries(options.env)) {
        mergedEnv[key] = value;
      }
    }

    return mergedEnv;
  }

  /**
   * Sanitize tool output to remove sensitive information
   */
  private static sanitizeOutput(output: string, tool: string): string {
    let sanitized = output;

    // Remove license server information
    sanitized = sanitized.replace(
      /SOCE_SERVER[=:\s]+([^\s\n]+)/gi,
      "SOCE_SERVER=***",
    );
    sanitized = sanitized.replace(
      /SOCE_PORT[=:\s]+([^\s\n]+)/gi,
      "SOCE_PORT=***",
    );
    sanitized = sanitized.replace(
      /SNP_METERING_SERVER[=:\s]+([^\s\n]+)/gi,
      "SNP_METERING_SERVER=***",
    );
    sanitized = sanitized.replace(
      /SYNOPSYS_LICENSE_QUEUE[=:\s]+([^\s\n]+)/gi,
      "SYNOPSYS_LICENSE_QUEUE=***",
    );
    sanitized = sanitized.replace(
      /CDS_LIC_FILE[=:\s]+([^\s\n]+)/gi,
      "CDS_LIC_FILE=***",
    );
    sanitized = sanitized.replace(
      /LM_LICENSE_FILE[=:\s]+([^\s\n]+)/gi,
      "LM_LICENSE_FILE=***",
    );

    // Remove common credential patterns
    sanitized = sanitized.replace(/password[=:\s]+[^\s\n]+/gi, "password=***");
    sanitized = sanitized.replace(/token[=:\s]+[^\s\n]+/gi, "token=***");
    sanitized = sanitized.replace(/api[_-]key[=:\s]+[^\s\n]+/gi, "api_key=***");

    // Remove design file paths (heuristic - preserve warnings but mask paths)
    sanitized = sanitized.replace(
      /\/[^\s]*\.(gds|def|v|sdc|db|lib|lef)\b/gi,
      "/***/***/file",
    );
    sanitized = sanitized.replace(
      /[A-Z]:[\\\/][^\s]*\.(gds|def|v|sdc|db|lib|lef)\b/gi,
      "***\\***\\file",
    );

    // Remove full home directory paths
    const homeDir = os.homedir();
    if (homeDir) {
      sanitized = sanitized.replace(new RegExp(homeDir, "g"), "/home/***");
    }

    return sanitized;
  }


  /**
   * Detect if a specific executable is available on PATH or via environment variable
   */
  static detectTool(
    toolType:
      | "tclsh"
      | "innovus"
      | "tempus"
      | "primetime"
      | "icc2" = "tclsh",
  ): ToolDetectionResult {
    const env = this.detectEnvironment();

    // Check cache first
    const cacheKey = `${env.platformName}-${toolType}`;
    if (this.detectionCache.has(cacheKey)) {
      return this.detectionCache.get(cacheKey)!;
    }

    let toolName = "tclsh";
    let envVarName = "CHIPSCOPE_TCL_PATH";

    switch (toolType) {
      case "innovus":
        toolName = "innovus";
        envVarName = "CHIPSCOPE_INNOVUS_PATH";
        break;
      case "tempus":
        toolName = "tempus";
        envVarName = "CHIPSCOPE_TEMPUS_PATH";
        break;
      case "primetime":
        toolName = "pt_shell";
        envVarName = "CHIPSCOPE_PRIMETIME_PATH";
        break;
      case "icc2":
        toolName = "icc2";
        envVarName = "CHIPSCOPE_ICC2_PATH";
        break;
      default:
        toolName = "tclsh";
        envVarName = "CHIPSCOPE_TCL_PATH";
    }

    // 1. Check for environment variable override first
    const envPath = process.env[envVarName];
    if (envPath) {
      try {
        const stats = require("fs").statSync(envPath);
        if (stats.isFile()) {
          const result: ToolDetectionResult = {
            available: true,
            toolName,
            toolType,
            executablePath: envPath,
            platform: env.platformName,
            diagnostics: `Detected via environment variable ${envVarName}`,
          };
          this.detectionCache.set(cacheKey, result);
          return result;
        }
      } catch (e) {
        this.logDiagnostic(
          `[WARN] ${envVarName} points to non-existent path: ${envPath}`,
        );
      }
    }

    // 2. Search for tool on PATH using safe cross-platform method
    const result = this.findExecutableOnPath(toolName, env.platformName);
    this.detectionCache.set(cacheKey, result);
    return result;
  }

  /**
   * Find an executable on the system PATH (cross-platform safe)
   */
  private static findExecutableOnPath(
    toolName: string,
    platform: "Windows" | "Linux" | "macOS" | "Unknown",
  ): ToolDetectionResult {
    try {
      // Use 'which' on Unix-like systems, 'where' on Windows
      // But better: use spawnSync to avoid shell injection
      const isWindows = platform === "Windows";
      const command = isWindows ? "where" : "which";
      const args = [toolName];

      const result = spawnSync(command, args, {
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
      });

      if (result.status === 0 && result.stdout.trim()) {
        const executablePath = result.stdout.trim().split("\n")[0]; // Take first match
        return {
          available: true,
          toolName,
          toolType: (toolName === "tclsh" ||
          toolName === "innovus" ||
          toolName === "tempus" ||
          toolName === "pt_shell" ||
          toolName === "icc2"
            ? toolName === "pt_shell"
              ? ("primetime" as const)
              : (toolName as "tclsh" | "innovus" | "tempus" | "icc2")
            : "tclsh") as
            | "tclsh"
            | "innovus"
            | "tempus"
            | "primetime"
            | "icc2",
          executablePath,
          platform,
          diagnostics: `Found on PATH: ${executablePath}`,
        };
      }

      return {
        available: false,
        toolName,
        toolType: (toolName === "tclsh" ||
        toolName === "innovus" ||
        toolName === "tempus" ||
        toolName === "pt_shell" ||
        toolName === "icc2"
          ? toolName === "pt_shell"
            ? ("primetime" as const)
            : (toolName as "tclsh" | "innovus" | "tempus" | "icc2")
          : "tclsh") as
          | "tclsh"
          | "innovus"
          | "tempus"
          | "primetime"
          | "icc2",
        platform,
        diagnostics: `Executable '${toolName}' not found on PATH. Set ${
          toolName === "tclsh"
            ? "CHIPSCOPE_TCL_PATH"
            : `CHIPSCOPE_${toolName.toUpperCase()}_PATH`
        } to specify a custom location.`,
      };
    } catch (e: any) {
      const toolTypeMap: Record<string, any> = {
        tclsh: "tclsh",
        innovus: "innovus",
        tempus: "tempus",
        pt_shell: "primetime",
        icc2: "icc2",
      };

      return {
        available: false,
        toolName,
        toolType: toolTypeMap[toolName] || "tclsh",
        platform,
        diagnostics: `Error searching for '${toolName}': ${e.message}`,
      };
    }
  }

  /**
   * Verify TCL runtime is available
   * Called when execution is requested, NOT at server startup
   */
  static verifyTclRuntime(): ExecutionResult {
    const env = this.detectEnvironment();
    const detection = this.detectTool("tclsh");

    if (!detection.available) {
      this.logDiagnostic(
        `[INFO] Execution environment: ${env.platformName}`,
      );
      this.logDiagnostic(`[INFO] Tcl runtime: MISSING`);
      return {
        available: false,
        runtime: "tclsh",
        executionState: ExecutionState.TCL_RUNTIME_MISSING,
        errorType: ErrorType.TCL_RUNTIME_MISSING,
        message: "Tcl runtime is not available on this system.",
        installationRequired: true,
        diagnostics: detection.diagnostics,
      };
    }

    this.logDiagnostic(
      `[INFO] Execution environment: ${env.platformName}`,
    );
    this.logDiagnostic(`[INFO] Tcl runtime: AVAILABLE`);
    return {
      available: true,
      runtime: "tclsh",
      executionState: ExecutionState.READY,
      message: "Tcl runtime is available.",
      installationRequired: false,
      diagnostics: detection.diagnostics,
    };
  }

  /**
   * Verify a specific EDA tool is available
   */
  static verifyEdaTool(
    toolType: "innovus" | "tempus" | "primetime" | "icc2",
  ): ExecutionResult {
    const env = this.detectEnvironment();
    const detection = this.detectTool(toolType);

    this.logDiagnostic(
      `[INFO] Requested tool: ${toolType.charAt(0).toUpperCase() + toolType.slice(1)}`,
    );

    if (!detection.available) {
      this.logDiagnostic(`[INFO] Tool status: MISSING`);
      return {
        available: false,
        runtime: detection.toolName,
        executionState: ExecutionState.EDA_TOOL_MISSING,
        errorType: ErrorType.EDA_TOOL_MISSING,
        message: `EDA tool '${detection.toolName}' (for ${toolType}) is not available on this system.`,
        installationRequired: true,
        diagnostics: detection.diagnostics,
      };
    }

    this.logDiagnostic(`[INFO] Tool status: AVAILABLE`);
    return {
      available: true,
      runtime: detection.toolName,
      executionState: ExecutionState.READY,
      message: `EDA tool '${detection.toolName}' is available.`,
      installationRequired: false,
      diagnostics: detection.diagnostics,
    };
  }

  /**
   * Execute a TCL script using the appropriate tool
   * Uses spawn with argument arrays (no shell injection risk)
   * Supports working directory and environment variables
   */
  static async executeTcl(
    script: string,
    toolType: "tclsh" | "innovus" | "tempus" | "primetime" | "icc2" = "tclsh",
    options?: ExecutionOptions,
  ): Promise<TclExecutionResult> {
    const startTime = Date.now();
    const env = this.detectEnvironment();
    const timeoutMs = options?.timeoutMs || 10000;

    // Validate script first
    const validation = this.validateScript(script);
    if (!validation.valid) {
      return {
        success: false,
        stdout: "",
        stderr: `Script validation failed: ${validation.errors.join("; ")}`,
        exitCode: 1,
        executionTimeMs: Date.now() - startTime,
        timeout: false,
        tool: "unknown",
        runtime: "unknown",
        executionState: ExecutionState.INVALID_SCRIPT,
        errorType: ErrorType.INVALID_SCRIPT,
        diagnostics: `Script contains blocked commands: ${validation.errors.join(", ")}`,
      };
    }

    // Determine the executable and arguments
    let executableName = "tclsh";
    let execArgs: string[] = [];
    let toolDisplayName = "tclsh";

    switch (toolType) {
      case "innovus":
        executableName = "innovus";
        execArgs = ["-nowin"];
        toolDisplayName = "Innovus";
        break;
      case "tempus":
        executableName = "tempus";
        execArgs = ["-nowin"];
        toolDisplayName = "Tempus";
        break;
      case "primetime":
        executableName = "pt_shell";
        execArgs = [];
        toolDisplayName = "PrimeTime";
        break;
      case "icc2":
        executableName = "icc2";
        execArgs = [];
        toolDisplayName = "ICC2";
        break;
      default:
        executableName = "tclsh";
        execArgs = [];
        toolDisplayName = "tclsh";
    }

    // Verify tool is available
    const detection = this.detectTool(
      toolType === "primetime" ? "primetime" : toolType,
    );
    if (!detection.available) {
      const errorMsg =
        toolType === "tclsh"
          ? "Tcl runtime is not available"
          : `EDA tool '${toolDisplayName}' is not available`;
      return {
        success: false,
        stdout: "",
        stderr: errorMsg,
        exitCode: 1,
        executionTimeMs: Date.now() - startTime,
        timeout: false,
        tool: executableName,
        runtime: executableName,
        executionState:
          toolType === "tclsh"
            ? ExecutionState.TCL_RUNTIME_MISSING
            : ExecutionState.EDA_TOOL_MISSING,
        errorType:
          toolType === "tclsh"
            ? ErrorType.TCL_RUNTIME_MISSING
            : ErrorType.EDA_TOOL_MISSING,
        diagnostics: detection.diagnostics,
      };
    }

    try {
      // Validate working directory
      const workingDir = this.validateWorkingDirectory(options?.cwd);
      if (options?.cwd && !workingDir) {
        return {
          success: false,
          stdout: "",
          stderr: `Invalid working directory: ${options.cwd}`,
          exitCode: 1,
          executionTimeMs: Date.now() - startTime,
          timeout: false,
          tool: executableName,
          runtime: executableName,
          executionState: ExecutionState.EXECUTION_ERROR,
          errorType: ErrorType.EXECUTION_ERROR,
          diagnostics: `The specified working directory does not exist or is not accessible`,
        };
      }

      // Create temporary file using os.tmpdir() and path.join()
      const tmpDir = os.tmpdir();
      const tmpFileName = `chipscope_${crypto.randomUUID()}.tcl`;
      const tmpFilePath = path.join(tmpDir, tmpFileName);

      // Write script to temporary file
      await fs.writeFile(tmpFilePath, script, "utf-8");

      // Build command with argument array (NO STRING CONCATENATION)
      const commandArgs = [...execArgs, tmpFilePath];

      // Build execution environment
      const executionEnv = this.buildExecutionEnvironment(options);

      // Execute using spawn with cwd and env
      return await new Promise((resolve) => {
        let stdout = "";
        let stderr = "";
        let timedOut = false;
        let processKilled = false;

        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");

          // Fallback: force kill after 2 seconds if SIGTERM doesn't work
          const killTimer = setTimeout(() => {
            if (!processKilled) {
              processKilled = true;
              try {
                child.kill("SIGKILL");
              } catch (e) {
                // Process may already be terminated
              }
            }
          }, 2000);

          // Clean up the kill timer if process closes
          child.once("close", () => clearTimeout(killTimer));
        }, timeoutMs);

        const child = spawn(executableName, commandArgs, {
          stdio: ["pipe", "pipe", "pipe"],
          cwd: workingDir || process.cwd(),
          env: executionEnv,
        });

        if (child.stdout) {
          child.stdout.on("data", (data: Buffer) => {
            stdout += data.toString("utf-8");
          });
        }

        if (child.stderr) {
          child.stderr.on("data", (data: Buffer) => {
            stderr += data.toString("utf-8");
          });
        }

        child.on("close", (code, signal) => {
          clearTimeout(timer);

          // Clean up temporary file
          fs.unlink(tmpFilePath).catch(() => {});

          const executionTimeMs = Date.now() - startTime;

          // Sanitize output to remove sensitive information
          const sanitizedStdout = this.sanitizeOutput(stdout, executableName);
          const sanitizedStderr = this.sanitizeOutput(stderr, executableName);

          if (timedOut) {
            resolve({
              success: false,
              stdout: sanitizedStdout,
              stderr:
                sanitizedStderr || `Execution timed out after ${timeoutMs}ms`,
              exitCode: 124, // Standard timeout exit code
              signal: signal || "SIGTERM",
              executionTimeMs,
              timeout: true,
              tool: executableName,
              runtime: executableName,
              executionState: ExecutionState.TIMEOUT,
              errorType: ErrorType.TIMEOUT,
              diagnostics: `Script execution exceeded ${timeoutMs}ms timeout`,
              processKilled,
            });
          } else if (code === 0) {
            resolve({
              success: true,
              stdout: sanitizedStdout,
              stderr: sanitizedStderr,
              exitCode: code || 0,
              signal: signal || null,
              executionTimeMs,
              timeout: false,
              tool: executableName,
              runtime: executableName,
              executionState: ExecutionState.SUCCESS,
              diagnostics: `Execution completed successfully`,
              processKilled: false,
            });
          } else {
            resolve({
              success: false,
              stdout: sanitizedStdout,
              stderr: sanitizedStderr,
              exitCode: code || 1,
              signal: signal || null,
              executionTimeMs,
              timeout: false,
              tool: executableName,
              runtime: executableName,
              executionState: ExecutionState.EXECUTION_ERROR,
              errorType: ErrorType.EXECUTION_ERROR,
              diagnostics: `Execution failed with exit code ${code}`,
              processKilled,
            });
          }
        });

        child.on("error", (err) => {
          clearTimeout(timer);
          fs.unlink(tmpFilePath).catch(() => {});

          resolve({
            success: false,
            stdout,
            stderr: err.message || "Unknown execution error",
            exitCode: 1,
            executionTimeMs: Date.now() - startTime,
            timeout: false,
            tool: executableName,
            runtime: executableName,
            executionState: ExecutionState.EXECUTION_ERROR,
            errorType: ErrorType.EXECUTION_ERROR,
            diagnostics: `Process error: ${err.message}`,
            processKilled: false,
          });
        });
      });
    } catch (err: any) {
      return {
        success: false,
        stdout: "",
        stderr: err.message || "Unknown error",
        exitCode: 1,
        executionTimeMs: Date.now() - startTime,
        timeout: false,
        tool: executableName,
        runtime: executableName,
        executionState: ExecutionState.EXECUTION_ERROR,
        errorType: ErrorType.EXECUTION_ERROR,
        diagnostics: err.message,
        processKilled: false,
      };
    }
  }

  /**
   * Validate TCL script for potentially dangerous commands
   * Performs line-by-line checking with comment awareness
   */
  static validateScript(script: string): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    const blacklistedPatterns = [
      { pattern: /\bexec\b/i, reason: "exec command is blocked for security" },
      {
        pattern: /\beval\b/i,
        reason: "eval command is blocked for security",
      },
      {
        pattern: /\bsource\b/i,
        reason: "source command is blocked for security",
      },
      {
        pattern: /\bopen\b/i,
        reason: "open command is blocked for security",
      },
      {
        pattern: /\bsocket\b/i,
        reason: "socket command is blocked for security",
      },
      {
        pattern: /\bfile\b/i,
        reason: "file command is restricted for security",
      },
    ];

    const lines = script.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Remove leading whitespace but preserve meaningful indentation info
      const trimmedLine = line.trim();

      // Skip empty lines and full-line comments
      if (!trimmedLine || trimmedLine.startsWith("#")) {
        continue;
      }

      // Check for inline comments and remove them
      let checkLine = trimmedLine;
      const commentIdx = trimmedLine.indexOf("#");
      if (commentIdx !== -1) {
        checkLine = trimmedLine.substring(0, commentIdx).trim();
      }

      // Skip if nothing left after removing comments
      if (!checkLine) {
        continue;
      }

      // Check each pattern
      for (const { pattern, reason } of blacklistedPatterns) {
        if (pattern.test(checkLine)) {
          errors.push(`Line ${i + 1}: ${reason} - "${checkLine.substring(0, 50)}..."`);
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  /**
   * Clear detection cache (useful for testing)
   */
  static clearCache(): void {
    this.detectionCache.clear();
  }
}
