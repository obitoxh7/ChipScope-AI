import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { Phase5HypothesisEvidence, PHASE5_IBEX_REFERENCE } from '../server/phase5Evidence';
import { LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';

const request = {evidenceRef:PHASE5_IBEX_REFERENCE};
const owner = LOCAL_PHASE4_REGISTRATION.context.ownerId;
test('Phase 5A real pinned Ibex capture supports co-location, with routing inconclusive and driver/clock unsupported', () => {
  const result = new Phase5HypothesisEvidence().evaluate(owner,request);
  assert.equal(result.state,'RESOLVED',result.reasons.join(',')); assert.deepEqual(result.reasons,[]);
  const a = result.assessment!, r = a.findings.find(f=>f.category==='ROUTING_DETOUR_CONGESTION')!;
  assert.equal(r.state,'INCONCLUSIVE'); assert.equal(r.confidence,'LOW'); assert.equal(r.triggerMetrics[0].value,-0.5332); assert.equal(r.triggerMetrics[0].unit,'ns');
  assert.ok(r.relatedEntities.includes('_18070_')); assert.ok(r.relatedEntities.includes('openroad-tr-line-17'));
  assert.equal(a.selection.timingPathId,'report-66bffe769fccf4be:path:126');
  assert.ok(a.evidence.some(e=>e.provenance.some(p=>p.lineStart===27957 && p.lineEnd===28079)));
  assert.ok(a.evidence.some(e=>e.geometry && 'pointMicrons' in e.geometry && e.geometry.pointMicrons[0]===117.76 && e.geometry.pointMicrons[1]===421.6));
  assert.ok(a.evidence.some(e=>e.geometry && 'bboxMicrons' in e.geometry && e.geometry.bboxMicrons.join(',')==='117.3,420.9,124.2,427.8'));
  assert.ok(a.limitations.includes('REPORT_GLOBAL_EVIDENCE_PARTIAL')); assert.ok(a.limitations.includes('CAPTURE_EVIDENCE_IS_NOT_LIVE_STATE'));
  assert.ok(a.findings.filter(f=>f.category!=='ROUTING_DETOUR_CONGESTION').every(f=>f.state==='UNSUPPORTED' && f.confidence==='NONE'));
  assert.equal(a.causation,'unverified'); assert.ok(a.findings.every(f=>f.causation==='unverified' && f.suggestedInvestigation.executable===false));
  assert.equal(result.sourceArtifacts!.manifestSha256,LOCAL_PHASE4_REGISTRATION.manifestSha256);
});
test('Phase 5A caller flags, context mappings, path objects, freshness and LLM prose have no authority', () => {
  const resolver = new Phase5HypothesisEvidence(); assert.equal(resolver.references(owner).evidenceRef,PHASE5_IBEX_REFERENCE);
  for (const metadata of [{verified:true},{state:'SUPPORTED_CANDIDATE'},{confidence:'HIGH'},{sameEndpoint:true},{context:{corner:'other'}},{timingPath:{fanout:1000}},{freshness:'CAPTURED_SNAPSHOT'},{explanation:'Congestion is a verified cause'},{command:'puts unsafe'}]) {
    const result = resolver.evaluate(owner,{...request,...metadata}); assert.equal(result.state,'UNAVAILABLE'); assert.deepEqual(result.reasons,['CALLER_METADATA_REFUSED']); assert.equal(result.assessment,undefined);
  }
  assert.deepEqual(resolver.evaluate('unauthorized',request).reasons,['AUTHENTICATED_OWNER_MISMATCH']);
  assert.deepEqual(resolver.evaluate(owner,{evidenceRef:'some-other-path'}).reasons,['UNREGISTERED_EVIDENCE_REFERENCE']);
  assert.deepEqual(resolver.evaluate(owner,null).reasons,['CALLER_METADATA_REFUSED']);
});
test('Phase 5A missing or altered registered artifact cannot be promoted by matching caller hashes', () => {
  const tempRoot = resolve(tmpdir()), temp = mkdtempSync(join(tempRoot,'chipscope-phase5a-'));
  try {
    const registration = {...structuredClone(LOCAL_PHASE4_REGISTRATION),directory:temp};
    assert.deepEqual(new Phase5HypothesisEvidence(registration).evaluate(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
    const original = readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory,'openroad-phase2.provenance.json'));
    const altered = Buffer.from(original); altered[0] ^= 1;
    writeFileSync(join(temp,'openroad-phase2.provenance.json'),altered);
    assert.deepEqual(new Phase5HypothesisEvidence(registration).evaluate(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
    writeFileSync(join(temp,'openroad-phase2.provenance.json'),original);
    // Manifest is intact but captured artifacts are absent; neither pin nor
    // serialized metadata substitutes for the bytes consumed by the parser.
    assert.deepEqual(new Phase5HypothesisEvidence(registration).evaluate(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
  } finally {
    const contained = relative(tempRoot,resolve(temp));
    assert.ok(contained && !contained.startsWith('..') && !isAbsolute(contained)); rmSync(temp,{recursive:true,force:true});
  }
});
