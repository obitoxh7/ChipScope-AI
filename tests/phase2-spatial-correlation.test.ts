/** Synthetic Phase 2 fixtures. They are deliberately not EDA captures. */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { SpatialEvidenceContext, TimingPath } from '../src/types';
import { correlateTimingPlacementCongestion } from '../src/lib/correlation';
import { buildTimingGraph, parseReportLocally, type ParsedMetrics } from '../src/lib/parser';
import { parseCongestionHotspotEvidence, parseDefPlacementEvidence, timingPathInstanceNames } from '../src/lib/spatialEvidence';

const context: SpatialEvidenceContext = {
  ownerId: 'owner-a', projectId: 'project-a', workspaceId: 'workspace-a', design: 'synthetic-core', runId: 'route-1', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss',
};
const def = [
  '# SYNTHETIC PHASE 2 DEF FIXTURE — not an EDA capture.',
  'VERSION 5.8 ;', 'UNITS DISTANCE MICRONS 1000 ;', 'COMPONENTS 3 ;',
  '- u_launch DFF_X1 + PLACED ( 1000 2000 ) N ;',
  '- u_logic BUF_X1 + PLACED ( 2500 3500 ) N ;',
  '- u_capture DFF_X1 + FIXED ( 8000 9000 ) N ;', 'END COMPONENTS', 'END DESIGN',
].join('\n');
const hotspots = [
  '# SYNTHETIC PHASE 2 CONGESTION FIXTURE — not an EDA capture.',
  'CONGESTION HOTSPOT hs-main: BBOX (2.5, 3.5) - (4.0, 5.0) um',
  'CONGESTION HOTSPOT hs-boundary: BBOX (8.0, 9.0) - (8.5, 9.5) microns',
].join('\n');

const path = (elements: TimingPath['pathElements'] = [{ pin: 'u_launch/Q', type: 'DFF', incr: 0.01, path: 0.01 }, { pin: 'u_logic/Y', type: 'BUF', incr: 0.02, path: 0.03 }]): TimingPath => ({
  id: 'synthetic-path', slack: '-0.125ns', endpoint: 'u_capture/D', startpoint: 'u_launch/CK', depth: 2, group: 'clk', action: 'REVIEW', pathElements: elements,
});

test('Phase 2: negative-slack path is supported only by same-context observed DEF placement and hotspot geometry', () => {
  const result = correlateTimingPlacementCongestion({ path: path(), context }, parseDefPlacementEvidence(def, 'synthetic-placement.def', context), parseCongestionHotspotEvidence(hotspots, 'synthetic-congestion.rpt', context));
  assert.equal(result.state, 'SUPPORTED');
  assert.equal(result.relationship, 'Timing path spatially overlaps a congestion hotspot.');
  assert.deepEqual(result.matchingInstances, ['u_logic']);
  assert.deepEqual(result.hotspotIds, ['hs-main']);
  assert.ok(result.reasons.every(reason => !/caus|repair|eco/i.test(reason)));
});

test('Phase 2: the parser-to-correlation chain uses observed timing path rows, not endpoint names', () => {
  const timing = parseReportLocally([
    'Report: timing', 'Time Unit: ns', 'Startpoint: u_launch/CK', 'Endpoint: u_capture/D', 'Path Group: clk', 'Path Type: max',
    'Point Incr Path', '----------------', 'u_launch/Q (DFF) 0.01 0.01', 'u_logic/Y (BUF) 0.02 0.03', 'data arrival time 0.03', 'slack (VIOLATED) -0.125',
  ].join('\n'), 'synthetic-phase2-path.rpt');
  const parsedPath = timing.metrics.timing_paths?.[0];
  assert.ok(parsedPath);
  assert.deepEqual(timingPathInstanceNames(parsedPath), ['u_launch', 'u_logic']);
  const result = correlateTimingPlacementCongestion({ path: parsedPath, context }, parseDefPlacementEvidence(def, 'synthetic-placement.def', context), parseCongestionHotspotEvidence(hotspots, 'synthetic-congestion.rpt', context));
  assert.equal(result.state, 'SUPPORTED');
  assert.deepEqual(result.matchingInstances, ['u_logic']);
});

test('Phase 2: DBU normalization is deterministic and inclusive bbox boundaries are spatial overlap', () => {
  const placements = parseDefPlacementEvidence(def, 'synthetic-placement.def', context);
  assert.equal(placements.state, 'observed');
  assert.equal(placements.unitsPerMicron, 1000);
  assert.deepEqual(placements.placements.map(item => [item.instanceName, item.locationDbu, item.locationMicrons]), [
    ['u_launch', [1000, 2000], [1, 2]], ['u_logic', [2500, 3500], [2.5, 3.5]], ['u_capture', [8000, 9000], [8, 9]],
  ]);
  const boundary = correlateTimingPlacementCongestion({ path: path([{ pin: 'u_capture/D', type: 'DFF', incr: 0, path: 0 }]), context }, placements, parseCongestionHotspotEvidence(hotspots, 'synthetic-congestion.rpt', context));
  assert.equal(boundary.state, 'SUPPORTED');
  assert.deepEqual(boundary.hotspotIds, ['hs-boundary']);
});

test('Phase 2: different geometry with identical timing numbers does not manufacture an overlap', () => {
  const outsideDef = def.replace('( 2500 3500 )', '( 5500 6500 )');
  const result = correlateTimingPlacementCongestion({ path: path(), context }, parseDefPlacementEvidence(outsideDef, 'outside.def', context), parseCongestionHotspotEvidence(hotspots, 'synthetic-congestion.rpt', context));
  assert.equal(result.state, 'INSUFFICIENT_EVIDENCE');
  assert.equal(result.relationship, null);
  assert.match(result.reasons.join(' '), /do not fall inside/i);
});

