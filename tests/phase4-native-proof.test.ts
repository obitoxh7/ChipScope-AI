/** Synthetic native transcripts test the verifier, never prove real EDA execution. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyPhase4Output } from '../server/phase4Template';
import { targetDigest } from '../server/phase4Target';
import { syntheticOutput, syntheticTarget } from './helpers/phase4Synthetic';

test('Phase 4A native proof rejects the wrong native object class despite matching names', () => {
  const target = syntheticTarget();
  assert.throws(() => verifyPhase4Output(syntheticOutput(target).replace(':endpoint:Port:', ':endpoint:Pin:'), target));
});
test('Phase 4A native proof rejects a wrong endpoint kind in the native report', () => {
  const target = syntheticTarget();
  assert.throws(() => verifyPhase4Output(syntheticOutput(target).replace('(output port clocked by capture_clock)', '(data pin clocked by capture_clock)'), target));
});
test('Phase 4A native proof rejects missing, duplicate, conflicting and malformed object proof', () => {
  const target = syntheticTarget(), stdout = syntheticOutput(target), markers = stdout.split('\n').slice(0, 2);
  for (const candidate of [
    stdout.split('\n').slice(2).join('\n'),
    `${markers[1]}\n${stdout}`,
    stdout.replace(':endpoint:Port:', ':endpoint:Unknown:'),
    stdout.replace(markers[1], `${markers[1]}z`),
    `${stdout}\n CHIPSCOPE_PHASE4_REPORT_BEGIN:${'0'.repeat(64)}`,
    stdout.replace('(output port clocked by capture_clock)', '(output port and data pin clocked by capture_clock)'),
    stdout.replace(markers[1], markers[1].replace(Buffer.from(target.endpoint).toString('hex'), Buffer.from('other[3]').toString('hex'))),
  ]) assert.throws(() => verifyPhase4Output(candidate, target));
});
test('Phase 4A native proof accepts a complete matching transcript without comparing original slack', () => {
  const target = syntheticTarget(), proof = verifyPhase4Output(syntheticOutput(target), target);
  assert.equal(proof.nativeIdentity.endpoint, target.endpoint);
  assert.equal(proof.analysisState, 'reopened-capture-not-equivalent');
});
test('Phase 4A native proof rejects wrong path identity, scope, group and incomplete output', () => {
  const target = syntheticTarget(), stdout = syntheticOutput(target), digest = targetDigest(target);
  const candidates = [
    stdout.replace(`Startpoint: ${target.startpoint}`, 'Startpoint: other'),
    stdout.replace(`Endpoint: ${target.endpoint}`, 'Endpoint: other'),
    stdout.replace(`Path Group: ${target.group}`, 'Path Group: another clock'),
    stdout.replace('Path Type: max', 'Path Type: min'),
    stdout.replace('0.28 slack (MET)', 'unconstrained'),
    'OpenROAD unknown',
    stdout.replace(`CHIPSCOPE_PHASE4_REPORT_END:${digest}`, ''),
    `${stdout}\n[OUTPUT_TRUNCATED]`,
    `${stdout}\nStartpoint: other`,
    `${stdout}\nCHIPSCOPE_PHASE4_REPORT_END:${digest}`,
  ];
  for (const candidate of candidates) assert.throws(() => verifyPhase4Output(candidate, target));
});
