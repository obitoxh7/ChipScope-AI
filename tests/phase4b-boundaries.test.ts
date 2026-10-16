import assert from 'node:assert/strict';
import test from 'node:test';
import { EdaBroker, type ExecutionRequest } from '../server/edaBroker';
import { Phase4Authorization } from '../server/phase4Authorization';
import { LocalPhase4EvidenceResolver } from '../server/phase4Evidence';
import { ORIGINAL_PATH_POLICY } from '../server/phase4PathIdentity';
import { canonical, immutable, PHASE4_OPERATION, selectionFor, sha256, targetDigest, type Phase4Target } from '../server/phase4Target';
import { buildPhase4Script, verifyPhase4Output } from '../server/phase4Template';
import { syntheticOutput, syntheticTarget } from './helpers/phase4Synthetic';
import { identityReport, originalOutput, originalTarget } from './helpers/phase4bSynthetic';

class SyntheticResolver extends LocalPhase4EvidenceResolver {
  readonly original = immutable(originalTarget());
  override resolve(ownerId: string, selection: unknown, context: unknown): Phase4Target {
    const target = syntheticTarget();
    assert.equal(ownerId, target.context.ownerId); assert.equal(canonical(selection), canonical(selectionFor(target))); assert.equal(canonical(context), canonical(target.context));
    return immutable(target);
  }
  override resolveOriginal(ownerId: string, selection: unknown, context: unknown): Phase4Target {
    this.resolve(ownerId, selection, context); return this.original;
  }
}
function prepared(original = true, resolver = new SyntheticResolver()) {
  const authority = new Phase4Authorization(resolver), target = syntheticTarget();
  const intent = { operation: PHASE4_OPERATION, tool: 'openroad', selection: selectionFor(target), context: target.context };
  const result = authority.prepare(target.context.ownerId, original ? { ...intent, identityPolicy: ORIGINAL_PATH_POLICY } : intent);
  assert.equal(result.status, 'VALIDATED_TEMPLATE');
  if (result.status !== 'VALIDATED_TEMPLATE') throw new Error('Synthetic preparation failed.');
  return { authority, action: result.action, owner: target.context.ownerId, intent };
}
function issue(p: ReturnType<typeof prepared>) {
  return p.authority.authorize(p.owner, p.action.id, { approved: true, context: p.action.context, targetDigest: p.action.parameters.targetDigest });
}

