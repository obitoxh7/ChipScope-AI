import type { ExecutionRequest, ExecutionResult } from './edaBroker';
import { LocalPhase4EvidenceResolver } from './phase4Evidence';
import { buildPhase4Script, verifyPhase4Output } from './phase4Template';
import { assertTarget, canonical, exactKeys, immutable, PHASE4_BROKER_OPERATION, PHASE4_OPERATION, PHASE4_TEMPLATE, PHASE4B_TEMPLATE, PHASE4C_TEMPLATE, phase4TemplateFor, sameContext, sha256, targetDigest, validContext, type Phase4Target } from './phase4Target';
import { ORIGINAL_PATH_POLICY, PathIdentityError, pathIdentityFailure } from './phase4PathIdentity';
import { RECONSTRUCTION_POLICY, reconstructionResult, reconstructionFailure } from './phase4Reconstruction';
import { LIVE_CAPTURE_OPERATION, buildLiveCaptureScript, verifyCollectedResult, type LiveCaptureAction, type LiveCaptureSessions } from './liveCapture';

export interface Phase4ActionMetadata {
  actionId: string;
  templateId: typeof PHASE4_TEMPLATE.id;
  templateVersion: typeof PHASE4_TEMPLATE.version | typeof PHASE4B_TEMPLATE.version | typeof PHASE4C_TEMPLATE.version;
  risk: 'read_only';
  command: string;
  commandSha256: string;
  targetDigest: string;
  target: Phase4Target;
}
export interface Phase4Action {
  id: string;
  operation: typeof PHASE4_OPERATION;
  tool: 'openroad';
  template: typeof PHASE4_TEMPLATE | typeof PHASE4B_TEMPLATE | typeof PHASE4C_TEMPLATE;
  parameters: { targetDigest: string };
  target: Phase4Target;
  command: string;
  commandSha256: string;
  risk: 'read_only';
  validationStatus: 'VALIDATED_TEMPLATE';
  approvalStatus: 'PENDING' | 'APPROVED';
  approval?: { approvedBy: string; approvedAt: string };
  finding: Phase4Target['finding'];
  context: Phase4Target['context'];
}
export type Phase4Preparation = { status: 'VALIDATED_TEMPLATE'; action: Phase4Action } | { status: 'REJECTED'; reason: string };
export interface Phase4Dispatch {
  action: Phase4Action;
  execution: ExecutionResult;
  executionStatus: 'EXECUTED' | 'FAILED' | 'NOT_EXECUTED';
  attribution: { actionId: string; findingId: string; evidenceRefs: string[]; context: Phase4Target['context']; target: Phase4Target; targetDigest: string; commandSha256: string; approval: Phase4Action['approval'] };
}
export const PHASE4_APPROVAL_TTL_MS = 5 * 60 * 1000;
interface ApprovalGrant { fingerprint: string; expiresAt: number }

/** Process-local approval capability. No bearer token or issuing API is
 * serialized to HTTP. The service, broker and adapter receive the same trusted
 * authority at composition time. Object-identity grants are single-use at both
 * boundaries: copying all public metadata is deliberately insufficient. */
export class Phase4Authorization {
  readonly #actions = new Map<string, { action: Phase4Action; used: boolean }>();
  readonly #issued = new WeakMap<ExecutionRequest, ApprovalGrant>();
  readonly #broker = new WeakMap<ExecutionRequest, ApprovalGrant>();
  readonly #adapter = new WeakMap<ExecutionRequest, ApprovalGrant>();
  readonly #captures = new Map<string,{action:LiveCaptureAction;used:boolean}>();
  constructor(readonly resolver: LocalPhase4EvidenceResolver, private readonly now = () => new Date().toISOString(), readonly captureSessions?:LiveCaptureSessions) {}

