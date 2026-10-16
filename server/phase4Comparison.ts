import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { NUMBER_TOKEN, normalizeEngineeringQuantity } from '../src/lib/evidenceContract';
import { compareTimingObservations, TIMING_CLAIMS, TIMING_COMPARISON_POLICY, type QueryPopulation, type TimingAnalysisConditions, type TimingComparisonRequest, type TimingComparisonResult, type TimingObservation } from '../src/lib/engineering/timingComparison';
import { LOCAL_PHASE4_REGISTRATION, readVerifiedCapture, LocalPhase4EvidenceResolver, type CaptureRegistration } from './phase4Evidence';
import { Phase4Authorization, type Phase4Dispatch } from './phase4Authorization';
import { deriveReconstructionContract, reconstructionResult } from './phase4Reconstruction';
import { verifyPhase4Output } from './phase4Template';
import { assertTarget, canonical, exactKeys, immutable, nativeHeader, nativeKind, PHASE4_BROKER_OPERATION, PHASE4_OPERATION, phase4TemplateFor, sameContext, sha256, targetDigest, type Phase4Target } from './phase4Target';
import type { ExecutionRequest } from './edaBroker';

export const ORIGINAL_TIMING_REFERENCE = 'phase2-original-setup-witness';
export const REPLAY_TIMING_REFERENCE = 'phase4c-replay-setup-witness';
export interface TimingComparisonRegistration {
  capture: CaptureRegistration;
  replay: { file: string; sha256: string };
}
export const LOCAL_TIMING_COMPARISON_REGISTRATION: TimingComparisonRegistration = immutable({ capture: LOCAL_PHASE4_REGISTRATION,
  replay: { file: resolve(process.cwd(),'.verification','phase4c-real-im54hW','dispatch.json'), sha256: '763a50f18489a982fedfb4621a7e93e69e918fc170f8b7a5c4a74da1cea5e735' } });

/** Deployment-owned registration pins the previously validated broker result.
 * JSON proof alone is never authority, nor is it an execution capability. */
class ComparisonEvidenceError extends Error {
  constructor(readonly code: string) { super(code); }
}
function need(condition: unknown, code: string): asserts condition { if (!condition) throw new ComparisonEvidenceError(code); }

/** Call only for evidence whose action/template/native proof is verified.
 * This normalizes the existing trusted templates; it parses no caller Tcl. */
export function queryPopulationForTarget(target: Phase4Target): QueryPopulation {
  assertTarget(target);
  return target.reconstruction ? { kind: 'ENDPOINT_WORST' } : { kind: 'STARTPOINT_TO_ENDPOINT', startpoint: target.startpoint, startpointKind: target.startpointKind };
}
const seal = (data: Omit<TimingObservation,'id'>): TimingObservation => immutable({ ...data, id: sha256(canonical(data)) });

/** Read-only adapter. No tool, execution operation, storage system or public
 * observation-import API. Its constructor is trusted deployment configuration. */
