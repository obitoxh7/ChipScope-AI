import { createHash } from 'node:crypto';
import { EdaBroker, OPENROAD_WORST_SETUP_PATH_TEMPLATE, type BrokerActionContext, type ExecutionResult, type ValidatedActionMetadata } from './edaBroker';
import { Phase4Authorization, type Phase4Dispatch, type Phase4Preparation } from './phase4Authorization';
import { selectionFor } from './phase4Target';
import type { LiveCaptureAction } from './liveCapture';

export type ValidatedOperation = 'INSPECT_WORST_SETUP_PATH';
export type ValidatedActionStatus = 'VALIDATED_TEMPLATE' | 'REJECTED';
export type DispatchStatus = 'NOT_EXECUTED' | 'EXECUTED' | 'FAILED';

export interface FindingLink {
  id: string;
  /** Only observed/derived evidence is actionable. AI interpretation is not. */
  state: 'OBSERVED_FACT' | 'DERIVED_FACT';
  evidenceRefs: string[];
  context: BrokerActionContext;
}

export interface ValidatedActionIntent {
  operation: ValidatedOperation;
  tool: 'openroad';
  finding: FindingLink;
  context: BrokerActionContext;
}

export interface ValidatedAction {
  id: string;
  operation: ValidatedOperation;
  tool: 'openroad';
  template: { id: 'openroad-report-checks-worst-setup-path'; version: 1 };
  parameters: Record<string, never>;
  command: string;
  risk: 'read_only';
  validationStatus: 'VALIDATED_TEMPLATE';
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  finding: FindingLink;
  context: BrokerActionContext;
}

export type ActionPreparation =
  | { status: 'VALIDATED_TEMPLATE'; action: ValidatedAction }
  | { status: 'REJECTED'; reason: string };

export interface ActionApproval {
  approved: boolean;
  approvedBy: string;
  approvedAt: string;
  context: BrokerActionContext;
}

export interface ActionDispatch {
  action: ValidatedAction;
  execution: ExecutionResult;
  executionStatus: DispatchStatus;
  attribution: { actionId: string; findingId: string; evidenceRefs: string[]; context: BrokerActionContext };
}
export type ActionDispatchResult = ActionDispatch | Phase4Dispatch | { status: 'REJECTED'; reason: string };
export type CaptureDispatchResult = {action:LiveCaptureAction;execution:ExecutionResult;executionStatus:DispatchStatus}|{status:'REJECTED';reason:string};

const CONTEXT_KEYS = ['ownerId', 'projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario'] as const;
const safeId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const safeReference = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 512 && !/[\x00-\x08\x0e-\x1f\x7f]/.test(value);
const plainObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const sameContext = (left: BrokerActionContext, right: BrokerActionContext): boolean => CONTEXT_KEYS.every(key => left[key] === right[key]);
const validContext = (value: unknown): value is BrokerActionContext => plainObject(value) && CONTEXT_KEYS.every(key => safeId(value[key]));
const copyContext = (context: BrokerActionContext): BrokerActionContext => ({ ownerId: context.ownerId, projectId: context.projectId, workspaceId: context.workspaceId, design: context.design, runId: context.runId, stage: context.stage, corner: context.corner, mode: context.mode, scenario: context.scenario });

function validFinding(value: unknown): value is FindingLink {
  if (!plainObject(value) || Object.keys(value).length !== 4 || !safeReference(value.id)
    || !['OBSERVED_FACT', 'DERIVED_FACT'].includes(String(value.state)) || !Array.isArray(value.evidenceRefs)
    || value.evidenceRefs.length < 1 || value.evidenceRefs.length > 20 || value.evidenceRefs.some(ref => !safeReference(ref)) || !validContext(value.context)) return false;
  return true;
}

function actionId(intent: ValidatedActionIntent): string {
  const material = JSON.stringify({ operation: intent.operation, tool: intent.tool, findingId: intent.finding.id, evidenceRefs: [...intent.finding.evidenceRefs].sort(), context: copyContext(intent.context) });
  return `action-${createHash('sha256').update(material).digest('hex').slice(0, 32)}`;
}

function asBrokerMetadata(action: ValidatedAction): ValidatedActionMetadata {
  return { actionId: action.id, templateId: action.template.id, templateVersion: action.template.version, command: action.command, risk: action.risk,
    findingId: action.finding.id, evidenceRefs: [...action.finding.evidenceRefs], context: copyContext(action.context) };
}

/**
 * The sole creator/dispatcher for Phase-3 trusted actions. It accepts an
 * engineering intent and evidence link, never raw or AI-generated TCL.
 * Storage is intentionally process-local until the durable-action store is
 * introduced; it is not an execution record or an EDA adapter.
 */
export class ValidatedActionService {
  private readonly actions = new Map<string, ValidatedAction>();

  constructor(private readonly broker: EdaBroker, private readonly phase4?: Phase4Authorization) {}

  targetedEvidence(ownerId: string) {
    if (!this.phase4) throw new Error('Phase-4 evidence authority is unavailable.');
    const target = this.phase4.resolver.witness(ownerId);
    return { selection: selectionFor(target), target };
  }