  prepareCapture(ownerId:string,input:unknown):{status:'VALIDATED_TEMPLATE';action:LiveCaptureAction}|{status:'REJECTED';reason:string} {
    try {if(!this.captureSessions)throw new Error('No trusted live session is configured.');const action=this.captureSessions.prepare(ownerId,input);this.#captures.set(action.id,{action,used:false});return {status:'VALIDATED_TEMPLATE',action};}
    catch(error){return {status:'REJECTED',reason:error instanceof Error?error.message:'Capture preparation failed.'};}
  }
  authorizeCapture(ownerId:string,id:string,approval:unknown):{action:LiveCaptureAction;request:ExecutionRequest} {
    const e=this.#captures.get(id);if(!e||e.used||e.action.context.ownerId!==ownerId)throw new Error('Capture action absent, unauthorized or consumed.');
    const action=e.action;
    if(!exactKeys(approval,['approved','context','targetDigest'])||approval.approved!==true||!validContext(approval.context)||!sameContext(action.context,approval.context)||approval.targetDigest!==action.bindingDigest)throw new Error('Capture requires explicit approval of its exact state/target/plan binding.');
    this.captureSessions!.assertCurrent(action.sessionRef,action.witness);
    const approvedAt=this.now(),time=Date.parse(approvedAt);if(!Number.isFinite(time))throw new Error('Trusted approval clock unavailable.');
    e.used=true;const approved:LiveCaptureAction=immutable({...action,approvalStatus:'APPROVED',approval:{approvedBy:ownerId,approvedAt}});e.action=approved;
    const request:ExecutionRequest=immutable({ownerId,runId:action.context.runId,workspaceId:action.context.workspaceId,tool:'openroad',operation:LIVE_CAPTURE_OPERATION,approved:true,parameters:{targetDigest:action.bindingDigest},captureAction:approved});
    this.#issued.set(request,{fingerprint:canonical(request),expiresAt:time+PHASE4_APPROVAL_TTL_MS});return {action:approved,request};
  }

  prepare(ownerId: string, input: unknown): Phase4Preparation {
    try {
      const baseKeys = ['operation','tool','selection','context'];
      if ((!exactKeys(input, baseKeys) && !exactKeys(input, [...baseKeys,'identityPolicy']) && !exactKeys(input, [...baseKeys,'reconstructionPolicy'])) || input.operation !== PHASE4_OPERATION || input.tool !== 'openroad'
        || ('identityPolicy' in input && input.identityPolicy !== ORIGINAL_PATH_POLICY)
        || ('reconstructionPolicy' in input && input.reconstructionPolicy !== RECONSTRUCTION_POLICY)) throw new Error('Unsupported structured Phase-4 intent.');
      const target = 'reconstructionPolicy' in input ? this.resolver.resolveReconstruction(ownerId, input.selection, input.context)
        : 'identityPolicy' in input ? this.resolver.resolveOriginal(ownerId, input.selection, input.context) : this.resolver.resolve(ownerId, input.selection, input.context);
      if ('reconstructionPolicy' in input && !target.reconstruction) throw new Error('Reconstruction policy was not resolved; reopening fallback is refused.');
      if ('identityPolicy' in input && !target.identity) throw new Error('Original-path policy was not resolved; endpoint fallback is refused.');
      const template = phase4TemplateFor(target);
      const command = buildPhase4Script(target);
      const commandSha256 = sha256(command), digest = targetDigest(target);
      const id = `action4-${sha256(canonical({ operation: PHASE4_OPERATION, tool: 'openroad', template, target, commandSha256 }))}`;
      const existing = this.#actions.get(id);
      if (existing?.used) throw new Error('This immutable action has already consumed its approval; automatic replay is refused.');
      if (existing) return { status: 'VALIDATED_TEMPLATE', action: existing.action };
      const action: Phase4Action = immutable({ id, operation: PHASE4_OPERATION, tool: 'openroad', template,
        parameters: { targetDigest: digest }, target, command, commandSha256, risk: 'read_only', validationStatus: 'VALIDATED_TEMPLATE', approvalStatus: 'PENDING', finding: target.finding, context: target.context });
      this.#actions.set(id, { action, used: false });
      return { status: 'VALIDATED_TEMPLATE', action };
    } catch (error) { return { status: 'REJECTED', reason: error instanceof Error ? error.message : 'Evidence resolution failed.' }; }
  }

  authorize(ownerId: string, id: string, approval: unknown): { action: Phase4Action; request: ExecutionRequest } {
    const entry = this.#actions.get(id);
    if (!entry || entry.used || entry.action.context.ownerId !== ownerId) throw new Error('Action is absent, outside the authenticated scope, or already consumed.');
    const action = entry.action;
    if (!exactKeys(approval, ['approved','context','targetDigest']) || approval.approved !== true || !validContext(approval.context)
      || !sameContext(action.context, approval.context) || approval.targetDigest !== action.parameters.targetDigest) throw new Error('Explicit approval must bind this exact target and context.');
    const approvedAt = this.now(), approvedTime = Date.parse(approvedAt);
    if (!Number.isFinite(approvedTime)) throw new Error('Trusted approval clock is unavailable.');
    // Synchronous state transition precedes every await in dispatch.
    entry.used = true;
    const approved: Phase4Action = immutable({ ...action, approvalStatus: 'APPROVED', approval: { approvedBy: ownerId, approvedAt } });
    entry.action = approved;
    const request: ExecutionRequest = immutable({ ownerId, runId: action.context.runId, workspaceId: action.context.workspaceId, tool: 'openroad',
      operation: PHASE4_BROKER_OPERATION, approved: true, parameters: { ...action.parameters },
      targetedAction: { actionId: id, templateId: action.template.id, templateVersion: action.template.version, risk: 'read_only', command: action.command,
        commandSha256: action.commandSha256, targetDigest: action.parameters.targetDigest, target: action.target } });
    this.#issued.set(request, { fingerprint: canonical(request), expiresAt: approvedTime + PHASE4_APPROVAL_TTL_MS });
    return { action: approved, request };
  }

  private intact(request: ExecutionRequest, grant: ApprovalGrant | undefined): boolean {
    try {
      const currentTime = Date.parse(this.now());
      if(request.operation===LIVE_CAPTURE_OPERATION) {
        if(!grant||!Number.isFinite(currentTime)||currentTime>=grant.expiresAt||canonical(request)!==grant.fingerprint||!exactKeys(request,['ownerId','runId','workspaceId','tool','operation','approved','parameters','captureAction']))return false;
        const a=request.captureAction,e=a&&this.#captures.get(a.id);
        if(!a||!e?.used||e.action!==a||a.approvalStatus!=='APPROVED'||a.approval?.approvedBy!==request.ownerId||request.approved!==true||request.tool!=='openroad'
          || request.runId!==a.context.runId||request.workspaceId!==a.context.workspaceId||!exactKeys(request.parameters,['targetDigest'])||request.parameters.targetDigest!==a.bindingDigest
          || a.command!==buildLiveCaptureScript(a)||a.commandSha256!==sha256(a.command))return false;
        this.captureSessions!.assertCurrent(a.sessionRef,a.witness);return true;
      }
      if (!grant || !Number.isFinite(currentTime) || currentTime >= grant.expiresAt || canonical(request) !== grant.fingerprint || !exactKeys(request, ['ownerId','runId','workspaceId','tool','operation','approved','parameters','targetedAction'])
        || request.tool !== 'openroad' || request.operation !== PHASE4_BROKER_OPERATION || request.approved !== true) return false;
      const m = request.targetedAction;
      if (!exactKeys(m, ['actionId','templateId','templateVersion','risk','command','commandSha256','targetDigest','target'])) return false;
      assertTarget(m.target);
      const entry = this.#actions.get(m.actionId);
      return !!entry?.used && entry.action.approvalStatus === 'APPROVED' && entry.action.approval?.approvedBy === request.ownerId
        && m.templateId === phase4TemplateFor(m.target).id && m.templateVersion === phase4TemplateFor(m.target).version && m.risk === 'read_only'
        && m.target.context.ownerId === request.ownerId && m.target.context.runId === request.runId && m.target.context.workspaceId === request.workspaceId
        && canonical(m.target) === canonical(entry.action.target) && m.targetDigest === targetDigest(m.target)
        && exactKeys(request.parameters, ['targetDigest']) && request.parameters.targetDigest === m.targetDigest
        && m.command === buildPhase4Script(m.target) && m.commandSha256 === sha256(m.command) && m.command === entry.action.command;
    } catch { return false; }
  }

  admitBroker(request: ExecutionRequest): boolean {
    const grant = this.#issued.get(request);
    this.#issued.delete(request);
    if (!this.intact(request, grant)) return false;
    this.#broker.set(request, grant!);
    return true;
  }
  handoffToAdapter(request: ExecutionRequest): void {
    const grant = this.#broker.get(request);
    this.#broker.delete(request);
    if (!this.intact(request, grant)) throw new Error('No intact broker authorization.');
    this.#adapter.set(request, grant!);
  }
  consumeAdapter(request: ExecutionRequest): Phase4Target {
    const grant = this.#adapter.get(request);
    this.#adapter.delete(request);
    if (request.operation!==PHASE4_BROKER_OPERATION || !this.intact(request, grant)) throw new Error('No single-use broker-to-adapter authorization.');
    return request.targetedAction!.target;
  }
  consumeCaptureAdapter(request:ExecutionRequest):LiveCaptureAction {
    const grant=this.#adapter.get(request);this.#adapter.delete(request);
    if(request.operation!==LIVE_CAPTURE_OPERATION||!this.intact(request,grant))throw new Error('No single-use live capture broker-to-adapter authorization.');
    return request.captureAction!;
  }
  finish(request: ExecutionRequest): void { this.#issued.delete(request); this.#broker.delete(request); this.#adapter.delete(request); }

  verifyResult(request: ExecutionRequest, result: ExecutionResult): boolean {
    if(request.operation===LIVE_CAPTURE_OPERATION)return verifyCollectedResult(request,result);
    const target = request.targetedAction!.target;
    if (!target.reconstruction && result.reconstruction !== undefined) return false;
    if (target.reconstruction && result.identityFailure !== undefined) return false;
    if (result.state !== 'completed') {
      if (result.targetedProof !== undefined || result.artifacts.length !== 0) return false;
      if (target.reconstruction) {
        return canonical(result.reconstruction) === canonical(reconstructionFailure(target, result.stdout, result.stderr, result.reason || 'Targeted execution failed.'));
      }
      if (!result.identityFailure?.verifiedLevel) return true;
      // A partial verification claim on a failed result still needs native proof.
      // Recompute it from separate channels rather than trusting adapter metadata.
      try { verifyPhase4Output(result.stdout, request.targetedAction!.target, result.stderr); }
      catch (error) {
        return error instanceof PathIdentityError && error.endpointTargetVerified === true
          && result.identityFailure.nativeExitCode === 0
          && canonical(pathIdentityFailure(error, 0)) === canonical(result.identityFailure);
      }
      return false;
    }
    try {
      const proof = verifyPhase4Output(result.stdout, request.targetedAction!.target, result.stderr);
      return result.exitCode === 0 && canonical(proof) === canonical(result.targetedProof)
        && (!target.reconstruction || canonical(reconstructionResult(result.stdout, result.stderr, target)) === canonical(result.reconstruction));
    } catch { return false; }
  }
}
