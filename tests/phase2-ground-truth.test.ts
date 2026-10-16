/**
 * Optional real-EDA Phase 2 gate. No synthetic fixture can satisfy this gate:
 * it requires timing, DEF placement, and congestion geometry from one fully
 * identified engineering context.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { SpatialEvidenceContext } from '../src/types';
import { parseReportLocally } from '../src/lib/parser';
import { correlateTimingPlacementCongestion, parseCongestionHotspotEvidence, parseDefPlacementEvidence } from '../src/lib/spatialEvidence';
import { validateLocalPhase2Capture } from '../server/phase2Capture';

const directory = join('tests', 'fixtures', 'real-eda');
const names = {
  timing: 'openroad-phase2-timing.rpt', placement: 'openroad-phase2-placement.def', congestion: 'openroad-phase2-congestion.rpt', oracle: 'openroad-phase2.oracle.json', provenance: 'openroad-phase2.provenance.json',
} as const;
const paths = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, join(directory, name)])) as Record<keyof typeof names, string>;

type Oracle = {
  schemaVersion: 1;
  classification: 'genuine-eda-same-context-triplet';
  context: SpatialEvidenceContext;
  artifacts: Record<'timing' | 'placement' | 'congestion', { file: string; sha256: string }>;
  expected: { pathIndex: number; matchingInstances: string[]; hotspotIds: string[] };
};
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function readOracle(): Oracle {
  const value: unknown = JSON.parse(readFileSync(paths.oracle, 'utf8'));
  assert.ok(isObject(value));
  assert.deepEqual(Object.keys(value).sort(), ['artifacts', 'classification', 'context', 'expected', 'schemaVersion']);
  assert.equal(value.schemaVersion, 1);
  assert.equal(value.classification, 'genuine-eda-same-context-triplet');
  assert.ok(isObject(value.context));
  for (const key of ['ownerId', 'projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario']) assert.equal(typeof value.context[key], 'string', `oracle context lacks ${key}`);
  assert.ok(isObject(value.artifacts));
  for (const key of ['timing', 'placement', 'congestion'] as const) {
    const artifact = value.artifacts[key];
    assert.ok(isObject(artifact) && artifact.file === names[key] && typeof artifact.sha256 === 'string' && /^[a-f0-9]{64}$/.test(artifact.sha256));
  }
  assert.ok(isObject(value.expected) && Number.isSafeInteger(value.expected.pathIndex) && (value.expected.pathIndex as number) >= 0
    && Array.isArray(value.expected.matchingInstances) && value.expected.matchingInstances.every(item => typeof item === 'string')
    && Array.isArray(value.expected.hotspotIds) && value.expected.hotspotIds.every(item => typeof item === 'string'));
  return value as Oracle;
}

test('Phase 2 genuine same-context EDA triplet either matches its independent oracle or is explicitly unavailable', () => {
  const artifactsPresent = [paths.timing, paths.placement, paths.congestion, paths.oracle, paths.provenance].map(existsSync);
  assert.ok(artifactsPresent.every(Boolean) || artifactsPresent.every(value => !value), 'Phase 2 real artifacts, oracle, and provenance must be added together');
  if (!artifactsPresent[0]) {
    console.info('PHASE_2_REAL_FIXTURES_MISSING: add one provenance-bound OpenROAD/OpenSTA timing + DEF + congestion triplet from one complete context.');
    return;
  }
  const oracle = readOracle();
  const provenance: unknown = JSON.parse(readFileSync(paths.provenance, 'utf8'));
  assert.ok(isObject(provenance));
  const local = provenance.classification === 'locally-captured-genuine-eda-same-context-triplet';
  if (local) assert.deepEqual(validateLocalPhase2Capture(provenance, oracle.context, file => readFileSync(join(directory, file))), []);
  else assert.equal(provenance.classification, 'externally-captured-genuine-eda-same-context-triplet');
  for (const key of ['timing', 'placement', 'congestion'] as const) assert.equal(hash(readFileSync(paths[key])), oracle.artifacts[key].sha256, `${key} artifact does not match oracle`);

  const timing = parseReportLocally(readFileSync(paths.timing, 'utf8'), names.timing);
  const path = timing.metrics.timing_paths?.[oracle.expected.pathIndex];
  assert.ok(path, 'oracle path is absent from timing artifact');
  const placement = parseDefPlacementEvidence(readFileSync(paths.placement, 'utf8'), names.placement, oracle.context);
  const congestion = parseCongestionHotspotEvidence(readFileSync(paths.congestion, 'utf8'), names.congestion, oracle.context, local ? 'openroad-congestion-tr-v1' : undefined);
  const result = correlateTimingPlacementCongestion({ path, context: oracle.context }, placement, congestion);
  assert.equal(result.state, 'SUPPORTED');
  assert.equal(result.relationship, 'Timing path spatially overlaps a congestion hotspot.');
  assert.deepEqual(result.matchingInstances, oracle.expected.matchingInstances);
  assert.deepEqual(result.hotspotIds, oracle.expected.hotspotIds);
  assert.ok(placement.placements.every(item => item.provenance.line > 0));
  assert.ok(congestion.hotspots.every(item => item.provenance.line > 0));
});
