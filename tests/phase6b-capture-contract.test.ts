import assert from 'node:assert/strict';
import test from 'node:test';
import { CAPTURE_KINDS, DIAGNOSTIC_CAPTURE_PLAN, type CaptureClaim, type DiagnosticCaptureBundle } from '../src/lib/engineering/captureContract';
import { DiagnosticCaptureRegistry, capturedDiagnosticsForHypotheses, compareDiagnosticCaptures, readCapturedRaw, captureGapAvailability } from '../server/diagnosticCapture';
import { derivePathHypotheses } from '../src/lib/engineering/hypotheses';
import { deriveInvestigationPlan } from '../src/lib/engineering/investigation';
import { sha256 } from '../server/phase4Target';
import { captureFixture } from './helpers/phase6bSynthetic';

const status=(b:DiagnosticCaptureBundle,kind:string)=>b.completeness.find(e=>e.kind===kind)!.status;
const claims:CaptureClaim[]=['ENDPOINT_IDENTITY','ORDERED_PATH_IDENTITY','ACTIVE_ARC_IDENTITY','TIMING_VALUE_COMPARISON','ROUTING_MECHANISM'];
test('Phase 6B code-owned plan defines seven observations and no executable unsupported capability',()=>{
  assert.deepEqual(DIAGNOSTIC_CAPTURE_PLAN.observations.map(o=>o.kind),CAPTURE_KINDS);
  assert.equal(DIAGNOSTIC_CAPTURE_PLAN.executable,false);assert.ok(Object.isFrozen(DIAGNOSTIC_CAPTURE_PLAN.templates));
  for(const kind of ['ACTIVE_ARC_DELAY','ROUTING_REFERENCE']){const o=DIAGNOSTIC_CAPTURE_PLAN.observations.find(o=>o.kind===kind)!;assert.equal(o.capability,null);assert.equal(o.parserVersion,null);assert.equal(o.unitSemantics,'UNVALIDATED');}
  assert.ok(DIAGNOSTIC_CAPTURE_PLAN.observations.every(o=>o.failureBehavior==='WITHHOLD_DEPENDENT_CLAIMS'));
});
test('Phase 6B historical assessment preserves partial and unavailable evidence without retroactive plan execution',()=>{
  const f=captureFixture(),b=f.resolve();assert.equal(status(b,'TIMING_CHECK_IDENTITY'),'CAPTURED');assert.equal(status(b,'TIMING_SUMMARY'),'CAPTURED');assert.equal(status(b,'UNIT_EVIDENCE'),'CAPTURED');
  assert.equal(status(b,'ORDERED_PATH_OBSERVATIONS'),'PARTIAL');assert.equal(status(b,'CLOCK_OBSERVATIONS'),'PARTIAL');assert.equal(status(b,'ACTIVE_ARC_DELAY'),'UNSUPPORTED');assert.equal(status(b,'ROUTING_REFERENCE'),'UNAVAILABLE');
  assert.equal(b.state.event.executedPlanVersion,null);assert.equal(b.state.analysis.parasiticArtifactSha256,null);assert.equal(b.executable,false);assert.equal(b.execution,'ASSESSMENT_ONLY');assert.equal(b.observations.slack!.value,-.25);
});
test('Phase 6B supported units normalize the registered fixed text only',()=>{
  const f=captureFixture(),b=f.resolve(),d=capturedDiagnosticsForHypotheses(b,f.input.run.context,f.input.selection)!;
  assert.equal(d.measurements.find(m=>m.metric==='pin_slew' && m.association.pin==='launch/Z9')!.value,.127);
  assert.equal(d.measurements.find(m=>m.metric==='pin_capacitance' && m.association.pin==='launch/Z9')!.value,.014);
});
test('Phase 6B sealed raw bytes remain retrievable, copied and source-bound',()=>{
  const f=captureFixture(),b=f.resolve(),a=b.artifacts.find(a=>a.role==='TIMING_REPORT')!;
  const raw=readCapturedRaw(f.source.ownerId,b,a.id);assert.equal(sha256(raw.bytes),a.sha256);raw.bytes[0]^=1;
  assert.equal(sha256(readCapturedRaw(f.source.ownerId,b,a.id).bytes),a.sha256);assert.throws(()=>readCapturedRaw('another-owner',b,a.id));
  assert.throws(()=>readCapturedRaw(f.source.ownerId,b,'missing'));
});
test('Phase 6B endpoint compatibility does not transfer stronger claim authority',()=>{
  const f=captureFixture(),a=f.resolve(),b=f.resolve();assert.equal(compareDiagnosticCaptures(a,b,'ENDPOINT_IDENTITY').status,'COMPATIBLE');
  for(const claim of claims.slice(1))assert.notEqual(compareDiagnosticCaptures(a,b,claim).status,'COMPATIBLE');
});
for(const [name,mutate]of [
  ['reopened relabelled original',(b:DiagnosticCaptureBundle)=>{b.state.origin='HISTORICAL_CAPTURE';}],
  ['same endpoint promoted exact path',(b:DiagnosticCaptureBundle)=>{b.completeness.find(e=>e.kind==='ORDERED_PATH_OBSERVATIONS')!.status='CAPTURED';}],
  ['pins promoted active arcs',(b:DiagnosticCaptureBundle)=>{b.completeness.find(e=>e.kind==='ACTIVE_ARC_DELAY')!.status='CAPTURED';}],
  ['same ODB promoted same parasitics',(b:DiagnosticCaptureBundle)=>{b.state.analysis.parasiticArtifactSha256=b.state.inputs.exportedSnapshotSha256;}],
  ['same SDC promoted timing state',(b:DiagnosticCaptureBundle)=>{b.state.analysis.runtimeInventorySha256=b.state.inputs.sdcSha256;}],
  ['same tool promoted state',(b:DiagnosticCaptureBundle)=>{b.state.analysis.runtimeInventorySha256=b.state.tool.executableSha256;}],
  ['partial promoted complete',(b:DiagnosticCaptureBundle)=>{b.completeness.find(e=>e.kind==='CLOCK_OBSERVATIONS')!.status='CAPTURED';}],
  ['unsupported promoted good',(b:DiagnosticCaptureBundle)=>{b.completeness.find(e=>e.kind==='ACTIVE_ARC_DELAY')!.status='CAPTURED';}],
  ['capture parser substituted',(b:DiagnosticCaptureBundle)=>{b.artifacts[0].parserVersion='invented';}],
  ['capture template substituted',(b:DiagnosticCaptureBundle)=>{b.artifacts[0].templateVersion=999;}],
  ['target changed',(b:DiagnosticCaptureBundle)=>{b.target.endpoint='other';}],
  ['overlap promoted routing proof',(b:DiagnosticCaptureBundle)=>{b.completeness.find(e=>e.kind==='ROUTING_REFERENCE')!.status='CAPTURED';}],
  ['coordinate promoted routed length',(b:DiagnosticCaptureBundle)=>{Object.assign(b.observations,{routeLength:17});}],
  ['net name promoted arc',(b:DiagnosticCaptureBundle)=>{Object.assign(b.observations,{activeArc:'net'});}],
  ['arrival promoted native incremental delay',(b:DiagnosticCaptureBundle)=>{Object.assign(b.observations,{cellDelay:1});}],
  ['adjacent subtraction promoted arc delay',(b:DiagnosticCaptureBundle)=>{Object.assign(b.observations,{nativeNetDelay:0});}],
  ['latency promoted skew',(b:DiagnosticCaptureBundle)=>{Object.assign(b.observations,{skew:1});}],
  ['CRPR promoted uncertainty',(b:DiagnosticCaptureBundle)=>{Object.assign(b.observations,{uncertainty:0});}],
  ['missing diagnostic filled zero',(b:DiagnosticCaptureBundle)=>{Object.assign(b.observations,{missingDelay:0});}],
  ['future capture claimed executed',(b:DiagnosticCaptureBundle)=>{Object.assign(b,{execution:'CAPTURED',executable:true});}],
  ['historical upgraded new plan',(b:DiagnosticCaptureBundle)=>{b.state.event.executedPlanVersion=1;}],
] as const)test(`Phase 6B forged serialized bundle: ${name}`,()=>{
  const f=captureFixture();f.source.state.origin='REOPENED_DIAGNOSTIC';const original=f.resolve(),copy=structuredClone(original);mutate(copy);
  for(const claim of claims)assert.equal(compareDiagnosticCaptures(original,copy,claim).status,'UNAVAILABLE');
  assert.throws(()=>capturedDiagnosticsForHypotheses(copy,f.input.run.context,f.input.selection));
});
for(const axis of ['ownerId','projectId','workspaceId','design','runId','stage','corner','mode','scenario'] as const)test(`Phase 6B different ${axis} cannot share claim context`,()=>{
  const f=captureFixture(),a=f.resolve();f.source.state.context[axis]='another';const b=f.resolve();
  for(const claim of claims)assert.equal(compareDiagnosticCaptures(a,b,claim).status,'INCOMPATIBLE');
  assert.equal(capturedDiagnosticsForHypotheses(b,f.input.run.context,f.input.selection),null);
});
test('Phase 6B unknown fingerprints do not compare equal for timing',()=>{
  const f=captureFixture(),a=f.resolve(),b=f.resolve();assert.equal(compareDiagnosticCaptures(a,b,'TIMING_VALUE_COMPARISON').status,'UNAVAILABLE');
  assert.ok(compareDiagnosticCaptures(a,b,'TIMING_VALUE_COMPARISON').reasons[0].startsWith('UNKNOWN_'));
});
test('Phase 6B unsupported JSON cannot be normalized using report_units',()=>{
  const f=captureFixture();f.source.format='OPENSTA_JSON';f.bytes[f.parserInput.fileName]=Buffer.from('{"checks":[]}');f.source.artifacts[0].sha256=sha256(f.bytes[f.parserInput.fileName]);
  const b=f.resolve();assert.equal(status(b,'UNIT_EVIDENCE'),'UNSUPPORTED');assert.equal(b.observations.diagnostics,null);assert.equal(b.observations.slack,null);
});
test('Phase 6B missing units preserve identity but withhold numeric evidence',()=>{
  const f=captureFixture();delete f.bytes['synthetic-units.log'];const b=f.resolve();assert.equal(status(b,'TIMING_CHECK_IDENTITY'),'CAPTURED');assert.equal(status(b,'UNIT_EVIDENCE'),'UNAVAILABLE');assert.equal(b.observations.diagnostics,null);
});
test('Phase 6B failed raw timing cannot become known or zero evidence',()=>{
  const f=captureFixture();f.bytes[f.parserInput.fileName]=Buffer.from('CHANGED');const b=f.resolve();assert.equal(status(b,'TIMING_CHECK_IDENTITY'),'FAILED');assert.equal(b.observations.slack,null);assert.equal(b.observations.diagnostics,null);
});
test('Phase 6B duplicate raw bytes do not increase evidence support',()=>{
  const f=captureFixture(),a=f.resolve();f.source.artifacts.push({...f.source.artifacts[0]});const b=f.resolve();assert.deepEqual(a,b);
});
test('Phase 6B conflicting raw artifacts are not silently merged',()=>{
  const f=captureFixture();f.bytes['other.rpt']=Buffer.from(f.parserInput.text.replace('250','251'));f.source.artifacts.push({role:'TIMING_REPORT',fileName:'other.rpt',sha256:sha256(f.bytes['other.rpt'])});
  const b=f.resolve();assert.equal(status(b,'TIMING_CHECK_IDENTITY'),'AMBIGUOUS');assert.equal(b.observations.diagnostics,null);
});
test('Phase 6B post-capture raw byte changes invalidate consumption and compatibility',()=>{
  const f=captureFixture(),a=f.resolve();f.bytes[f.parserInput.fileName][0]^=1;
  assert.equal(compareDiagnosticCaptures(a,a,'ENDPOINT_IDENTITY').status,'UNAVAILABLE');assert.throws(()=>readCapturedRaw(f.source.ownerId,a,a.artifacts[0].id));
  assert.throws(()=>capturedDiagnosticsForHypotheses(a,f.input.run.context,f.input.selection));
});
test('Phase 6B substituted parser provenance is refused before diagnostic consumption',()=>{
  const f=captureFixture();f.source.selection.path.provenance!.parserVersion='fake';const b=f.resolve();assert.equal(status(b,'TIMING_CHECK_IDENTITY'),'FAILED');assert.equal(b.observations.diagnostics,null);
});
for(const extra of [{command:'repair_design'},{plan:{}},{origin:'AUTHORITATIVE_CAPTURE'},{evidenceClass:'ACTIVE_ARC'},{normalizedEvidence:{value:0}},{approved:true},{llm:'complete'}])test(`Phase 6B public input rejects ${Object.keys(extra)[0]}`,()=>{
  const f=captureFixture(),r=new DiagnosticCaptureRegistry(f.source);assert.throws(()=>r.resolve(f.source.ownerId,{sourceRef:f.source.reference,...extra}));
});
test('Phase 6B arbitrary capture commands and artifact traversal cannot enter registration',()=>{
  const f=captureFixture();assert.throws(()=>new DiagnosticCaptureRegistry({...f.source,command:'repair_design'} as never));
  f.source.artifacts[0].fileName='../capture.rpt';assert.throws(()=>new DiagnosticCaptureRegistry(f.source));
});
test('Phase 6B raw output absent prevents normalized evidence acceptance',()=>{
  const f=captureFixture();delete f.bytes[f.parserInput.fileName];const b=f.resolve();assert.equal(b.observations.diagnostics,null);assert.equal(b.observations.slack,null);assert.equal(status(b,'TIMING_SUMMARY'),'UNAVAILABLE');
});
for(const freshness of ['STALE','UNKNOWN'] as const)test(`Phase 6B ${freshness} cannot become current diagnostic evidence`,()=>{
  const f=captureFixture();f.source.state.freshness=freshness;const b=f.resolve();assert.equal(capturedDiagnosticsForHypotheses(b,f.input.run.context,f.input.selection),null);
  assert.equal(compareDiagnosticCaptures(b,b,'ENDPOINT_IDENTITY').status,'UNAVAILABLE');
});
test('Phase 6B reopened evidence cannot enter original-capture hypotheses',()=>{
  const f=captureFixture();f.source.state.origin='REOPENED_DIAGNOSTIC';const b=f.resolve();assert.equal(capturedDiagnosticsForHypotheses(b,f.input.run.context,f.input.selection),null);
});
test('Phase 6B old capture cannot claim future plan execution',()=>{
  const f=captureFixture();f.source.state.event.executedPlanVersion=1;assert.throws(()=>f.resolve());
});
test('Phase 6B future authoritative capture requires a recorded event instead of proposal metadata',()=>{
  const f=captureFixture();f.source.state.origin='AUTHORITATIVE_CAPTURE';assert.throws(()=>f.resolve());
});
test('Phase 6B verified capture preserves Phase 5 diagnostics and never raises hypothesis confidence',()=>{
  const f=captureFixture(),b=f.resolve(),d=capturedDiagnosticsForHypotheses(b,f.input.run.context,f.input.selection)!;
  const before=derivePathHypotheses(f.input),after=derivePathHypotheses({...f.input,diagnostics:d});assert.deepEqual(after,before);
  assert.ok(after.findings.every(f=>f.confidence==='NONE'||f.confidence==='LOW'));assert.ok(after.findings.every(f=>f.state!=='SUPPORTED_CANDIDATE'));
});
test('Phase 6B capture-aware previews distinguish uncaptured and unsupported gaps without acquisition approval',()=>{
  const f=captureFixture(),b=f.resolve(),p=deriveInvestigationPlan(f.input),gaps=captureGapAvailability(b,p);
  assert.equal(gaps.find(g=>g.gapCode==='ROUTED_NET_DETOUR_REFERENCE')!.disposition,'NEVER_CAPTURED');
  assert.equal(gaps.find(g=>g.gapCode==='VALIDATED_DATA_CELL_NET_DELAY_DECOMPOSITION')!.disposition,'UNSUPPORTED_BY_VALIDATED_CAPABILITY');
  assert.ok(gaps.every(g=>!g.executable&&!g.approvedDiagnosticAvailable));assert.ok(p.previews.every(p=>p.expectedImpact===null && p.causation==='unverified'));
});
test('Phase 6B preview mismatch cannot attach another capture state',()=>{
  const f=captureFixture(),b=f.resolve(),p=deriveInvestigationPlan(f.input);p.subject!.endpoint='wrong';assert.throws(()=>captureGapAvailability(b,p));
});
test('Phase 6B sealed bundles reject mutation and raw registration retains schema versions',()=>{
  const f=captureFixture(),b=f.resolve();assert.throws(()=>{b.state.origin='REOPENED_DIAGNOSTIC';});assert.throws(()=>{b.completeness[0].status='FAILED';});
  assert.ok(b.artifacts.every(a=>a.stateIdentity===b.stateIdentity));assert.equal(compareDiagnosticCaptures(b,b,'not-a-claim' as CaptureClaim).status,'UNAVAILABLE');
});

