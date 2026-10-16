/** Invariant tests use synthetic transcripts or isolated copies of verified bytes.
 * No Docker runs here, and no frozen evidence is ever edited. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import test from 'node:test';
import type { TimingPath } from '../src/types';
import { EdaBroker, type EdaAdapter, type ExecutionRequest } from '../server/edaBroker';
import { ValidatedActionService } from '../server/validatedActions';
import { OpenRoadDockerAdapter } from '../server/openroadAdapter';
import { Phase4Authorization, PHASE4_APPROVAL_TTL_MS } from '../server/phase4Authorization';
import { LOCAL_PHASE4_REGISTRATION, LocalPhase4EvidenceResolver, readVerifiedCapture, selectPhase4Path, type VerifiedCapture } from '../server/phase4Evidence';
import { executePhase4, phase4DockerArgs, type DockerOutput, type Phase4DockerRunner } from '../server/phase4Executor';
import { assertTarget, canonical, CONTEXT_KEYS, immutable, PHASE4_OPERATION, selectionFor, sha256, type Phase4Target } from '../server/phase4Target';
import { buildPhase4Script, PHASE4_TIMEOUT_MS, tclLiteral, verifyPhase4Output } from '../server/phase4Template';
import { syntheticOutput, syntheticTarget } from './helpers/phase4Synthetic';

// This server-configured synthetic resolver is a test seam for authorization
// and adapter behavior only. Real resolver proof is in the existing real tests.
class SyntheticResolver extends LocalPhase4EvidenceResolver {
  readonly target: Phase4Target;
  constructor(target = syntheticTarget()) { super(); this.target = immutable(structuredClone(target)); }
  override witness(ownerId: string): Phase4Target {
    if (ownerId !== this.target.context.ownerId) throw new Error('Wrong synthetic owner.');
    return this.target;
  }
  override resolve(ownerId: string, selection: unknown, context: unknown): Phase4Target {
    const target = this.witness(ownerId);
    if (canonical(selection) !== canonical(selectionFor(target)) || canonical(context) !== canonical(target.context)) throw new Error('Synthetic selection mismatch.');
    return target;
  }
  override executionSnapshot(target: Phase4Target): VerifiedCapture {
    if (canonical(target) !== canonical(this.target)) throw new Error('Synthetic target mismatch.');
    const realManifest = JSON.parse(readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory, 'openroad-phase2.provenance.json'), 'utf8')) as VerifiedCapture['manifest'];
    const manifest = { ...realManifest, artifacts: structuredClone(target.artifacts) };
    const bytes = Object.fromEntries(Object.entries(target.artifacts).map(([key, ref]) => [ref.file, Buffer.from(`SYNTHETIC ${key}`)]));
    return { manifest, manifestSha256: target.packageManifestSha256, context: target.context, bytes };
  }
}
function prepared(target = syntheticTarget(), adapter?: EdaAdapter) {
  const resolver = new SyntheticResolver(target), authority = new Phase4Authorization(resolver);
  const broker = new EdaBroker(adapter ? new Map([['openroad', adapter]]) : undefined, undefined, authority);
  const service = new ValidatedActionService(broker, authority);
  const input = { operation: PHASE4_OPERATION, tool: 'openroad', selection: selectionFor(target), context: target.context };
  const result = service.prepareTargeted(target.context.ownerId, input);
  assert.equal(result.status, 'VALIDATED_TEMPLATE');
  if (result.status !== 'VALIDATED_TEMPLATE') throw new Error('Synthetic preparation was rejected.');
  return { authority, broker, service, input, action: result.action, target };
}
const approvalFor = (p: ReturnType<typeof prepared>) => ({ approved: true, context: p.target.context, targetDigest: p.action.parameters.targetDigest });
const fakeCapability = async () => ({ tool: 'openroad' as const, available: true, operations: ['inspect_setup_path_endpoint'] });

test('Phase 4A all nine execution-context dimensions fail closed before parsing', () => {
  const resolver = new LocalPhase4EvidenceResolver(), context = LOCAL_PHASE4_REGISTRATION.context;
  for (const key of CONTEXT_KEYS) assert.throws(() => resolver.resolve(context.ownerId, selectionFor(syntheticTarget()), { ...context, [key]: 'other-context' }), /cross-context/);
});
test('Phase 4A missing, duplicated and ambiguous parsed path identity cannot select a witness', () => {
  const path: TimingPath = { id: 'synthetic-path', startpoint: 'launch', endpoint: 'out', group: 'clock', slack: 1, depth: 1, action: 'REVIEW', pathType: 'Setup', provenance: { parserVersion: 'synthetic', sourceLineStart: 100, sourceLineEnd: 105, slackSourceLine: 105, excerpt: '', timingScope: 'setup', timeUnitContext: 'ns' } };
  assert.equal(selectPhase4Path([path], 0), path); // source line 100 is not array index 0
  for (const index of [-1, 1, 1.2, '0', undefined]) assert.throws(() => selectPhase4Path([path], index));
  assert.throws(() => selectPhase4Path([path, structuredClone(path)], 0), /ambiguous/);
  assert.throws(() => selectPhase4Path([path, { ...path, id: 'another-id' }], 0), /ambiguous/);
});
test('Phase 4A incomplete, fallback, hold, contradictory and pattern-group targets are rejected', () => {
  const mutations: Array<(target: Phase4Target) => void> = [
    t => { t.endpoint = ''; }, t => { t.startpoint = 'Unavailable'; }, t => { t.endpoint = '[inferred_end_reg]'; },
    t => { Object.assign(t, { timingScope: 'hold' }); }, t => { Object.assign(t, { timingScope: 'unknown' }); },
    t => { Object.assign(t, { endpointKind: 'clock' }); }, t => { t.group = '*'; }, t => { t.group = '-option'; },
    t => { t.evidenceRefs[0] = `sha256:${'0'.repeat(64)}`; }, t => { t.provenance.slackSourceLine = 999; },
  ];
  for (const mutate of mutations) { const target = syntheticTarget(); mutate(target); assert.throws(() => assertTarget(target)); }
});
test('Phase 4A names with TCL metacharacters stay values rather than executable source', () => {
  const names = ['out[3]$', 'a;b', '[exec whoami]', '{a}', 'a"b', 'a\\b', 'a*b?', '-option', 'a b'];
  for (const name of names) {
    assert.match(tclLiteral(name), /^\[encoding convertfrom utf-8 \[binary decode hex \{[a-f0-9]+\}\]\]$/);
    const target = syntheticTarget(); target.endpoint = name;
    const script = buildPhase4Script(target);
    assert.ok(script.includes(tclLiteral(name)));
    assert.ok(!script.includes(`set to_name ${name}`));
    assert.ok(!/\beval\b/.test(script));
  }
  const target = syntheticTarget(); target.endpoint = 'line\nbreak';
  assert.throws(() => buildPhase4Script(target));
});
test('Phase 4A deterministic pending preparation is immutable and invokes no adapter', () => {
  let calls = 0;
  const p = prepared(syntheticTarget(), { capability: fakeCapability, execute: async () => { calls++; throw new Error('Must not execute'); } });
  const again = p.service.prepareTargeted(p.target.context.ownerId, p.input);
  assert.equal(again.status, 'VALIDATED_TEMPLATE');
  if (again.status !== 'VALIDATED_TEMPLATE') throw new Error('Synthetic repeat preparation was rejected.');
  assert.equal(again.action.id, p.action.id); assert.equal(p.action.approvalStatus, 'PENDING'); assert.equal(calls, 0);
  assert.throws(() => { p.action.target.endpoint = 'attacker'; }, TypeError);
  assert.throws(() => { p.action.target.artifacts.timing.sha256 = '0'.repeat(64); }, TypeError);
  const changed = syntheticTarget(); changed.endpoint = 'other[3]';
  assert.notEqual(prepared(changed).action.id, p.action.id);
});
test('Phase 4A absent, false, wrong-owner and caller-attributed approval is refused', () => {
  const p = prepared();
  for (const approval of [undefined, {}, { ...approvalFor(p), approved: false }, { ...approvalFor(p), approvedBy: 'attacker' }, { ...approvalFor(p), targetDigest: '0'.repeat(64) }]) {
    assert.throws(() => p.authority.authorize(p.target.context.ownerId, p.action.id, approval));
  }
  assert.throws(() => p.authority.authorize('attacker', p.action.id, approvalFor(p)));
});
test('Phase 4A fabricated complete metadata and post-approval mutations cannot reach the broker adapter', async () => {
  let calls = 0;
  const p = prepared(syntheticTarget(), { capability: fakeCapability, execute: async () => { calls++; throw new Error('Must not execute'); } });
  const { request } = p.authority.authorize(p.target.context.ownerId, p.action.id, approvalFor(p));
  const mutations: Array<(r: ExecutionRequest) => void> = [
    () => undefined,
    r => { r.targetedAction!.target.endpoint = 'other'; }, r => { r.targetedAction!.command += '\nexec whoami'; },
    r => { Object.assign(r.targetedAction!, { templateVersion: 999 }); }, r => { r.targetedAction!.target.evidenceRefs[0] = `sha256:${'0'.repeat(64)}`; },
    r => { r.targetedAction!.target.context.corner = 'other'; }, r => { r.targetedAction!.target.packageManifestSha256 = '0'.repeat(64); },
    r => { r.ownerId = 'attacker'; },
  ];
  for (const mutate of mutations) { const copy = structuredClone(request); mutate(copy); assert.equal((await p.broker.execute(copy)).state, 'blocked'); }
  assert.equal(calls, 0); assert.throws(() => { request.targetedAction!.command += '\nexec whoami'; }, TypeError);
});
test('Phase 4A direct adapter calls are blocked even with an authentic issued approval', async () => {
  const p = prepared(); let calls = 0;
  const adapter = new OpenRoadDockerAdapter(p.authority, async () => { calls++; throw new Error('Must not invoke Docker'); });
  const { request } = p.authority.authorize(p.target.context.ownerId, p.action.id, approvalFor(p));
  assert.equal((await adapter.execute(request)).state, 'failed'); assert.equal(calls, 0);
});
test('Phase 4A issued approval expires at both broker and adapter boundaries', () => {
  for (const boundary of ['broker', 'adapter']) {
    let clock = Date.parse('2026-10-04T00:00:00Z');
    const resolver = new SyntheticResolver(), authority = new Phase4Authorization(resolver, () => new Date(clock).toISOString());
    const target = resolver.target;
    const result = authority.prepare(target.context.ownerId, { operation: PHASE4_OPERATION, tool: 'openroad', selection: selectionFor(target), context: target.context });
    if (result.status !== 'VALIDATED_TEMPLATE') throw new Error(result.reason);
    const { request } = authority.authorize(target.context.ownerId, result.action.id, { approved: true, context: target.context, targetDigest: result.action.parameters.targetDigest });
    if (boundary === 'adapter') { assert.equal(authority.admitBroker(request), true); authority.handoffToAdapter(request); }
    clock += PHASE4_APPROVAL_TTL_MS;
    if (boundary === 'broker') assert.equal(authority.admitBroker(request), false);
    else assert.throws(() => authority.consumeAdapter(request));
  }
});
test('Phase 4A concurrent dispatch and repeat preparation cannot reuse approval', async () => {
  let calls = 0;
  const p = prepared(syntheticTarget(), { capability: fakeCapability, execute: async request => {
    calls++; const target = p.authority.consumeAdapter(request), stdout = syntheticOutput(target);
    return { id: 'synthetic-result', state: 'completed', tool: 'openroad', startedAt: '2026-10-04T00:00:00Z', finishedAt: '2026-10-04T00:00:01Z', exitCode: 0, stdout, stderr: '', artifacts: ['synthetic-artifact'], targetedProof: verifyPhase4Output(stdout, target) };
  } });
  const results = await Promise.all([p.service.approveAndDispatch(p.target.context.ownerId, p.action.id, approvalFor(p)), p.service.approveAndDispatch(p.target.context.ownerId, p.action.id, approvalFor(p))]);
  assert.equal(calls, 1); assert.equal(results.filter(r => 'execution' in r && r.execution.state === 'completed').length, 1);
  assert.equal(results.filter(r => 'status' in r && r.status === 'REJECTED').length, 1);
  assert.equal(p.service.prepareTargeted(p.target.context.ownerId, p.input).status, 'REJECTED');
});
test('Phase 4A every registered artifact rejects alteration or loss in isolated copies', () => {
  const capture = readVerifiedCapture(LOCAL_PHASE4_REGISTRATION);
  const directory = mkdtempSync(join(tmpdir(), 'chipscope-phase4-test-'));
  try {
    const registration = { ...LOCAL_PHASE4_REGISTRATION, directory };
    const manifestFile = 'openroad-phase2.provenance.json';
    writeFileSync(join(directory, manifestFile), readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory, manifestFile)));
    for (const [file, bytes] of Object.entries(capture.bytes)) writeFileSync(join(directory, file), bytes);
    assert.equal(readVerifiedCapture(registration).manifestSha256, registration.manifestSha256);
    for (const ref of Object.values(capture.manifest.artifacts)) {
      const file = join(directory, ref.file), original = capture.bytes[ref.file];
      writeFileSync(file, Buffer.from('CHANGED ISOLATED TEST COPY'));
      assert.throws(() => readVerifiedCapture(registration), /Capture rejected/);
      rmSync(file); assert.throws(() => readVerifiedCapture(registration), /unavailable/);
      writeFileSync(file, original);
    }
    writeFileSync(join(directory, manifestFile), '{}'); assert.throws(() => readVerifiedCapture(registration), /manifest changed/);
  } finally {
    const rel = relative(resolve(tmpdir()), resolve(directory));
    assert.equal(rel, basename(directory)); assert.ok(rel.startsWith('chipscope-phase4-test-'));
    rmSync(directory, { recursive: true, force: true });
  }
});
test('Phase 4A Docker arguments enforce immutable local image and isolated read-only execution', () => {
  const target = syntheticTarget(), args = phase4DockerArgs(target.imageId, '/trusted/private', 'chipscope-phase4-1234-abcd');
  assert.ok(args.includes('--pull=never')); assert.equal(args[args.indexOf('--network') + 1], 'none');
  assert.ok(args.includes('--read-only')); assert.equal(args[args.indexOf('-v') + 1], '/trusted/private:/work:ro');
  assert.ok(args.includes(target.imageId)); assert.ok(!args.includes('latest')); assert.ok(!args.includes('global_route'));
  assert.throws(() => phase4DockerArgs('openroad/orfs:latest', '/trusted/private', 'chipscope-phase4-1234-abcd'));
});
test('Phase 4A adapter rejects native timeout, nonzero exit, truncation, banner and wrong target', async () => {
  const target = syntheticTarget();
  const outcomes: DockerOutput[] = [
    { exitCode: 0, stdout: syntheticOutput(target), stderr: '', timedOut: true },
    { exitCode: 1, stdout: syntheticOutput(target), stderr: 'failure' },
    { exitCode: 0, stdout: syntheticOutput(target), stderr: '', truncated: true },
    { exitCode: 0, stdout: 'OpenROAD unknown', stderr: '' },
    { exitCode: 0, stdout: syntheticOutput(target).replace('Endpoint: out[3]', 'Endpoint: other'), stderr: '' },
  ];
  for (const outcome of outcomes) {
    const p = prepared(target), { request } = p.authority.authorize(target.context.ownerId, p.action.id, approvalFor(p));
    assert.equal(p.authority.admitBroker(request), true); p.authority.handoffToAdapter(request);
    const run: Phase4DockerRunner = async (args, timeout) => {
      if (args[0] === 'image') return { exitCode: 0, stdout: target.imageId, stderr: '' };
      if (args[0] === 'rm') return { exitCode: 0, stdout: '', stderr: '' };
      assert.equal(timeout, PHASE4_TIMEOUT_MS); return outcome;
    };
    const result = await executePhase4(request, p.authority, run);
    assert.equal(result.state, 'failed'); assert.deepEqual(result.artifacts, []);
  }
});
