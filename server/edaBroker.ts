import { randomUUID } from 'node:crypto';

import type { Phase4ActionMetadata, Phase4Authorization } from './phase4Authorization';
import type { TargetedResultProof } from './phase4Template';
import { PHASE4_BROKER_OPERATION } from './phase4Target';
import type { PathIdentityFailure } from './phase4PathIdentity';
import { RECONSTRUCTION_MAX_OUTPUT, type ReconstructionResult } from './phase4Reconstruction';
import { LIVE_CAPTURE_OPERATION, LIVE_CAPTURE_CAPABILITY, type LiveCaptureAction } from './liveCapture';
import type { CaptureExecutionReceipt } from '../src/lib/engineering/captureContract';

export type EdaTool = 'innovus' | 'tempus' | 'primetime' | 'icc2' | 'openroad';
export type BrokerState = 'unavailable' | 'blocked' | 'failed' | 'completed';
export interface BrokerActionContext { ownerId: string; projectId: string; workspaceId: string; design: string; runId: string; stage: string; corner: string; mode: string; scenario: string; }
/** Metadata is required for every Phase-3 OpenROAD action. It contains no raw
 * report text and no caller-provided TCL; the command must match the template. */
export interface ValidatedActionMetadata {
  actionId: string;
  templateId: 'openroad-report-checks-worst-setup-path';
  templateVersion: 1;
  command: string;
  risk: 'read_only';
  findingId: string;
  evidenceRefs: string[];
  context: BrokerActionContext;
}
export interface ExecutionRequest { ownerId: string; runId: string; tool: EdaTool; operation: string; approved: boolean; workspaceId: string; parameters: Record<string, string | number | boolean>; validatedAction?: ValidatedActionMetadata; targetedAction?: Phase4ActionMetadata; captureAction?: LiveCaptureAction; }
export interface ExecutionResult { id: string; state: BrokerState; tool: EdaTool; startedAt: string; finishedAt: string; exitCode: number | null; stdout: string; stderr: string; artifacts: string[]; reason?: string; targetedProof?: TargetedResultProof; identityFailure?: PathIdentityFailure; reconstruction?: ReconstructionResult; captureReceipt?:CaptureExecutionReceipt; }
export interface ToolCapability { tool: EdaTool; available: boolean; version?: string; operations: string[]; reason?: string; }
export interface EdaAdapter { capability(): Promise<ToolCapability>; execute(request: ExecutionRequest): Promise<ExecutionResult>; }

const ALLOWED: Record<EdaTool, readonly string[]> = {
  innovus: ['report_timing', 'report_congestion', 'report_power', 'verify_drc'],
  tempus: ['report_timing', 'report_constraints'],
  primetime: ['report_timing', 'report_constraints'],
  icc2: ['report_timing', 'report_congestion', 'report_power'],
  openroad: ['inspect_worst_setup_path', PHASE4_BROKER_OPERATION, LIVE_CAPTURE_OPERATION],
};
export const OPENROAD_WORST_SETUP_PATH_TEMPLATE = 'report_checks -path_delay max -sort_by_slack -group_path_count 1 -endpoint_path_count 1';
const safeId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const safeText = (value: unknown, maximum = 10000) => typeof value === 'string' && value.length <= maximum && !/[\x00-\x08\x0e-\x1f\x7f]/.test(value);
const safeReference = (value: unknown) => typeof value === 'string' && safeText(value, 512) && !!value.trim();
const validDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const validParameters = (parameters: unknown): parameters is ExecutionRequest['parameters'] => {
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters) || Object.getPrototypeOf(parameters) !== Object.prototype) return false;
  const entries = Object.entries(parameters);
  return entries.length <= 30 && entries.every(([key, value]) => safeId(key)
    && (typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && value.length <= 1000 && !/[\x00-\x08\x0e-\x1f\x7f]/.test(value)));
};
const validActionMetadata = (metadata: unknown, request: ExecutionRequest): metadata is ValidatedActionMetadata => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || Object.getPrototypeOf(metadata) !== Object.prototype) return false;
  const item = metadata as ValidatedActionMetadata;
  if (!safeId(item.actionId) || item.templateId !== 'openroad-report-checks-worst-setup-path' || item.templateVersion !== 1
    || item.command !== OPENROAD_WORST_SETUP_PATH_TEMPLATE || item.risk !== 'read_only' || !safeReference(item.findingId)
    || !Array.isArray(item.evidenceRefs) || item.evidenceRefs.length < 1 || item.evidenceRefs.length > 20 || item.evidenceRefs.some(ref => !safeReference(ref))) return false;
  if (!item.context || typeof item.context !== 'object' || Array.isArray(item.context) || Object.getPrototypeOf(item.context) !== Object.prototype
    || !['ownerId', 'projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario'].every(key => safeId(item.context[key as keyof BrokerActionContext]))) return false;
  return item.context.ownerId === request.ownerId && item.context.runId === request.runId && item.context.workspaceId === request.workspaceId;
};
const validResult = (result: unknown, tool: EdaTool, maximum = 10000): result is ExecutionResult => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  const item = result as ExecutionResult;
  if (!safeId(item.id) || item.tool !== tool || !['completed', 'failed'].includes(item.state) || !Number.isSafeInteger(item.exitCode)
    || !validDate(item.startedAt) || !validDate(item.finishedAt) || Date.parse(item.finishedAt) < Date.parse(item.startedAt)
    || !safeText(item.stdout, maximum) || !safeText(item.stderr, maximum) || !Array.isArray(item.artifacts) || item.artifacts.some(artifact => !safeId(artifact))) return false;
  // Successful executions require a non-empty attributable artifact and zero
  // exit code. A failed adapter result cannot be upgraded to completed by UI.
  return item.state === 'completed' ? item.exitCode === 0 && item.artifacts.length > 0 : item.exitCode !== 0;
};