test('Phase 2: absent placement, absent geometry, malformed units, and unitless geometry remain unavailable or rejected', () => {
  const missingPlacement = parseDefPlacementEvidence('VERSION 5.8 ;\nUNITS DISTANCE MICRONS 1000 ;\nEND DESIGN', 'empty.def', context);
  const missingGeometry = parseCongestionHotspotEvidence('Total overflow (max) = 9.5%', 'aggregate-only.rpt', context);
  const badUnits = parseDefPlacementEvidence('UNITS DISTANCE MICRONS nope ;\n- u_logic BUF + PLACED ( 1 2 ) N ;', 'bad.def', context);
  const unitless = parseCongestionHotspotEvidence('CONGESTION HOTSPOT hs-a: BBOX (1, 2) - (3, 4)', 'unitless.rpt', context);
  assert.equal(missingPlacement.state, 'unsupported');
  assert.equal(missingGeometry.state, 'unsupported');
  assert.equal(badUnits.state, 'rejected');
  assert.equal(unitless.state, 'rejected');
  const result = correlateTimingPlacementCongestion({ path: path(), context }, missingPlacement, missingGeometry);
  assert.equal(result.state, 'INSUFFICIENT_EVIDENCE');
  assert.equal(result.relationship, null);
});

test('Phase 2: cross-run/scenario evidence and unknown context cannot authorize spatial correlation', () => {
  const placement = parseDefPlacementEvidence(def, 'synthetic-placement.def', context);
  const crossRun = parseCongestionHotspotEvidence(hotspots, 'cross-run.rpt', { ...context, runId: 'route-2' });
  const crossScenario = parseCongestionHotspotEvidence(hotspots, 'cross-scenario.rpt', { ...context, scenario: 'scan-ss' });
  const unknown = parseCongestionHotspotEvidence(hotspots, 'unknown.rpt', { ...context, projectId: undefined });
  assert.equal(correlateTimingPlacementCongestion({ path: path(), context }, placement, crossRun).state, 'BLOCKED_CONTEXT');
  assert.equal(correlateTimingPlacementCongestion({ path: path(), context }, placement, crossScenario).state, 'BLOCKED_CONTEXT');
  assert.equal(correlateTimingPlacementCongestion({ path: path(), context }, placement, unknown).state, 'INSUFFICIENT_EVIDENCE');
  const crossOwner = parseCongestionHotspotEvidence(hotspots, 'cross-owner.rpt', { ...context, ownerId: 'owner-b' });
  const crossProject = parseCongestionHotspotEvidence(hotspots, 'cross-project.rpt', { ...context, projectId: 'project-b' });
  assert.equal(correlateTimingPlacementCongestion({ path: path(), context }, placement, crossOwner).state, 'BLOCKED_CONTEXT');
  assert.equal(correlateTimingPlacementCongestion({ path: path(), context }, placement, crossProject).state, 'BLOCKED_CONTEXT');
});

test('Phase 2: timing topology comes from path elements only; endpoints and generic report coordinates cannot create support', () => {
  assert.deepEqual(timingPathInstanceNames(path([])), []);
  const noTopology = correlateTimingPlacementCongestion({ path: path([]), context }, parseDefPlacementEvidence(def, 'synthetic-placement.def', context), parseCongestionHotspotEvidence(hotspots, 'synthetic-congestion.rpt', context));
  assert.equal(noTopology.state, 'INSUFFICIENT_EVIDENCE');
  assert.match(noTopology.reasons.join(' '), /no supported in-path instance/i);

  const generic = parseCongestionHotspotEvidence('Top congestion area: (2.5, 3.5) - (4.0, 5.0)\nTotal overflow (max) = 9.5%', 'generic.rpt', context);
  assert.equal(generic.state, 'unsupported');
  assert.equal(generic.hotspots.length, 0);
});

test('Phase 2: outputs preserve bounded source provenance and cannot leak unrelated raw report content', () => {
  const secret = 'DO_NOT_EXPORT_RAW_REPORT_CONTENT';
  const placement = parseDefPlacementEvidence(`${def}\n# ${secret}`, 'synthetic-placement.def', context);
  const congestion = parseCongestionHotspotEvidence(`${hotspots}\n# ${secret}`, 'synthetic-congestion.rpt', context);
  const serialized = JSON.stringify({ placement, congestion });
  assert.equal(serialized.includes(secret), false);
  assert.ok(placement.placements.every(item => item.provenance.line > 0 && item.provenance.method === 'def-components-v1'));
  assert.ok(congestion.hotspots.every(item => item.provenance.line > 0 && item.provenance.method === 'congestion-bbox-v1'));
});

test('Phase 2: legacy coordinate ordering cannot generate a timing-hotspot association', () => {
  const timingPath = path();
  const metrics: ParsedMetrics = {
    wns: '-0.125ns', tns: 'N/A', congestion: '9.5%', ir_drop: 'N/A', drc_count: 'N/A', violating_paths: '1', health_score: 0,
    violations: 1, max_tran_violations: 0, worst_node: 'u_capture/D', critical_paths: [timingPath], timing_paths: [timingPath], timing_clusters: [],
    coordinates: [{ id: 'generic-high-coordinate', type: 'CONGESTION', bbox: [2.5, 3.5, 4, 5], severity: 'HIGH', source: 'PARSED_COORDINATE' }],
  };
  buildTimingGraph(metrics, []);
  assert.equal(timingPath.violatingHotspots, undefined);
  assert.equal(metrics.coordinates?.[0].relatedNodes, undefined);
});
