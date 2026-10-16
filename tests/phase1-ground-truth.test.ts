/**
 * Phase 1 real-EDA gate. Missing artifacts are explicitly unavailable.
 * The source/oracle bytes are immutable reviewed inputs, never generated here.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { validateProvenance, verifyLocalArtifact } from './support/phase1GroundTruth';

const fixtureDirectory = join('tests', 'fixtures', 'real-eda');
const reportPath = join(fixtureDirectory, 'openroad-opensta-timing.rpt');
const oraclePath = join(fixtureDirectory, 'openroad-opensta-timing.oracle.json');
const provenancePath = join(fixtureDirectory, 'openroad-opensta-timing.provenance.json');
const sourcePath = join(fixtureDirectory, 'ibex-sky130hd', '6_finish.rpt');

test('archived external OpenROAD provenance remains accepted only by its original strict discriminator', () => {
  const archived = join(fixtureDirectory, 'archive', 'openroad-opensta-timing.external-tutorial');
  const checksum = createHash('sha256').update(readFileSync(archived + '.rpt')).digest('hex');
  assert.equal(checksum, '98f6e72456aebaf4aa478eb76fefdb12fc3f10ed833f639a621d6b681a127e8a');
  validateProvenance(readFileSync(archived + '.provenance.json', 'utf8'), checksum, 'externally-captured-genuine-openroad-artifact');
});

test('Phase 1 real OpenROAD/OpenSTA artifact is either verified against its independent oracle or explicitly missing', () => {
  const reportExists = existsSync(reportPath);
  assert.equal(reportExists, existsSync(oraclePath), 'real artifact and oracle must be added or removed together');
  assert.equal(reportExists, existsSync(provenancePath), 'real artifact and provenance must be added or removed together');
  if (!reportExists) {
    assert.equal(existsSync(sourcePath), false, 'a supplied real capture must not silently select the missing-fixture branch');
    console.info('PHASE_1_REAL_FIXTURE_MISSING: add the genuine artifact and independent oracle.');
    return;
  }
  verifyLocalArtifact(readFileSync(reportPath), readFileSync(sourcePath), readFileSync(oraclePath, 'utf8'), readFileSync(provenancePath, 'utf8'));
  console.info('PHASE_1_PASS_REAL_EDA');
});
