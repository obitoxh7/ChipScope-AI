/** Synthetic reports exercise identity semantics, not real EDA integration. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertOriginalIdentity, assertUniqueOriginal, compareOriginalTrace, reportPathDiscriminators, verifyOriginalPath, type OriginalPathIdentity } from '../server/phase4PathIdentity';
import { syntheticTarget } from './helpers/phase4Synthetic';
import { identityReport } from './helpers/phase4bSynthetic';
const identity = (): OriginalPathIdentity => ({ version: 1, requiredLevel: 'ORIGINAL_PATH_VERIFIED', discriminators: reportPathDiscriminators(identityReport(), syntheticTarget()) });

test('Phase 4B matching clocks/edges/full trace cannot certify indistinguishable conditional timing arcs', () => {
  const expected = identity();
  assert.doesNotThrow(() => compareOriginalTrace(expected, expected.discriminators));
  assert.throws(() => verifyOriginalPath(expected, expected.discriminators), /UNSUPPORTED.*conditional native timing arcs/);
  assert.deepEqual(expected.discriminators.points.map(p => p.pin), [syntheticTarget().startpoint + '/CLK', syntheticTarget().startpoint + '/Q', 'via/A','via/Y', syntheticTarget().endpoint]);
});
test('Phase 4B same endpoint tuple with different clocks is a different original path', () => {
  const expected = identity();
  const other = reportPathDiscriminators(identityReport().replaceAll('launch_clock','other_clock'), syntheticTarget());
  assertUniqueOriginal(expected, [expected.discriminators, other]);
  assert.throws(() => verifyOriginalPath(expected, other), /TARGET_MISMATCH/);
});
test('Phase 4B same tuple with different ordered topology or edge is a different original path', () => {
  const expected = identity();
  for (const report of [identityReport().replaceAll('via/', 'alternative/'), identityReport().replace('^ via/Y', 'v via/Y'), identityReport().replace('(rise edge)', '(fall edge)')]) {
    const other = reportPathDiscriminators(report, syntheticTarget());
    assert.throws(() => verifyOriginalPath(expected, other), /TARGET_MISMATCH/);
  }
});
test('Phase 4B indistinguishable source records fail closed instead of choosing a source ordinal', () => {
  const expected = identity();
  assert.throws(() => assertUniqueOriginal(expected, [expected.discriminators, structuredClone(expected.discriminators)]), /AMBIGUOUS/);
});
test('Phase 4B missing clocks/topology, output-only traces and contradictory header clocks fail closed', () => {
  for (const report of [identityReport().replace(' 0.00 0.00 clock launch_clock (rise edge)',''), identityReport().replace(' 0.01 0.11 v via/A (INV)\n',''), identityReport().replace('clocked by launch_clock','clocked by unbound_clock'), identityReport().replace(' 0.12 data arrival time','')]) {
    assert.throws(() => reportPathDiscriminators(report, syntheticTarget()));
  }
  for (const policy of [undefined, {}, { ...identity(), version: 99 }, { ...identity(), requiredLevel: 'ENDPOINT_TARGET_VERIFIED' }]) assert.throws(() => assertOriginalIdentity(policy));
});
test('Phase 4B identity does not compare numerical slack, delays or propagated clock-tree topology', () => {
  const other = reportPathDiscriminators(identityReport().replace('0.88 slack','-10.25 slack').replace('0.10 0.10','5.00 6.00').replace(' 0.00 0.00 clock', ' 0.00 0.00 ^ clk_tree/A (BUF)\n 0.00 0.00 clock'), syntheticTarget());
  assert.doesNotThrow(() => compareOriginalTrace(identity(), other));
});
