/** Schema checks use fabricated SYNTHETIC bytes, never real-capture evidence. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { phase2CaptureFiles, phase2Sha256, validateLocalPhase2Capture, type LocalPhase2CaptureManifest } from '../server/phase2Capture';

function synthetic() {
  const context = { ownerId: 'synthetic', projectId: 'synthetic', workspaceId: 'synthetic', design: 'synthetic', runId: 'synthetic', stage: 'route', corner: 'tt', mode: 'func', scenario: 'func-tt' };
  const bytes: Record<string, Buffer> = {};
  const artifacts = Object.fromEntries(phase2CaptureFiles.map(key => {
    const file = `synthetic-${key}.txt`;
    bytes[file] = Buffer.from(`SYNTHETIC ${key}; not an EDA capture`);
    if (key === 'placement') bytes[file] = Buffer.from('DESIGN synthetic ;\nUNITS DISTANCE MICRONS 1000 ;\n');
    return [key, { file, sha256: phase2Sha256(bytes[file]) }];
  })) as LocalPhase2CaptureManifest['artifacts'];
  bytes[artifacts.oracle.file] = Buffer.from(JSON.stringify({ schemaVersion: 1, classification: 'genuine-eda-same-context-triplet', context,
    artifacts: { timing: artifacts.timing, placement: artifacts.placement, congestion: artifacts.congestion }, expected: { pathIndex: 0, matchingInstances: [], hotspotIds: [] } }));
  artifacts.oracle.sha256 = phase2Sha256(bytes[artifacts.oracle.file]);
  const capture = { design: context.design, runId: context.runId, captureId: 'synthetic', routingState: 'synthetic-route-1', timingState: 'synthetic-estimated-1', placementState: 'synthetic-place-1', snapshotSha256: artifacts.snapshot.sha256 };
  const manifest: LocalPhase2CaptureManifest = { schemaVersion: 1, classification: 'locally-captured-genuine-eda-same-context-triplet', context, capture,
    artifactStates: { timing: { ...capture }, placement: { ...capture }, congestion: { ...capture } },
    tool: { imageId: `sha256:${'a'.repeat(64)}`, executableSha256: 'b'.repeat(64), version: 'unknown' }, units: { time: 'ns', distance: 'um', defDbuPerMicron: 1000 },
    congestionFormat: 'openroad-congestion-tr-v1', artifacts,
    independentReview: { reviewer: 'SYNTHETIC SCHEMA TEST', method: 'native-openroad-and-source-review', oracleSha256: artifacts.oracle.sha256,
      evidenceSha256: artifacts.review.sha256, logSha256: artifacts.log.sha256, scriptSha256: artifacts.script.sha256 } };
  return { context, bytes, manifest, validate: () => validateLocalPhase2Capture(manifest, context, file => { if (!bytes[file]) throw new Error('Missing'); return bytes[file]; }) };
}

test('Phase 2: local provenance contract binds raw bytes, context, state, units, immutable tool identity and independent review', () => {
  assert.deepEqual(synthetic().validate(), []);
  assert.ok(validateLocalPhase2Capture({}, {}, () => Buffer.from('')).length > 0);
});

test('Phase 2: mismatched routing/timing/placement/capture/run/design states cannot pass intake', () => {
  for (const sentinel of ['unknown', 'null', '-', 'pending', '']) {
    const fixture = synthetic();
    fixture.manifest.capture.routingState = sentinel;
    for (const state of Object.values(fixture.manifest.artifactStates)) state.routingState = sentinel;
    assert.ok(fixture.validate().includes('Capture lacks routingState.'));
  }
  for (const kind of ['timing', 'placement', 'congestion'] as const) {
    for (const key of ['routingState', 'timingState', 'placementState', 'captureId', 'runId', 'design', 'snapshotSha256'] as const) {
      const fixture = synthetic();
      fixture.manifest.artifactStates[kind][key] = 'different-state';
      assert.ok(fixture.validate().some(e => e.includes(`${kind} ${key}`)));
    }
  }
});

test('Phase 2: changed or lost evidence, invented units, unbound review and traversal are refused', () => {
  for (const key of phase2CaptureFiles) {
    const fixture = synthetic();
    fixture.bytes[fixture.manifest.artifacts[key].file] = Buffer.from('changed');
    assert.ok(fixture.validate().some(e => e.includes(`${key} artifact checksum`)));
    delete fixture.bytes[fixture.manifest.artifacts[key].file];
    assert.ok(fixture.validate().some(e => e.includes(`${key} artifact is unavailable`)));
  }
  const units = synthetic(); units.manifest.units.defDbuPerMicron = 2000;
  assert.ok(units.validate().includes('DEF units differ from capture.'));
  const review = synthetic(); review.manifest.independentReview.oracleSha256 = '0'.repeat(64);
  assert.ok(review.validate().some(e => e.includes('review is not bound to oracle')));
  const image = synthetic(); image.manifest.tool.imageId = 'openroad/orfs:latest';
  assert.ok(image.validate().some(e => e.includes('Immutable tool/image')));
  const traversal = synthetic(); traversal.manifest.artifacts.log.file = '../outside';
  assert.ok(traversal.validate().some(e => e.includes('invalid log artifact')));
});

test('Phase 2: updating an artifact checksum alone cannot bypass the independently bound oracle', () => {
  const fixture = synthetic();
  fixture.bytes[fixture.manifest.artifacts.timing.file] = Buffer.from('changed timing');
  fixture.manifest.artifacts.timing.sha256 = phase2Sha256(fixture.bytes[fixture.manifest.artifacts.timing.file]);
  assert.ok(fixture.validate().includes('Independent oracle timing binding mismatch.'));
});