function replaceRaw(f:ReturnType<typeof captureFixture>,role:string,text:string) {
  const a=f.source.artifacts.find(a=>a.role===role)!;f.bytes[a.fileName]=Buffer.from(text);a.sha256=sha256(f.bytes[a.fileName]);
  if(role==='RECIPE')f.source.state.preparation.scriptSha256=a.sha256;
}
test('Phase 6B future event metadata and registration cannot manufacture a live capture receipt',()=>{
  const f=captureFixture();f.source.state.origin='AUTHORITATIVE_CAPTURE';f.source.state.event={capturedAt:'2026-10-05T00:00:00Z',sequence:1,executedPlanVersion:1};
  f.bytes['grant.json']=Buffer.from(JSON.stringify(f.source.state));f.source.state.registrationSha256=sha256(f.bytes['grant.json']);
  f.source.artifacts.push({role:'REGISTRATION',fileName:'grant.json',sha256:f.source.state.registrationSha256});
  assert.throws(()=>f.resolve(),/issuer is not implemented/);
});
test('Phase 6B native fatal channel prevents numeric consumption while preserving raw error provenance',()=>{
  const f=captureFixture();replaceRaw(f,'UNIT_LOG',' time 1ps\n capacitance 1fF\n[WARNING ORD-0012] Example warning\n[ERROR STA-0001] Example fatal state');
  const b=f.resolve();assert.equal(status(b,'TIMING_CHECK_IDENTITY'),'FAILED');assert.equal(b.observations.diagnostics,null);
  assert.equal(b.channels.warnings.length,1);assert.equal(b.channels.errors.length,1);assert.equal(b.channels.stderr,'UNAVAILABLE');
});
for(const unitText of [' time 1ps\n time 1ns\n capacitance 1fF',' time 1unknown\n capacitance 1fF'])test(`Phase 6B conflicting or unsupported native units: ${unitText.split('\n')[0]}`,()=>{
  const f=captureFixture();replaceRaw(f,'UNIT_LOG',unitText);const b=f.resolve();assert.equal(status(b,'UNIT_EVIDENCE'),'UNAVAILABLE');assert.equal(b.observations.slack,null);
});
test('Phase 6B unrelated report recipe cannot grant fixed-text encoding semantics',()=>{
  const f=captureFixture();replaceRaw(f,'RECIPE','report_units\nreport_checks -format json');const b=f.resolve();assert.equal(status(b,'UNIT_EVIDENCE'),'UNAVAILABLE');assert.equal(b.observations.diagnostics,null);
});
test('Phase 6B unit observation after report cannot certify capture-time encoding',()=>{
  const f=captureFixture();replaceRaw(f,'RECIPE',DIAGNOSTIC_CAPTURE_PLAN.templates.OPENSTA_EXPANDED_SETUP_V1.command+'\nreport_units');assert.equal(status(f.resolve(),'UNIT_EVIDENCE'),'UNAVAILABLE');
});
for(const token of ['NaN','Infinity','1e999'])test(`Phase 6B native nonfinite slack ${token} is refused`,()=>{
  const f=captureFixture();replaceRaw(f,'TIMING_REPORT',f.parserInput.text.replace('-250',' '+token));const b=f.resolve();assert.equal(status(b,'TIMING_SUMMARY'),'FAILED');assert.equal(b.observations.slack,null);
});
test('Phase 6B wrong native path group cannot use matching endpoint to bind evidence',()=>{
  const f=captureFixture();replaceRaw(f,'TIMING_REPORT',f.parserInput.text.replace('Path Group: virtual','Path Group: virtual-other'));assert.equal(status(f.resolve(),'TIMING_CHECK_IDENTITY'),'FAILED');
});
test('Phase 6B missing optional uncertainty preserves unrelated captured facts',()=>{
  const f=captureFixture();replaceRaw(f,'TIMING_REPORT',f.parserInput.text.split('\n').map(l=>l.includes('clock uncertainty')?'':l).join('\n'));
  const b=f.resolve();assert.equal(status(b,'TIMING_SUMMARY'),'CAPTURED');assert.equal(status(b,'UNIT_EVIDENCE'),'CAPTURED');assert.equal(status(b,'CLOCK_OBSERVATIONS'),'PARTIAL');
  assert.ok(!b.observations.diagnostics!.measurements.some(m=>m.metric==='clock_uncertainty_adjustment'));
});
for(const mutate of [
  (p:ReturnType<typeof deriveInvestigationPlan>)=>{p.subject!.group='wrong';},
  (p:ReturnType<typeof deriveInvestigationPlan>)=>{p.previews[0].subject.endpoint='wrong';},
  (p:ReturnType<typeof deriveInvestigationPlan>)=>{p.selection.timingPathId='wrong';},
])test('Phase 6B full preview and each child subject must bind capture target',()=>{
  const f=captureFixture(),b=f.resolve(),p=deriveInvestigationPlan(f.input);mutate(p);assert.throws(()=>captureGapAvailability(b,p));
});
test('Phase 6B unknown preparation version and extra state metadata fail closed',()=>{
  const f=captureFixture();f.source.state.preparation.recipeVersion='unknown';assert.throws(()=>f.resolve());f.source.state.preparation.recipeVersion=null;
  Object.assign(f.source.state,{sameState:true});assert.throws(()=>f.resolve());
});
test('Phase 6B raw JSON retains unvalidated grammar without pretending to have a text parser',()=>{
  const f=captureFixture();f.source.format='OPENSTA_JSON';replaceRaw(f,'TIMING_REPORT','{"checks":[]}');const b=f.resolve(),a=b.artifacts.find(a=>a.role==='TIMING_REPORT')!;
  assert.equal(a.capability,'OPENSTA_JSON_RAW_UNVALIDATED');assert.equal(a.parserVersion,null);assert.equal(a.templateVersion,null);
  assert.equal(Buffer.from(readCapturedRaw(f.source.ownerId,b,a.id).bytes).toString(),' {"checks":[]}'.trim());
});
