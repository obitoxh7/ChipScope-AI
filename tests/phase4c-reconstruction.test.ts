import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EdaBroker, type EdaAdapter, type EdaTool, type ExecutionRequest, type ExecutionResult } from '../server/edaBroker';
import { assertTarget, canonical, PHASE4_OPERATION, selectionFor, sha256, targetDigest } from '../server/phase4Target';
import { buildPhase4Script, verifyPhase4Output } from '../server/phase4Template';
import { RECONSTRUCTION_POLICY, RECONSTRUCTION_STEPS, RECONSTRUCTION_SOURCE_FILE, RECONSTRUCTION_TIMEOUT_MS, RECONSTRUCTION_MAX_OUTPUT, assertReconstruction, deriveReconstructionContract, reconstructionResult, verifyReconstructionInputs } from '../server/phase4Reconstruction';
import { executePhase4, phase4DockerArgs } from '../server/phase4Executor';
import { reconstructionFixture, reconstructionOutput, syntheticReconstructionAuthority } from './helpers/phase4cSynthetic';

function prepared() {
  const p = syntheticReconstructionAuthority(), target = p.fixture.target;
  const intent = { operation: PHASE4_OPERATION, tool: 'openroad', context: target.context, selection: selectionFor(target), reconstructionPolicy: RECONSTRUCTION_POLICY };
  const result = p.authority.prepare(target.context.ownerId, intent);
  assert.equal(result.status, 'VALIDATED_TEMPLATE');
  if (result.status !== 'VALIDATED_TEMPLATE') throw new Error('Synthetic reconstruction preparation rejected.');
  return { ...p, intent, action: result.action };
}
function issued(p: ReturnType<typeof prepared>) {
  return p.authority.authorize(p.action.context.ownerId, p.action.id, { approved: true, context: p.action.context, targetDigest: p.action.parameters.targetDigest }).request;
}
test('Phase 4C contract binds original source, recipe, context, tool and unresolved components', () => {
  const p = prepared(), c = p.action.target.reconstruction!;
  assertTarget(p.action.target); assert.equal(c.sourceCheckpoint.stage, 'cts'); assert.equal(c.sourceCheckpoint.sha256, sha256(p.fixture.source));
  assert.equal(c.state, 'RECONSTRUCTION_REQUESTED'); assert.equal(c.parasiticMethod, 'global_routing');
  assert.equal(p.action.template.version, 4); assert.equal(p.action.approvalStatus, 'PENDING');
  assert.deepEqual(c.persistedState, { sourceCheckpoint: 'AVAILABLE', originalEstimatedSpef: 'MISSING', originalSegments: 'MISSING', runtimeInventory: 'AMBIGUOUS' });
  assert.ok(c.unresolved.includes('ORIGINAL_RUNTIME_INVENTORY_AMBIGUOUS')); assert.equal(p.action.target.identity, undefined);
});
for (const key of ['source','liberty','sdc','rc'] as const) test(`Phase 4C rejects ${key} checksum mismatch before any native call`, async () => {
  const p = prepared(), request = issued(p); assert.equal(p.authority.admitBroker(request), true); p.authority.handoffToAdapter(request);
  if (key === 'source') p.fixture.source[0] ^= 1;
  else { const ref = p.fixture.target.artifacts[key]; p.fixture.capture.bytes[ref.file] = Buffer.from('ALTERED SYNTHETIC INPUT'); }
  let calls = 0;
  const result = await executePhase4(request, p.authority, async () => { calls++; throw new Error('No native execution allowed'); });
  assert.equal(calls, 0); assert.equal(result.state, 'failed'); assert.equal(result.reconstruction?.level, 'RECONSTRUCTION_UNSUPPORTED');
});
for (const key of ['design','runId','stage','corner','mode','scenario'] as const) test(`Phase 4C rejects wrong ${key}`, () => {
  const p = prepared(); assert.equal(p.authority.prepare(p.action.context.ownerId, { ...p.intent, context: { ...p.intent.context, [key]: 'other' } }).status, 'REJECTED');
});
test('Phase 4C missing source checkpoint bytes fail closed', () => {
  const f = reconstructionFixture(); assert.throws(() => verifyReconstructionInputs(f.target, f.capture, Buffer.alloc(0)), /4_cts.odb checksum/);
});
test('Phase 4C missing native route availability or guide coverage cannot pass', () => {
  const { target } = reconstructionFixture(), output = reconstructionOutput(target);
  for (const changed of [output.replace(':1:10:8:24:', ':0:10:8:24:'), output.replace(':1:10:8:24:', ':1:10:0:0:'), output.replace(/^CHIPSCOPE_RECONSTRUCTION_ROUTES:.*\n/m, '')]) assert.throws(() => reconstructionResult(changed, '', target));
});
test('Phase 4C missing parasitic completion and unsupported method cannot pass', () => {
  const { target } = reconstructionFixture();
  assert.throws(() => reconstructionResult(reconstructionOutput(target).replace(/^CHIPSCOPE_RECONSTRUCTION_STEP:.*:parasitics_estimated\n/m, ''), '', target));
  const copy = structuredClone(target); Object.assign(copy.reconstruction!, { parasiticMethod: 'detailed_routing' }); assert.throws(() => assertTarget(copy));
});
test('Phase 4C rejects placement-parasitic fallback', () => {
  const f = reconstructionFixture(), copy = structuredClone(f.target); Object.assign(copy.reconstruction!, { parasiticMethod: 'placement' });
  assert.throws(() => assertReconstruction(copy));
  const ref = f.target.artifacts.script; const text = f.capture.bytes[ref.file].toString('utf8').replace('estimate_parasitics -global_routing','estimate_parasitics -placement');
  f.capture.bytes[ref.file] = Buffer.from(text); assert.throws(() => deriveReconstructionContract(f.base, f.capture));
});
for (const substitute of ['6_final.spef','5_1_grt.odb','state.odb']) test(`Phase 4C refuses ${substitute} source substitution`, () => {
  const { target } = reconstructionFixture(), copy = structuredClone(target); Object.assign(copy.reconstruction!.sourceCheckpoint, { file: substitute }); assert.throws(() => assertTarget(copy));
});
for (const field of ['recipe','router','tool'] as const) test(`Phase 4C ${field} mutation after approval cannot transfer authorization`, () => {
  const p = prepared(), request = issued(p), copy: ExecutionRequest = JSON.parse(JSON.stringify(request));
  const c = copy.targetedAction!.target.reconstruction!;
  if (field === 'recipe') c.recipe.id = sha256('ALTERED RECIPE');
  if (field === 'router') Object.assign(c.router, { adjustment: 0.1 });
  if (field === 'tool') c.tool.imageId = `sha256:${sha256('OTHER TOOL')}`;
  assert.equal(p.authority.admitBroker(copy), false); assert.throws(() => assertTarget(copy.targetedAction!.target));
  assert.equal(p.authority.admitBroker(request), true); p.authority.handoffToAdapter(request); p.authority.consumeAdapter(request); assert.throws(() => p.authority.consumeAdapter(request));
});
test('Phase 4C matching historical slack never yields exact reconstruction or original path identity', () => {
  const { target } = reconstructionFixture(), output = reconstructionOutput(target, -0.5332);
  const result = reconstructionResult(output, '', target), proof = verifyPhase4Output(output, target);
  assert.equal(result.level, 'PARTIAL_STATE_RECONSTRUCTED'); assert.equal(result.pathIdentity, 'ENDPOINT_TARGET_VERIFIED');
  assert.equal(proof.identityVerification.level, 'ENDPOINT_TARGET_VERIFIED'); assert.ok(result.unresolved.length);
});
test('Phase 4C different finite slack still yields partial reconstruction', () => {
  const { target } = reconstructionFixture(); assert.equal(reconstructionResult(reconstructionOutput(target, 2.75), '', target).level, 'PARTIAL_STATE_RECONSTRUCTED');
});
test('Phase 4C rejects duplicate, reordered, cross-target and stderr reconstruction proof', () => {
  const { target } = reconstructionFixture(), output = reconstructionOutput(target), step = `CHIPSCOPE_RECONSTRUCTION_STEP:${targetDigest(target)}:${RECONSTRUCTION_STEPS[0]}`;
  for (const bad of [output + '\n' + step, output.replace(step, step.replace('inputs_verified','liberty_loaded')), output.replace(step, step.replace(targetDigest(target),'0'.repeat(64)))]) assert.throws(() => reconstructionResult(bad, '', target));
  assert.throws(() => reconstructionResult(output, step, target)); assert.throws(() => verifyPhase4Output(output, target, '[ERROR STA-1] failed'));
});
test('Phase 4C rejects contradictory timing values and missing native units', () => {
  const { target } = reconstructionFixture(), output = reconstructionOutput(target);
  assert.throws(() => reconstructionResult(output.replace(' -1.0000 data arrival time',' -5.0000 data arrival time'), '', target));
  assert.throws(() => reconstructionResult(output.replace(' time 1ns',' time 1ps'), '', target));
});
test('Phase 4C trusted script uses original CTS and exactly one original routing/parasitic/report operation', () => {
  const { target } = reconstructionFixture(), script = buildPhase4Script(target);
  assert.match(script, /global_route -congestion_iterations 1 -allow_congestion/); assert.equal(script.match(/^global_route /gm)?.length, 1);
  assert.equal(script.match(/^estimate_parasitics /gm)?.length, 1); assert.match(script, /estimate_parasitics -global_routing/);
  assert.match(script, /-group_path_count 100 -endpoint_path_count 1 -fields \{slew cap input net fanout\} -format full_clock_expanded -digits 4/);
  assert.equal(script.match(/^read_db /gm)?.length, 1); assert.ok(!script.includes('-placement')); assert.ok(!script.includes('read_spef'));
  const args = phase4DockerArgs(target.imageId, 'C:\\synthetic', 'chipscope-phase4-abcd', true);
  assert.ok(args.includes('--pull=never')); assert.ok(args.includes('none')); assert.ok(args.includes('-no_settings')); assert.ok(args.includes('-threads'));
  assert.ok(args.includes('C:\\synthetic:/work:ro')); assert.ok(args.some(a => a.endsWith(':/capture:rw')));
});
test('Phase 4C caller-provided source, recipe, settings, or combined path upgrade intents are refused', () => {
  const p = prepared();
  for (const extra of [{ sourceCheckpoint: '5_1_grt.odb' }, { recipe: 'anything' }, { router: { adjustment: 0.1 } }, { identityPolicy: 'ORIGINAL_PATH_V1' }]) assert.equal(p.authority.prepare(p.action.context.ownerId, { ...p.intent, ...extra }).status, 'REJECTED');
});
test('Phase 4C broker independently rejects false exact state or original path claims', async () => {
  for (const attack of ['exact','path','missing-reconstruction']) {
    const p = prepared();
    const broker = new EdaBroker(new Map<EdaTool, EdaAdapter>([['openroad', {
      capability: async () => ({ tool: 'openroad' as const, available: true, operations: ['inspect_setup_path_endpoint'] }),
      execute: async (request: ExecutionRequest) => {
        const target = p.authority.consumeAdapter(request), stdout = reconstructionOutput(target), result = reconstructionResult(stdout, '', target), proof = verifyPhase4Output(stdout, target);
        const reconstruction = attack === 'missing-reconstruction' ? undefined : { ...result, ...(attack === 'exact' ? { level: 'EXACT_STATE_RECONSTRUCTED' } : { pathIdentity: 'ORIGINAL_PATH_VERIFIED' }) };
        return { id: 'synthetic-result', tool: 'openroad' as const, state: 'completed' as const, startedAt: '2026-10-04T00:00:00Z', finishedAt: '2026-10-04T00:00:01Z', exitCode: 0, stdout, stderr: '', artifacts: ['synthetic-artifact'], targetedProof: proof, reconstruction } as unknown as ExecutionResult;
      },
    }]]), undefined, p.authority);
    assert.equal((await broker.execute(issued(p))).state, 'failed');
  }
});
test('Phase 4C canonical JSON retains reconstruction identity but cannot transfer capability', () => {
  const p = prepared(), copy = structuredClone(p.action.target); assert.equal(targetDigest(copy), targetDigest(p.action.target));
  assert.equal(canonical(copy.reconstruction), canonical(p.action.target.reconstruction)); assert.equal(p.authority.admitBroker(JSON.parse(JSON.stringify(issued(p)))), false);
});
test('Phase 4C stages verified CTS bytes before source mutation and accepts a genuine partial-result shape', async () => {
  const p = prepared(), request = issued(p); assert.equal(p.authority.admitBroker(request), true); p.authority.handoffToAdapter(request);
  let launches = 0;
  const result = await executePhase4(request, p.authority, async (args, timeout, maximum) => {
    if (args[0] === 'image') { p.fixture.source[0] ^= 1; return { exitCode: 0, stdout: p.action.target.imageId, stderr: '' }; }
    assert.equal(timeout, RECONSTRUCTION_TIMEOUT_MS); assert.equal(maximum, RECONSTRUCTION_MAX_OUTPUT);
    const mount = args[args.indexOf('-v') + 1], staged = mount.slice(0, -':/work:ro'.length);
    assert.equal(sha256(readFileSync(join(staged, RECONSTRUCTION_SOURCE_FILE))), p.action.target.reconstruction!.sourceCheckpoint.sha256);
    assert.equal(sha256(readFileSync(join(staged, 'diagnostic.tcl'))), p.action.commandSha256);
    writeFileSync(join(staged, 'capture', 'openroad-phase2-timing.rpt'), 'SYNTHETIC GENERATED REPORT'); launches++;
    return { exitCode: 0, stdout: reconstructionOutput(p.action.target, 2.75), stderr: '[WARNING TEST-1] synthetic warning' };
  });
  assert.equal(launches, 1); assert.equal(result.state, 'completed'); assert.equal(result.reconstruction?.level, 'PARTIAL_STATE_RECONSTRUCTED');
  assert.equal(p.authority.verifyResult(request, result), true);
});