/** Broker boundary: no shell/Tcl text, arbitrary paths, or environment values
 * cross this API. A real adapter must run in an isolated approved worker. */
export class EdaBroker {
  constructor(private readonly adapters = new Map<EdaTool, EdaAdapter>(), private readonly now = () => new Date().toISOString(), private readonly phase4?: Phase4Authorization) {}
  async capabilities(): Promise<ToolCapability[]> {
    const result: ToolCapability[] = [];
    for (const tool of Object.keys(ALLOWED) as EdaTool[]) {
      const adapter = this.adapters.get(tool);
      result.push(adapter ? await adapter.capability() : { tool, available: false, operations: [...ALLOWED[tool]], reason: 'No authorized isolated adapter is configured.' });
    }
    return result;
  }
  async execute(request: ExecutionRequest): Promise<ExecutionResult> {
    const timestamp = this.now();
    const fail = (state: BrokerState, reason: string): ExecutionResult => ({ id: randomUUID(), state, tool: request.tool, startedAt: timestamp, finishedAt: this.now(), exitCode: null, stdout: '', stderr: '', artifacts: [], reason });
    if (!safeId(request.ownerId) || !safeId(request.runId) || !safeId(request.workspaceId)) return fail('blocked', 'Invalid execution identity or workspace reference.');
    if (!request.approved) return fail('blocked', 'Explicit approval is required before execution.');
    if (!ALLOWED[request.tool]?.includes(request.operation)) return fail('blocked', 'Operation is not allowlisted for this tool.');
    if (!validParameters(request.parameters)) return fail('blocked', 'Invalid bounded operation parameters.');
    if (request.tool === 'openroad' && request.operation === 'inspect_worst_setup_path') {
      if (Object.keys(request.parameters).length !== 0 || !validActionMetadata(request.validatedAction, request)) return fail('blocked', 'OpenROAD action requires an intact validated read-only template, evidence linkage, and matching context.');
    }
    const targeted = request.tool === 'openroad' && request.operation === PHASE4_BROKER_OPERATION;
    const capture = request.tool === 'openroad' && request.operation === LIVE_CAPTURE_OPERATION;
    const guarded = targeted || capture;
    if (guarded && !this.phase4?.admitBroker(request)) return fail('blocked', targeted ? 'Phase-4 execution requires intact server-issued approval for this exact evidence-bound action.' : 'Capture requires intact server-issued approval for this exact evidence-bound action.');
    const adapter = this.adapters.get(request.tool);
    if (!adapter) { if (guarded) this.phase4?.finish(request); return fail('unavailable', 'No authorized isolated EDA adapter is configured. No tool was executed.'); }
    try {
      const capability = await adapter.capability();
      if (!capability || capability.tool !== request.tool || !Array.isArray(capability.operations) || capability.operations.some(operation => !ALLOWED[request.tool].includes(operation))) return fail('failed', 'Adapter returned an invalid capability declaration.');
      if (!capability.available || !capability.operations.includes(request.operation)) return fail('unavailable', capability.reason || 'Tool capability is unavailable.');
      if (guarded) this.phase4!.handoffToAdapter(request);
      const result = await adapter.execute(request);
      if (!validResult(result, request.tool, capture ? LIVE_CAPTURE_CAPABILITY.maximumOutput : targeted && request.targetedAction!.target.reconstruction ? RECONSTRUCTION_MAX_OUTPUT : 10000)) return fail('failed', 'Adapter returned an invalid attributable execution result.');
      if (guarded && !this.phase4!.verifyResult(request, result)) return fail('failed', 'Native result does not prove the approved timing target.');
      return result;
    } catch { return fail('failed', 'Adapter execution failed without a trusted result.'); }
    finally { if (guarded) this.phase4?.finish(request); }
  }
}

