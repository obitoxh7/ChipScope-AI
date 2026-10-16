import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createPhysicalIdentityResolver, physicalCanonicalIdentity } from '../src/lib/physicalIdentity';
import { parseCongestionHotspotEvidence, parseDefPlacementEvidence, correlateTimingPlacementCongestion } from '../src/lib/spatialEvidence';
import type { SpatialEvidenceContext, TimingPath } from '../src/types';

const context: SpatialEvidenceContext = { ownerId: 'synthetic', projectId: 'synthetic', workspaceId: 'synthetic', design: 'synthetic', runId: 'synthetic', stage: 'route', corner: 'tt', mode: 'func', scenario: 'func-tt' };
const native = readFileSync('tests/fixtures/real-eda/ibex-sky130hd/congestion-5.rpt', 'utf8');
const format = 'openroad-congestion-tr-v1';

test('Phase 2: real native iteration-5 geometry parses in microns without asserting compatibility with later DEF', () => {
  const result = parseCongestionHotspotEvidence(native, 'congestion-5.rpt', {} , format);
  assert.equal(result.state, 'observed');
  assert.equal(result.context.complete, false);
  assert.deepEqual(result.hotspots.map(h => h.bboxMicrons), [[262.2, 345, 269.1, 351.9]]);
  assert.equal(result.hotspots[0].provenance.method, format);
  assert.equal(parseCongestionHotspotEvidence(native, 'unidentified.rpt', {}).state, 'unsupported');
});

test('Phase 2: native congestion rejects partial, contradictory, duplicated, generic and non-congestion geometry', () => {
  for (const text of [native.replace('congestion:286', 'congestion:285'), native.replace('capacity:17', 'capacity:NaN'),
    native.replace('269.1000', '200.0000'), native.replace('Vertical congestion', 'Spacing violation'),
    native.split(/\r?\n/).slice(0, 3).join('\n'), `${native}\n${native}`, `${native}\nTotal overflow 0`,
    'bbox = (1, 2) - (3, 4) on Layer -', '']) {
    assert.notEqual(parseCongestionHotspotEvidence(text, 'bad.rpt', context, format).state, 'observed', text);
  }
});

test('Phase 2: verified escapes preserve both identities and doubled backslashes', () => {
  const physical = String.raw`alu_adder_result_ex\\ALU_33_0_33_0_33_unused_CO_X_Y\[0\]_HAN_CARLSON_16`;
  const sta = String.raw`alu_adder_result_ex\\ALU_33_0_33_0_33_unused_CO_X_Y[0]_HAN_CARLSON_16`;
  const resolve = createPhysicalIdentityResolver([physical, '_13518_/_539_', String.raw`q\[0\]`, 'a.b']);
  assert.deepEqual([resolve(sta).state, resolve(sta).physicalName, resolve(sta).staName], ['NORMALIZED', physical, sta]);
  assert.equal(resolve('_13518_/_539_').state, 'EXACT');
  assert.equal(resolve('q[0]').state, 'NORMALIZED');
  assert.equal(resolve('a/b').state, 'UNRESOLVED'); // Never replace hierarchy with dots.
  assert.equal(createPhysicalIdentityResolver([String.raw`a\/b`])('a/b').state, 'NORMALIZED');
});

test('Phase 2: collisions fail even when one candidate is an exact match; malformed escapes never resolve', () => {
  for (const names of [['q[0]', String.raw`q\[0\]`], ['a/b', String.raw`a\/b`], ['same', 'same']]) {
    const result = createPhysicalIdentityResolver(names)(names[0]);
    assert.equal(result.state, 'AMBIGUOUS');
    assert.equal(result.physicalName, null);
    assert.equal(result.candidates.length, 2);
  }
  for (const bad of ['', 'bad name', 'x\u0000', 'x\\', String.raw`x\z`]) {
    assert.equal(physicalCanonicalIdentity(bad), null);
    assert.equal(createPhysicalIdentityResolver([bad])(bad).state, 'UNRESOLVED');
  }
  assert.equal(createPhysicalIdentityResolver(['q[0]'])(String.raw`q\[0\]`).state, 'UNRESOLVED');
  // An unsupported physical spelling must not be silently discarded from
  // collision consideration while an otherwise valid exact alias succeeds.
  assert.equal(createPhysicalIdentityResolver(['xz', String.raw`x\z`])('xz').state, 'UNRESOLVED');
});

test('Phase 2: normalized correlation retains name provenance and refuses ambiguous or missing path instances', () => {
  const def = `UNITS DISTANCE MICRONS 1000 ;\nCOMPONENTS 1 ;\n- q\\[0\\] BUF + PLACED ( 1000 2000 ) N ;\nEND COMPONENTS`;
  const path: TimingPath = { id: 'synthetic', startpoint: '', endpoint: '', slack: '-1ns', depth: 1, group: 'clk', action: 'REVIEW', pathElements: [{ pin: 'q[0]/Y', type: 'BUF', incr: 0, path: 0 }] };
  const congestion = parseCongestionHotspotEvidence('CONGESTION HOTSPOT h: BBOX (0, 0) - (3, 4) um', 'synthetic.rpt', context);
  const placement = parseDefPlacementEvidence(def, 'synthetic.def', context);
  const result = correlateTimingPlacementCongestion({ path, context }, placement, congestion);
  assert.equal(result.state, 'SUPPORTED');
  assert.equal(result.identityResolutions?.[0].physicalName, String.raw`q\[0\]`);
  assert.equal(result.identityResolutions?.[0].placementSource?.line, 3);
  assert.deepEqual(result.identityResolutions?.[0].timingPins, ['q[0]/Y']);
  const collision = { ...placement, placements: [...placement.placements, { ...placement.placements[0], instanceName: 'q[0]' }] };
  assert.equal(correlateTimingPlacementCongestion({ path, context }, collision, congestion).state, 'INSUFFICIENT_EVIDENCE');
  const unplaced = parseDefPlacementEvidence(def.replace('COMPONENTS 1', 'COMPONENTS 2').replace('END COMPONENTS', '- q[0] BUF + UNPLACED ;\nEND COMPONENTS'), 'synthetic.def', context);
  assert.equal(unplaced.state, 'observed');
  const unplacedCollision = correlateTimingPlacementCongestion({ path, context }, unplaced, congestion);
  assert.equal(unplacedCollision.state, 'INSUFFICIENT_EVIDENCE');
  assert.equal(unplacedCollision.identityResolutions?.[0].state, 'AMBIGUOUS');
  path.pathElements!.push({ pin: 'missing/Y', type: 'BUF', incr: 0, path: 0 });
  const missing = correlateTimingPlacementCongestion({ path, context }, placement, congestion);
  assert.equal(missing.state, 'INSUFFICIENT_EVIDENCE');
  assert.ok(missing.identityResolutions?.some(r => r.state === 'UNRESOLVED'));
});

test('Phase 2: DEF pins outside COMPONENTS cannot become placed instances', () => {
  const result = parseDefPlacementEvidence('UNITS DISTANCE MICRONS 1000 ;\nPINS 1 ;\n- q BUF + PLACED ( 1000 2000 ) N ;\nEND PINS', 'pins.def', context);
  assert.equal(result.placements.length, 0);
});