export class Phase4TimingComparison {
  readonly #registration: TimingComparisonRegistration;
  constructor(registration: TimingComparisonRegistration = LOCAL_TIMING_COMPARISON_REGISTRATION) {
    this.#registration = immutable(structuredClone(registration));
  }
  references(ownerId: string) {
    need(ownerId === this.#registration.capture.context.ownerId,'AUTHENTICATED_OWNER_MISMATCH');
    return immutable({ policy: TIMING_COMPARISON_POLICY, version: 1 as const, baselineRef: ORIGINAL_TIMING_REFERENCE, candidateRef: REPLAY_TIMING_REFERENCE, claims: [...TIMING_CLAIMS] });
  }
  compare(ownerId: string, input: unknown): TimingComparisonResult {
    const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string,unknown> : {};
    const text = (key: string, fallback: string) => typeof raw[key] === 'string' && (raw[key] as string).length <= 512 ? raw[key] as string : fallback;
    const request = { policy: TIMING_COMPARISON_POLICY, version: 1 as const, claim: text('claim','UNSUPPORTED_TIMING_CLAIM') as TimingComparisonRequest['claim'], baselineRef: text('baselineRef','INVALID_BASELINE_REFERENCE'), candidateRef: text('candidateRef','INVALID_CANDIDATE_REFERENCE') };
    try {
      need(ownerId === this.#registration.capture.context.ownerId,'AUTHENTICATED_OWNER_MISMATCH');
      need(exactKeys(input,['policy','version','claim','baselineRef','candidateRef']),'CALLER_METADATA_REFUSED');
      need(input.policy === TIMING_COMPARISON_POLICY && input.version === 1,'UNSUPPORTED_COMPARISON_POLICY');
      need(TIMING_CLAIMS.includes(input.claim as TimingComparisonRequest['claim']),'UNSUPPORTED_TIMING_CLAIM');
      need([ORIGINAL_TIMING_REFERENCE,REPLAY_TIMING_REFERENCE].includes(request.baselineRef) && [ORIGINAL_TIMING_REFERENCE,REPLAY_TIMING_REFERENCE].includes(request.candidateRef),'UNREGISTERED_OBSERVATION_REFERENCE');
      const observations = this.resolveRegisteredPair();
      return compareTimingObservations(request,{ baseline: observations[request.baselineRef], candidate: observations[request.candidateRef] });
    } catch (error) {
      return compareTimingObservations(request,{ reasons: [error instanceof ComparisonEvidenceError ? error.code : 'TRUSTED_EVIDENCE_UNAVAILABLE_OR_INVALID'] });
    }
  }
  private resolveRegisteredPair(): Record<string,TimingObservation> {
    const registration = this.#registration;
    let bytes: Buffer;
    try {
      need(statSync(registration.replay.file).size <= 1024 * 1024,'RESULT_REFERENCE_INVALID');
      bytes = readFileSync(registration.replay.file);
    } catch (error) { if (error instanceof ComparisonEvidenceError) throw error; throw new ComparisonEvidenceError('RESULT_REFERENCE_UNAVAILABLE'); }
    need(/^[a-f0-9]{64}$/.test(registration.replay.sha256) && sha256(bytes) === registration.replay.sha256,'RESULT_REFERENCE_INTEGRITY_FAILURE');
    const saved = JSON.parse(bytes.toString('utf8')) as Phase4Dispatch;
    const capture = readVerifiedCapture(registration.capture), a = saved.action, t = a.target, e = saved.execution;
    assertTarget(t);
    need(saved.executionStatus === 'EXECUTED' && e.state === 'completed' && e.exitCode === 0,'NATIVE_RESULT_NOT_COMPLETED');
    need(a.operation === PHASE4_OPERATION && a.tool === 'openroad' && a.template.version === 4 && canonical(a.template) === canonical(phase4TemplateFor(t)) && !!t.reconstruction,'RESULT_TEMPLATE_UNSUPPORTED');
    need(t.packageManifestSha256 === capture.manifestSha256 && canonical(t.artifacts) === canonical(capture.manifest.artifacts) && sameContext(t.context,capture.context)
      && canonical(t.engineeringContext) === canonical(capture.manifest.context) && t.captureId === capture.manifest.capture.captureId,'RESULT_CAPTURE_OR_CONTEXT_MISMATCH');
    const contract = deriveReconstructionContract(t,capture);
    need(canonical(contract) === canonical(t.reconstruction),'ANALYSIS_RECIPE_UNPROVEN');
    need(a.validationStatus === 'VALIDATED_TEMPLATE' && a.risk === 'read_only' && a.approvalStatus === 'APPROVED' && a.approval?.approvedBy === t.context.ownerId
      && canonical(a.context) === canonical(t.context) && canonical(a.finding) === canonical(t.finding),'RESULT_ATTRIBUTION_INVALID');
    need(a.parameters.targetDigest === targetDigest(t) && a.commandSha256 === sha256(a.command)
      && a.id === `action4-${sha256(canonical({ operation: a.operation, tool: a.tool, template: a.template, target: t, commandSha256: a.commandSha256 }))}`,'RESULT_ACTION_INTEGRITY_FAILURE');
    const times = [a.approval!.approvedAt,e.startedAt,e.finishedAt].map(Date.parse);
    need(times.every(Number.isFinite) && times[0] <= times[1] && times[1] <= times[2],'RESULT_EXECUTION_PROVENANCE_INVALID');
    need(canonical(saved.attribution) === canonical({ actionId:a.id,findingId:a.finding.id,evidenceRefs:[...t.evidenceRefs],context:a.context,target:t,targetDigest:a.parameters.targetDigest,commandSha256:a.commandSha256,approval:a.approval }),'RESULT_ATTRIBUTION_INVALID');
    const request: ExecutionRequest = { ownerId:t.context.ownerId,runId:t.context.runId,workspaceId:t.context.workspaceId,tool:'openroad',operation:PHASE4_BROKER_OPERATION,approved:true,parameters:a.parameters,
      targetedAction:{ actionId:a.id,templateId:a.template.id,templateVersion:a.template.version,risk:'read_only',command:a.command,commandSha256:a.commandSha256,targetDigest:a.parameters.targetDigest,target:t } };
    need(new Phase4Authorization(new LocalPhase4EvidenceResolver(registration.capture)).verifyResult(request,e),'NATIVE_RESULT_PROOF_INVALID');
    const proof = verifyPhase4Output(e.stdout,t,e.stderr), reconstructed = reconstructionResult(e.stdout,e.stderr,t);
    need(e.artifacts.length === 1 && e.artifacts[0] === `openroad-targeted-${proof.stdoutSha256}`,'RESULT_ARTIFACT_ATTRIBUTION_INVALID');

    const original = capture.bytes[t.artifacts.timing.file].toString('utf8'), originalLines = original.split(/\r?\n/), p = t.provenance;
    const originalBlock = originalLines.slice(p.sourceLineStart-1,p.sourceLineEnd).join('\n');
    const start = nativeHeader(originalBlock,'Startpoint'), end = nativeHeader(originalBlock,'Endpoint');
    need(start.name === t.startpoint && nativeKind(start.description) === t.startpointKind && end.name === t.endpoint && nativeKind(end.description) === t.endpointKind
      && originalBlock.split('\n').filter(l=>l === `Path Group: ${t.group}`).length === 1 && originalBlock.split('\n').filter(l=>l === 'Path Type: max').length === 1,'BASELINE_TARGET_PROVENANCE_INVALID');
    const slackPattern = new RegExp(`^\\s*(${NUMBER_TOKEN})\\s+slack\\s+\\((?:MET|VIOLATED)\\)\\s*$`,'i');
    const originalSlack = originalLines[p.slackSourceLine-1]?.match(slackPattern);
    need(originalSlack && originalBlock.split('\n').filter(l=>slackPattern.test(l)).length === 1,'BASELINE_SLACK_EVIDENCE_INVALID');
    const slack = normalizeEngineeringQuantity(originalSlack[1],'ns',capture.manifest.units.time);
    need(slack,'BASELINE_CANONICAL_SLACK_UNAVAILABLE');
    const analysis: TimingAnalysisConditions = { libertySha256:contract.inputs.liberty,sdcSha256:contract.inputs.sdc,rcSha256:contract.inputs.rc,
      imageId:contract.tool.imageId,executableSha256:contract.tool.executableSha256,recipeId:contract.recipe.id,
      launch:{threads:contract.recipe.threads,noInit:contract.recipe.noInit,noSettings:contract.recipe.noSettings},router:structuredClone(contract.router),parasiticMethod:contract.parasiticMethod };
    const common = { sourceRunId:t.context.runId,context:structuredClone(t.context),engineeringContext:structuredClone(t.engineeringContext),implementationSha256:contract.sourceCheckpoint.sha256,
      target:{ startpoint:t.startpoint,startpointKind:t.startpointKind,endpoint:t.endpoint,endpointKind:t.endpointKind,group:t.group },queryPopulation:queryPopulationForTarget(t),analysis,
      evidenceRefs:[...reconstructed.evidenceRefs,`sha256:${capture.manifestSha256}`].sort(),limitations:[...contract.unresolved] };
    const baseline = seal({ ...common,ref:ORIGINAL_TIMING_REFERENCE,origin:'CAPTURED_REPORT',
      measurement:{quantity:'time',scope:'setup',pathDelay:'max',statistic:'minimum',value:slack.value,unit:'ns',state:'observed'},
      verification:{pathIdentity:'CAPTURED_ENDPOINT_EVIDENCE',timingState:'ORIGINAL_CAPTURE',preparation:'CAPTURE_SEQUENCE_VERIFIED'},
      provenance:{kind:'captured-report',sourceRef:`capture:${capture.manifestSha256}:${t.artifacts.timing.file}`,artifactSha256:t.artifacts.timing.sha256,registrationSha256:capture.manifestSha256,reportSha256:t.artifacts.timing.sha256,
        sourceLineStart:p.sourceLineStart,sourceLineEnd:p.sourceLineEnd,slackSourceLine:p.slackSourceLine,parserVersion:p.parserVersion} });
    const nativeLines = e.stdout.split(/\r?\n/), begin = nativeLines.indexOf(`CHIPSCOPE_PHASE4_REPORT_BEGIN:${proof.targetDigest}`), finish = nativeLines.indexOf(`CHIPSCOPE_PHASE4_REPORT_END:${proof.targetDigest}`);
    const sourceLineStart = nativeLines.findIndex((line,i)=>i>begin && i<finish && line.startsWith('Startpoint: '))+1;
    const slackLines = nativeLines.map((line,i)=>i>begin && i<finish && slackPattern.test(line) ? i+1 : -1).filter(i=>i>0);
    need(sourceLineStart>begin+1 && finish>=sourceLineStart && slackLines.length===1,'CANDIDATE_NATIVE_PROVENANCE_INVALID');
    const candidate = seal({ ...common,ref:REPLAY_TIMING_REFERENCE,origin:'NATIVE_EXECUTION',
      measurement:{quantity:'time',scope:'setup',pathDelay:'max',statistic:'minimum',value:reconstructed.timing!.slack,unit:reconstructed.timing!.unit,state:'observed'},
      verification:{pathIdentity:proof.identityVerification.level,timingState:reconstructed.level,preparation:'NATIVE_PREREQUISITES_VERIFIED'},
      provenance:{kind:'native-stdout',sourceRef:`execution:${e.id}:stdout`,artifactSha256:proof.stdoutSha256,registrationSha256:registration.replay.sha256,reportSha256:reconstructed.nativeReportSha256!,
        sourceLineStart,sourceLineEnd:finish,slackSourceLine:slackLines[0],parserVersion:'phase4-native-report-boundary-v1',executionId:e.id,targetDigest:proof.targetDigest,commandSha256:proof.commandSha256,finishedAt:e.finishedAt} });
    return { [ORIGINAL_TIMING_REFERENCE]:baseline,[REPLAY_TIMING_REFERENCE]:candidate };
  }
}