  prepareTargeted(ownerId: string, input: unknown): Phase4Preparation {
    return this.phase4?.prepare(ownerId, input) || { status: 'REJECTED', reason: 'Phase-4 evidence authority is unavailable.' };
  }
  prepareCapture(ownerId:string,input:unknown) {
    return this.phase4?.prepareCapture(ownerId,input)||{status:'REJECTED' as const,reason:'Live capture authority unavailable.'};
  }
  async approveCaptureAndDispatch(ownerId:string,id:string,approval:unknown):Promise<CaptureDispatchResult> {
    try {if(!this.phase4||!id.startsWith('action6-'))throw new Error('Live capture authority/action unavailable.');
      const {action,request}=this.phase4.authorizeCapture(ownerId,id,approval),execution=await this.broker.execute(request);
      return {action,execution,executionStatus:execution.state==='completed'?'EXECUTED':execution.state==='failed'?'FAILED':'NOT_EXECUTED'};
    }catch(error){return {status:'REJECTED',reason:error instanceof Error?error.message:'Capture approval failed.'};}
  }

  prepare(ownerId: string, input: unknown): ActionPreparation {
    if (!safeId(ownerId) || !plainObject(input) || Object.keys(input).length !== 4
      || input.operation !== 'INSPECT_WORST_SETUP_PATH' || input.tool !== 'openroad' || !validFinding(input.finding) || !validContext(input.context)) {
      return { status: 'REJECTED', reason: 'Action intent is not a supported, bounded read-only diagnostic request.' };
    }
    const intent: ValidatedActionIntent = { operation: input.operation, tool: input.tool, finding: input.finding, context: input.context };
    if (intent.context.ownerId !== ownerId || intent.finding.context.ownerId !== ownerId || !sameContext(intent.context, intent.finding.context)) {
      return { status: 'REJECTED', reason: 'Finding and requested action must share the authenticated complete context.' };
    }
    const finding: FindingLink = { id: intent.finding.id, state: intent.finding.state, evidenceRefs: [...new Set(intent.finding.evidenceRefs)].sort(), context: copyContext(intent.finding.context) };
    const action: ValidatedAction = {
      id: actionId({ ...intent, finding }), operation: intent.operation, tool: intent.tool,
      template: { id: 'openroad-report-checks-worst-setup-path', version: 1 }, parameters: {}, command: OPENROAD_WORST_SETUP_PATH_TEMPLATE,
      risk: 'read_only', validationStatus: 'VALIDATED_TEMPLATE', approvalStatus: 'PENDING', finding, context: copyContext(intent.context),
    };
    this.actions.set(action.id, action);
    return { status: 'VALIDATED_TEMPLATE', action };
  }

  async approveAndDispatch(ownerId: string, actionIdValue: string, approval: unknown): Promise<ActionDispatchResult> {
    if (actionIdValue.startsWith('action4-')) {
      if (!this.phase4) return { status: 'REJECTED', reason: 'Phase-4 evidence authority is unavailable.' };
      try {
        const { action, request } = this.phase4.authorize(ownerId, actionIdValue, approval);
        const execution = await this.broker.execute(request);
        return { action, execution, executionStatus: execution.state === 'completed' ? 'EXECUTED' : execution.state === 'failed' ? 'FAILED' : 'NOT_EXECUTED',
          attribution: { actionId: action.id, findingId: action.finding.id, evidenceRefs: [...action.target.evidenceRefs], context: action.context,
            target: action.target, targetDigest: action.parameters.targetDigest, commandSha256: action.commandSha256, approval: action.approval } };
      } catch (error) { return { status: 'REJECTED', reason: error instanceof Error ? error.message : 'Phase-4 approval failed.' }; }
    }
    const action = this.actions.get(actionIdValue);
    if (!action || action.context.ownerId !== ownerId) return { status: 'REJECTED', reason: 'Validated action was not found in the authenticated owner scope.' };
    if (!plainObject(approval) || Object.keys(approval).length !== 4 || approval.approved !== true || !safeId(approval.approvedBy)
      || typeof approval.approvedAt !== 'string' || !Number.isFinite(Date.parse(approval.approvedAt)) || !validContext(approval.context) || !sameContext(action.context, approval.context)) {
      return { status: 'REJECTED', reason: 'Dispatch requires explicit attributable approval with the action context.' };
    }
    const approved: ValidatedAction = { ...action, approvalStatus: 'APPROVED' };
    this.actions.set(approved.id, approved);
    const execution = await this.broker.execute({ ownerId, runId: approved.context.runId, workspaceId: approved.context.workspaceId,
      tool: approved.tool, operation: 'inspect_worst_setup_path', approved: true, parameters: {}, validatedAction: asBrokerMetadata(approved) });
    return { action: approved, execution, executionStatus: execution.state === 'completed' ? 'EXECUTED' : execution.state === 'failed' ? 'FAILED' : 'NOT_EXECUTED',
      attribution: { actionId: approved.id, findingId: approved.finding.id, evidenceRefs: [...approved.finding.evidenceRefs], context: copyContext(approved.context) } };
  }
}
