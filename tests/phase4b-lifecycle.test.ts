/** Real registered bytes in isolated copies. Docker execution is replaced by
 * a runner seam solely to observe launch prevention and staged-byte identity. */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { LOCAL_PHASE4_REGISTRATION, LocalPhase4EvidenceResolver, readVerifiedCapture } from '../server/phase4Evidence';
import { Phase4Authorization } from '../server/phase4Authorization';
import { executePhase4, type Phase4DockerRunner } from '../server/phase4Executor';
import { canonical, PHASE4_OPERATION, selectionFor, sha256 } from '../server/phase4Target';
import { ORIGINAL_PATH_POLICY } from '../server/phase4PathIdentity';
import { syntheticOutput } from './helpers/phase4Synthetic';

const capture = readVerifiedCapture(LOCAL_PHASE4_REGISTRATION);
const directory = mkdtempSync(join(tmpdir(), 'chipscope-phase4b-test-'));
writeFileSync(join(directory, 'openroad-phase2.provenance.json'), readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory, 'openroad-phase2.provenance.json')));
for (const [file, bytes] of Object.entries(capture.bytes)) writeFileSync(join(directory, file), bytes);
const resolver = new LocalPhase4EvidenceResolver({ ...LOCAL_PHASE4_REGISTRATION, directory });
after(() => {
  const rel = relative(resolve(tmpdir()), resolve(directory));
  assert.equal(rel, basename(directory)); assert.ok(rel.startsWith('chipscope-phase4b-test-'));
  rmSync(directory, { recursive: true, force: true });
});
function issued(original = false) {
  const target = resolver.witness('local-developer'), authority = new Phase4Authorization(resolver);
  const intent = { operation: PHASE4_OPERATION, tool: 'openroad', selection: selectionFor(target), context: target.context };
  const prepared = authority.prepare(target.context.ownerId, original ? { ...intent, identityPolicy: ORIGINAL_PATH_POLICY } : intent);
  assert.equal(prepared.status, 'VALIDATED_TEMPLATE');
  if (prepared.status !== 'VALIDATED_TEMPLATE') throw new Error('Registered evidence preparation failed.');
  const { request } = authority.authorize(target.context.ownerId, prepared.action.id, { approved: true, context: target.context, targetDigest: prepared.action.parameters.targetDigest });
  assert.equal(authority.admitBroker(request), true); authority.handoffToAdapter(request);
  return { target: prepared.action.target, authority, request };
}
test('Phase 4B cached verified resolution and approval cannot execute changed package bytes', async () => {
  for (const key of ['snapshot','placement'] as const) {
    const p = issued(), ref = capture.manifest.artifacts[key]; let runnerCalls = 0;
    try {
      writeFileSync(join(directory, ref.file), Buffer.from('ALTERED ISOLATED COPY AFTER APPROVAL'));
      const result = await executePhase4(p.request, p.authority, async () => { runnerCalls++; throw new Error('Must not launch'); });
      assert.equal(result.state, 'failed'); assert.deepEqual(result.artifacts, []); assert.equal(runnerCalls, 0);
      assert.match(result.reason || '', /checksum|capture rejected/i);
    } finally { writeFileSync(join(directory, ref.file), capture.bytes[ref.file]); }
  }
});
test('Phase 4B source changes after verified snapshot and staging cannot change mounted input bytes', async () => {
  const p = issued(), ref = capture.manifest.artifacts.snapshot;
  let mountsChecked = 0;
  const run: Phase4DockerRunner = async args => {
    if (args[0] === 'image') {
      // Snapshot already exists; change its source before temporary staging.
      writeFileSync(join(directory, ref.file), Buffer.from('SOURCE CHANGED AFTER SNAPSHOT'));
      return { exitCode: 0, stdout: p.target.imageId, stderr: '' };
    }
    assert.equal(args[0], 'run');
    // Also change a different source after staging and immediately before launch.
    writeFileSync(join(directory, capture.manifest.artifacts.liberty.file), Buffer.from('SOURCE CHANGED AFTER STAGING'));
    const mount = args[args.indexOf('-v') + 1]; assert.ok(mount.endsWith(':/work:ro'));
    const staged = mount.slice(0, -':/work:ro'.length);
    for (const key of ['snapshot','liberty','sdc','rc'] as const) assert.equal(sha256(readFileSync(join(staged, p.target.artifacts[key].file))), p.target.artifacts[key].sha256);
    assert.equal(sha256(readFileSync(join(staged, 'diagnostic.tcl'))), p.request.targetedAction!.commandSha256);
    mountsChecked++; return { exitCode: 0, stdout: syntheticOutput(p.target), stderr: '' };
  };
  try {
    const result = await executePhase4(p.request, p.authority, run);
    assert.equal(result.state, 'completed'); assert.equal(mountsChecked, 1);
    assert.notEqual(sha256(readFileSync(join(directory, ref.file))), ref.sha256);
  } finally {
    for (const key of ['snapshot','liberty'] as const) writeFileSync(join(directory, capture.manifest.artifacts[key].file), capture.bytes[capture.manifest.artifacts[key].file]);
  }
});
test('Phase 4B original target derives its required trace from registered evidence and is reverified at execution', () => {
  const p = issued(true);
  assert.ok(p.target.identity); assert.ok(p.target.identity.discriminators.points.length > 2);
  assert.equal(p.target.identity.discriminators.launchClock, 'core_clock');
  assert.equal(p.target.identity.discriminators.captureClock, 'vclk_core_clock');
  assert.equal(canonical(resolver.executionSnapshot(p.target).manifest), canonical(capture.manifest));
  assert.equal(p.request.targetedAction!.templateVersion, 3);
});