test('Phase 4B explicit original request binds a distinct template, target and action without changing 4A', () => {
  const p = prepared(), endpoint = p.authority.prepare(p.owner, p.intent);
  assert.equal(endpoint.status, 'VALIDATED_TEMPLATE');
  if (endpoint.status !== 'VALIDATED_TEMPLATE') throw new Error('Endpoint preparation failed.');
  assert.equal(endpoint.action.template.version, 2); assert.equal(p.action.template.version, 3);
  assert.notEqual(endpoint.action.id, p.action.id); assert.notEqual(endpoint.action.parameters.targetDigest, p.action.parameters.targetDigest);
  assert.ok(!endpoint.action.command.includes('-fields {input}')); assert.ok(p.action.command.includes('-fields {input}'));
  assert.throws(() => p.authority.authorize(p.owner, p.action.id, { approved: true, context: p.action.context, targetDigest: endpoint.action.parameters.targetDigest }));
});
test('Phase 4B resolver cannot silently fall back to endpoint success for an original request', () => {
  class DowngradingResolver extends SyntheticResolver { override resolveOriginal() { return syntheticTarget(); } }
  const authority = new Phase4Authorization(new DowngradingResolver()), target = syntheticTarget();
  const result = authority.prepare(target.context.ownerId, { operation: PHASE4_OPERATION, tool: 'openroad', selection: selectionFor(target), context: target.context, identityPolicy: ORIGINAL_PATH_POLICY });
  assert.equal(result.status, 'REJECTED');
});
test('Phase 4B echoed correct target markers cannot verify a different actual report topology/clock', () => {
  const target = originalTarget();
  assert.throws(() => verifyPhase4Output(originalOutput(target), target), /UNSUPPORTED/);
  for (const body of [identityReport().replaceAll('via/','other/'), identityReport().replaceAll('launch_clock','other_clock')]) assert.throws(() => verifyPhase4Output(originalOutput(target, body), target), /TARGET_MISMATCH/);
  assert.equal(verifyPhase4Output(syntheticOutput(syntheticTarget()), syntheticTarget()).identityVerification.level, 'ENDPOINT_TARGET_VERIFIED');
  assert.throws(() => verifyPhase4Output(syntheticOutput(target), target));
});
test('Phase 4B stderr errors and every stderr proof fragment are refused; warnings remain acceptable', () => {
  const target = syntheticTarget(), stdout = syntheticOutput(target);
  assert.equal(verifyPhase4Output(stdout, target, '[WARNING STA-0001] example warning\nWarning: another warning\n').identityVerification.level, 'ENDPOINT_TARGET_VERIFIED');
  for (const stderr of ['[ERROR STA-0001] failed','Error: failed','FATAL failed','couldn\'t read input','CHIPSCOPE_PHASE4_GARBAGE',stdout.split('\n')[1],'\n[OUTPUT_TRUNCATED]']) assert.throws(() => verifyPhase4Output(stdout, target, stderr));
  const lines = stdout.split('\n'); assert.throws(() => verifyPhase4Output(lines.slice(1).join('\n'), target, lines[0]));
});
test('Phase 4B unsafe proof ordering and source-metadata masquerading as a native trace fail closed', () => {
  const target = syntheticTarget(), stdout = syntheticOutput(target), lines = stdout.split('\n');
  for (const candidate of [[...lines.slice(1,3),lines[0],...lines.slice(3)].join('\n'), [...lines.slice(0,-1),lines[0],lines.at(-1)].join('\n')]) assert.throws(() => verifyPhase4Output(candidate, target));
  assert.throws(() => verifyPhase4Output(originalOutput(originalTarget(), identityReport().replace(' 0.01 0.11 v via/A (INV)',' source timingPathId: synthetic-report:path:1')), originalTarget()));
  // Role-labelled object proofs can exchange order without changing identity.
  assert.equal(verifyPhase4Output([lines[1],lines[0],...lines.slice(2)].join('\n'), target).identityVerification.level, 'ENDPOINT_TARGET_VERIFIED');
});
test('Phase 4B JSON roundtrip/key order preserves target/action identity but never transfers capability', () => {
  const p = prepared(), roundtrip: Phase4Target = JSON.parse(JSON.stringify(p.action.target));
  const reordered = Object.fromEntries(Object.entries(roundtrip).reverse()) as unknown as Phase4Target;
  assert.equal(targetDigest(roundtrip), targetDigest(p.action.target)); assert.equal(targetDigest(reordered), targetDigest(p.action.target));
  assert.equal(buildPhase4Script(reordered), p.action.command);
  const other = prepared(); assert.equal(other.action.id, p.action.id);
  const { request } = issue(p), copy: ExecutionRequest = JSON.parse(JSON.stringify(request));
  assert.equal(p.authority.admitBroker(copy), false); assert.equal(p.authority.admitBroker(request), true);
  p.authority.handoffToAdapter(request); assert.equal(p.authority.consumeAdapter(request).identity?.requiredLevel, 'ORIGINAL_PATH_VERIFIED');
  assert.throws(() => p.authority.consumeAdapter(request)); assert.throws(() => issue(p));
});
test('Phase 4B broker independently rejects dishonest successful proof or fatal stderr', async () => {
  for (const attack of ['forged-original','wrong-endpoint','stderr','downgraded-level']) {
    const p = prepared(attack === 'forged-original' || attack === 'downgraded-level');
    const broker = new EdaBroker(new Map([['openroad', {
      capability: async () => ({ tool: 'openroad' as const, available: true, operations: ['inspect_setup_path_endpoint'] }),
      execute: async (request: ExecutionRequest) => {
        const target = p.authority.consumeAdapter(request), stdout = target.identity ? originalOutput(target) : syntheticOutput(target);
        const proof = target.identity ? {
          targetDigest: targetDigest(target), commandSha256: p.action.commandSha256, stdoutSha256: sha256(stdout),
          nativeIdentity: { startpoint: target.startpoint, startpointKind: target.startpointKind, endpoint: target.endpoint, endpointKind: target.endpointKind, group: target.group, pathType: 'max' as const },
          analysisState: 'reopened-capture-not-equivalent' as const, identityVerification: { policyVersion: 1 as const, level: 'ORIGINAL_PATH_VERIFIED' as const, nativeDiscriminators: target.identity.discriminators },
        } : verifyPhase4Output(stdout, target);
        return { id: 'synthetic-result', tool: 'openroad' as const, state: 'completed' as const, startedAt: '2026-10-04T00:00:00Z', finishedAt: '2026-10-04T00:00:01Z', exitCode: 0,
          stdout: attack === 'wrong-endpoint' ? stdout.replace(`Endpoint: ${target.endpoint}`, 'Endpoint: other') : stdout, stderr: attack === 'stderr' ? '[ERROR STA-001] failed' : '', artifacts: ['synthetic-artifact'],
          targetedProof: attack === 'downgraded-level' ? { ...proof, identityVerification: { policyVersion: 1 as const, level: 'ENDPOINT_TARGET_VERIFIED' as const } } : proof };
      },
    }]]), undefined, p.authority);
    assert.equal((await broker.execute(issue(p).request)).state, 'failed');
  }
});
test('Phase 4B failed adapter results cannot carry an unverified endpoint-level identity claim', async () => {
  for (const attack of ['partial-level', 'success-proof']) {
  const p = prepared();
  const broker = new EdaBroker(new Map([['openroad', {
    capability: async () => ({ tool: 'openroad' as const, available: true, operations: ['inspect_setup_path_endpoint'] }),
    execute: async (request: ExecutionRequest) => {
      p.authority.consumeAdapter(request);
      return { id: 'synthetic-failure', tool: 'openroad' as const, state: 'failed' as const, startedAt: '2026-10-04T00:00:00Z', finishedAt: '2026-10-04T00:00:01Z', exitCode: 1,
        stdout: 'OpenROAD unknown', stderr: '', artifacts: [],
        ...(attack === 'partial-level'
          ? { identityFailure: { state: 'TARGET_MISMATCH' as const, reason: 'unproven', verifiedLevel: 'ENDPOINT_TARGET_VERIFIED' as const, nativeExitCode: 0 } }
          : { targetedProof: verifyPhase4Output(syntheticOutput(syntheticTarget()), syntheticTarget()) }) };
    },
  }]]), undefined, p.authority);
  const result = await broker.execute(issue(p).request);
  assert.equal(result.state, 'failed'); assert.equal(result.identityFailure, undefined); assert.equal(result.targetedProof, undefined);
  }
});
