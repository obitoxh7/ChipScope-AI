import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { Phase5HypothesisEvidence, PHASE5_IBEX_REFERENCE } from '../server/phase5Evidence';
import { LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';
import type { DiagnosticMeasurement } from '../src/lib/engineering/model';

const owner=LOCAL_PHASE4_REGISTRATION.context.ownerId, request={evidenceRef:PHASE5_IBEX_REFERENCE};
test('Phase 5B real registered Ibex expands pin/clock evidence and retains truthful Phase 5A classifications',t=>{
  const result=new Phase5HypothesisEvidence().diagnose(owner,request);
  assert.equal(result.state,'RESOLVED',result.reasons.join(',')); const a=result.assessment!, d=a.diagnostics!;
  assert.equal(d.state,'partial',JSON.stringify(d.reasons)); assert.deepEqual(d.reasons,[]); assert.deepEqual(a.reasons,[]);
  assert.equal(d.path.pathId,'report-66bffe769fccf4be:path:126'); assert.equal(d.path.startpoint,'if_stage_i.instr_rdata_id_o[13]$_DFFE_PP_'); assert.equal(d.path.endpoint,'instr_addr_o[3]');
  assert.equal(d.path.sourceLineStart,27957); assert.equal(d.path.sourceLineEnd,28079);
  const q=d.path.startpoint+'/Q';
  const get=(metric:DiagnosticMeasurement['metric'],pin?:string)=>d.measurements.find(m=>m.metric===metric && (!pin || m.association.pin===pin))!;
  for(const [metric,value] of [['pin_slew',.1274],['pin_fanout',2],['pin_capacitance',.0147],['pin_step_delay',.4490],['pin_cumulative_time',1.6514]] as const) {
    const m=get(metric,q);assert.equal(m.value,value,metric);assert.equal(m.state,'observed');assert.equal(m.association.edge,'fall');assert.equal(m.association.net,'_01917_');
  }
  assert.equal(get('pin_slew',d.path.endpoint).value,.2137); assert.equal(get('pin_step_delay',d.path.endpoint).value,.002);
  assert.equal(get('pin_cumulative_time',d.path.endpoint).value,8.0282);assert.equal(get('data_arrival').value,8.0282);assert.equal(get('data_required').value,7.495);
  assert.equal(get('pin_step_delay','_18070_/Y').value,.2197);assert.equal(get('pin_cumulative_time','_18070_/Y').value,6.5239);
  assert.equal(get('clock_source_latency').value,0);assert.equal(get('clock_source_latency').association.clockRole,'launch');
  assert.equal(get('clock_network_latency').value,1.095);assert.equal(get('clock_network_latency').association.clock,'vclk_core_clock');
  assert.equal(get('clock_network_latency').association.clockRole,'capture');assert.equal(get('clock_crpr_adjustment').value,0);
  assert.equal(d.measurements.some(m=>m.metric==='explicit_clock_skew' || m.metric==='clock_uncertainty_adjustment'),false);
  assert.equal(d.unitSources.time!.line,15);assert.equal(d.unitSources.capacitance!.line,16);assert.equal(d.unitSources.capacitance!.unit,'pF');
  assert.equal(get('pin_fanout','clk_i').value,2); // Bare input port omitted by frozen structural parsing.
  const classifications=a.findings.map(f=>[f.category,f.state,f.confidence]);
  assert.deepEqual(classifications,[['CLOCK_SKEW_ANOMALY','UNSUPPORTED','NONE'],['DRIVER_SLEW_HIGH_FANOUT','UNSUPPORTED','NONE'],['ROUTING_DETOUR_CONGESTION','INCONCLUSIVE','LOW']]);
  assert.equal(a.findings.find(f=>f.category==='ROUTING_DETOUR_CONGESTION')!.triggerMetrics[0].value,-.5332);
  const observed=d.measurements.filter(m=>m.state==='observed'), diagFacts=a.evidence.filter(e=>e.diagnosticMeasurement);
  assert.equal(diagFacts.length,observed.length);assert.ok(diagFacts.length>100); assert.equal(new Set(observed.map(m=>m.id)).size,observed.length);
  assert.ok(a.findings.every(f=>f.diagnosticEvidenceIds!.length>0 && f.causation==='unverified' && !f.suggestedInvestigation.executable));
  assert.ok(a.findings.find(f=>f.category==='ROUTING_DETOUR_CONGESTION')!.relatedEntities.includes('openroad-tr-line-17'));
  assert.equal(result.sourceArtifacts!.manifestSha256,LOCAL_PHASE4_REGISTRATION.manifestSha256);
  // Row-addressed facts all retain manifest-verified timing and runtime-unit bytes.
  assert.ok(diagFacts.every(e=>e.diagnosticMeasurement!.provenance.source.artifactSha256===result.sourceArtifacts!.timingSha256));
  t.diagnostic(JSON.stringify({phase5bReal:{pathId:d.path.pathId,observed:observed.length,unknown:d.measurements.filter(m=>m.state==='unknown').length,
    pinRows:d.measurements.filter(m=>m.metric==='pin_step_delay').length,classifications,sourceArtifacts:result.sourceArtifacts}}));
});
test('Phase 5B public diagnostic method refuses forged measurements, units, freshness, path and verification metadata',()=>{
  const resolver=new Phase5HypothesisEvidence();
  for(const extra of [{measurements:[]},{diagnostics:{}},{units:{time:'ns'}},{verified:true},{sourceArtifacts:{timingSha256:'0'.repeat(64)}},{context:{stage:'route'}},{path:{endpoint:'other'}},{freshness:'CAPTURED_SNAPSHOT'},{limit:{pin:'other/P',value:0}},{command:'report_checks'}]) {
    const r=resolver.diagnose(owner,{...request,...extra});assert.equal(r.state,'UNAVAILABLE');assert.deepEqual(r.reasons,['CALLER_METADATA_REFUSED']);assert.equal(r.assessment,undefined);
  }
  assert.deepEqual(resolver.diagnose('other-owner',request).reasons,['AUTHENTICATED_OWNER_MISMATCH']);
  assert.deepEqual(resolver.diagnose(owner,{evidenceRef:'other-path'}).reasons,['UNREGISTERED_EVIDENCE_REFERENCE']);
  assert.deepEqual(resolver.diagnose(owner,null).reasons,['CALLER_METADATA_REFUSED']);
});
test('Phase 5B absent or changed timing/unit/manifest bytes refuse before parsing or diagnostic promotion',()=>{
  const root=resolve(tmpdir()), temp=mkdtempSync(join(root,'chipscope-phase5b-'));
  try {
    const registration={...structuredClone(LOCAL_PHASE4_REGISTRATION),directory:temp};
    const resolver=new Phase5HypothesisEvidence(registration);
    assert.deepEqual(resolver.diagnose(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
    const manifestName='openroad-phase2.provenance.json', manifestBytes=readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory,manifestName));
    const manifest=JSON.parse(manifestBytes.toString('utf8'));
    copyFileSync(join(LOCAL_PHASE4_REGISTRATION.directory,manifestName),join(temp,manifestName));
    for(const a of Object.values(manifest.artifacts) as Array<{file:string}>) copyFileSync(join(LOCAL_PHASE4_REGISTRATION.directory,a.file),join(temp,a.file));
    for(const key of ['timing','log','sdc','liberty']) {
      const name=manifest.artifacts[key].file, original=readFileSync(join(temp,name)), changed=Buffer.from(original);changed[0]^=1;
      writeFileSync(join(temp,name),changed);assert.deepEqual(resolver.diagnose(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);writeFileSync(join(temp,name),original);
    }
    const changed=Buffer.from(manifestBytes);changed[0]^=1;writeFileSync(join(temp,manifestName),changed);
    assert.deepEqual(resolver.diagnose(owner,request).reasons,['TRUSTED_CAPTURE_UNAVAILABLE_OR_INVALID']);
  } finally {const contained=relative(root,resolve(temp));assert.ok(contained && !contained.startsWith('..') && !isAbsolute(contained));rmSync(temp,{recursive:true,force:true});}
});
