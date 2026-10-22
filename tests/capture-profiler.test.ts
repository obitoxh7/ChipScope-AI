import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFileSync, existsSync } from 'node:fs';
import { build6Capture } from './support/build6Capture';
import { importedSpatialEvidence } from '../src/lib/importedSpatialEvidence';
import { buildCaptureGraph } from '../src/lib/engineering/captureGraph';
import { profileCapture, capturedPathGroup, capturedAnalysisScope } from '../src/lib/captureProfiler';
import type { TimingPath } from '../src/types';

const fixture=await build6Capture(),view=importedSpatialEvidence(fixture.reports)!,graph=buildCaptureGraph(fixture.reports,view),profile=profileCapture(fixture.reports,view,graph);
const eligible=view.paths.filter(p=>p.provenance?.canonicalSlack?.unit==='ns'&&Number.isFinite(p.provenance.canonicalSlack.value)),negative=eligible.filter(p=>p.provenance!.canonicalSlack!.value<0);
let resultIndex=1;while(existsSync(`.verification/build7-20261022/genuine-profile-${resultIndex}.json`))resultIndex++;writeFileSync(`.verification/build7-20261022/genuine-profile-${resultIndex}.json`,JSON.stringify({policy:profile.policy,state:profile.state,total:profile.totalCapturedPaths,negative:profile.negativeSlackPaths,minimum:profile.minimumObservedCapturedSlackNs,sum:profile.capturedSubsetNegativeSlackSumNs,groups:profile.groups,topInstances:profile.instances.slice(0,5),hotspots:profile.hotspots},null,2),{flag:'wx'});
test('genuine QoR derives all supported captured paths, source groups and all 11 hotspots without design WNS/TNS claims',()=>{
  assert.equal(profile.totalCapturedPaths,301);assert.equal(profile.supportedSlackPaths,eligible.length);assert.equal(profile.negativeSlackPaths,negative.length);
  assert.ok(profile.groups.length>1);assert.equal(profile.state,'PARTIAL');assert.equal(profile.minimumObservedCapturedSlackNs,null);assert.equal(profile.capturedSubsetNegativeSlackSumNs,null);
  for(const g of profile.groups){const matching=eligible.filter(p=>capturedPathGroup(p)===g.name&&capturedAnalysisScope(p)===g.scope);assert.equal(g.minimumObservedCapturedSlackNs,Math.min(...matching.map(p=>p.provenance!.canonicalSlack!.value)));assert.ok(Math.abs(g.capturedSubsetNegativeSlackSumNs!-matching.reduce((s,p)=>s+Math.min(0,p.provenance!.canonicalSlack!.value),0))<1e-9);}
  assert.ok(profile.groups.some(g=>g.scope==='recovery'&&g.name==='asynchronous'));
  assert.ok(profile.groups.some(g=>g.scope==='clock_gating'&&g.name==='gated clock'));
  assert.equal(new Set(profile.hotspots.map(h=>h.hotspotId)).size,11);assert.equal(profile.coverage.canonicalPlacedInstances,21297);
  assert.ok(profile.hotspots.every(h=>h.layer===null&&h.severity===null&&h.allAssociatedPlacedInstances>=h.violatingPathVisitedInstances));
  assert.ok(profile.instances.every(r=>new Set(r.pathIds).size===r.pathIds.length));
});
test('path 226 remains geometrically associated; path 101 remains absent from hotspot priority and blocked',()=>{
  const a=fixture.investigate(27957),b=fixture.investigate(6059);assert.ok(profile.hotspots.some(h=>h.hotspotId==='openroad-tr-line-17'&&h.pathIds.includes(a.selection.timingPathId)));assert.ok(profile.hotspots.every(h=>!h.pathIds.includes(b.selection.timingPathId)));
  assert.equal(a.result.preview!.previews.find(p=>p.hypothesisCategory==='ROUTING_DETOUR_CONGESTION')!.hypothesisState,'INCONCLUSIVE');assert.equal(b.result.preview!.state,'BLOCKED_EVIDENCE');
});
function synthetic(slacks:Array<number|null>,pins?:string[][]){const reports=structuredClone(fixture.reports),timing=reports.find(r=>r.metrics.timing_paths?.length)!;timing.metrics.timing_paths=slacks.map((value,i)=>{const p=structuredClone(timing.metrics.timing_paths![i]);p.id='synthetic-path-'+i;if(value===null)delete p.provenance!.canonicalSlack;else p.provenance!.canonicalSlack={value,unit:'ns'};if(pins)p.pathElements=pins[i].map(pin=>({pin,type:'',incr:0,path:0}));return p;});return reports;}
const resolved=view.resolutions.filter(r=>r.physicalName),u=resolved[0],v=resolved[1];
function calculate(reports:ReturnType<typeof synthetic>){const v=importedSpatialEvidence(reports)!,g=buildCaptureGraph(reports,v);return {v,g,p:profileCapture(reports,v,g)};}
test('zero violations and one violation preserve zero versus unavailable and deduplicate repeated visits',()=>{
  const none=calculate(synthetic([0,.2]));assert.equal(none.p.negativeSlackPaths,0);assert.equal(none.p.capturedSubsetNegativeSlackSumNs,0);assert.equal(none.p.instances.length,0);
  const one=calculate(synthetic([-.2],[[u.staName+'/A',u.staName+'/Y',v.staName+'/A',u.staName+'/A']]));const row=one.p.instances.find(r=>r.instanceName===u.physicalName)!;assert.equal(row.distinctNegativePaths,1);assert.equal(row.capturedPathNegativeSlackSumNs,-.2);assert.equal(one.g.nodes.filter(n=>n.type==='occurrence'&&n.label===u.staName).length,2);
});
test('multiple failing paths count each physical instance once per path and preserve stable ranking ties',()=>{
  const r=calculate(synthetic([-.3,-.1],[[u.staName+'/A',v.staName+'/A',u.staName+'/Y'],[u.staName+'/A',v.staName+'/A']]));
  assert.ok(r.p.instances.every(i=>i.distinctNegativePaths===2&&i.worstCapturedSlackNs===-.3));assert.deepEqual(r.p.instances.map(i=>i.canonicalIdentity),r.p.instances.map(i=>i.canonicalIdentity).sort());assert.equal(r.p.instances[0].capturedPathNegativeSlackSumNs,-.4);
});
test('missing and unsupported slack are explicit coverage gaps, never zeros',()=>{for(const value of [null,NaN,Infinity]){const r=calculate(synthetic([value]));assert.equal(r.p.supportedSlackPaths,0);assert.equal(r.p.state,'UNAVAILABLE');assert.equal(r.p.minimumObservedCapturedSlackNs,null);assert.equal(r.p.capturedSubsetNegativeSlackSumNs,null);assert.equal(r.p.instances.length,0);}});
test('unknown group and ambiguous group headers are unclassified even with a clock-like pin name',()=>{for(const header of ['','Path Group: other\n','Path Group: clk\nPath Group: clk\n']){const reports=synthetic([-.2]),p=reports.find(r=>r.metrics.timing_paths?.length)!.metrics.timing_paths![0];p.provenance!.excerpt=p.provenance!.excerpt.replace(/^Path Group:.*\r?\n/m,'');p.provenance!.excerpt=header+p.provenance!.excerpt;assert.equal(capturedPathGroup(p),null);const r=calculate(reports);assert.equal(r.p.unclassifiedPaths,1);assert.equal(r.p.minimumObservedCapturedSlackNs,null);assert.equal(r.p.instances.length,0);}});
test('setup/hold and different reported groups remain separate with no unified QoR scalar',()=>{
  const reports=synthetic([-.3,-.1]),paths=reports.find(r=>r.metrics.timing_paths?.length)!.metrics.timing_paths!;paths[1].provenance!.timingScope='hold';let r=calculate(reports);assert.equal(r.p.groups.length,2);assert.equal(r.p.state,'PARTIAL');assert.equal(r.p.minimumObservedCapturedSlackNs,null);
  paths[1].provenance!.timingScope='setup';paths[1].provenance!.excerpt=paths[1].provenance!.excerpt.replace(`Path Group: ${paths[1].group}`,'Path Group: other');paths[1].group='other';r=calculate(reports);assert.equal(r.p.groups.length,2);assert.equal(r.p.capturedSubsetNegativeSlackSumNs,null);
});
test('ambiguous resolver results are withheld from ranking; empty congestion stays an empty source observation',()=>{
  const reports=synthetic([-.2],[[u.staName+'/A']]),v=importedSpatialEvidence(reports)!;v.resolutions[0].state='AMBIGUOUS';v.resolutions[0].physicalName=null;const g=buildCaptureGraph(reports,v),p=profileCapture(reports,v,g);assert.equal(p.instances.length,0);assert.ok(p.coverage.ambiguousOccurrences>0);
  const ce=reports.find(r=>r.spatialEvidence?.kind==='congestion')!.spatialEvidence!;if(ce.kind==='congestion')ce.evidence.hotspots=[];assert.equal(calculate(reports).p.hotspots.length,0);
});
test('duplicate graph associations do not inflate paths, instances or geometric priority; order stays deterministic',()=>{
  const duplicate=structuredClone(graph);duplicate.edges.push(...duplicate.edges.filter(e=>['PATH_HAS_GEOMETRIC_ASSOCIATION','STAGE_BELONGS_TO_OCCURRENCE','OCCURRENCE_RESOLVES_TO_INSTANCE'].includes(e.relation)));assert.deepEqual(profileCapture(fixture.reports,view,duplicate),profile);
  const reverse={...graph,nodes:[...graph.nodes].reverse(),edges:[...graph.edges].reverse()};assert.deepEqual(profileCapture(fixture.reports,view,reverse),profile);
  assert.deepEqual(profileCapture([...fixture.reports].reverse(),view,graph),profile,'Timing role is selected by artifact identity, never an empty timing_paths array on a spatial report.');
});
for(const kind of ['hash','corner','mode','capture','graph','geometry','line'] as const)test(`source/identity binding refuses ${kind} mismatch`,()=>{
  const input=structuredClone({reports:fixture.reports,view,graph}),r=input.reports[0];
  if(kind==='hash')r.ingestionIdentity!.artifactChecksum='0'.repeat(64);if(kind==='corner')r.corner='other';if(kind==='mode')r.mode='other';if(kind==='capture')input.view.capture.captureId='other';if(kind==='graph')input.graph.captureKey='other';
  if(kind==='geometry')input.graph.nodes.find(n=>n.type==='placement')!.properties.xMicrons=999;if(kind==='line')input.graph.nodes.find(n=>n.type==='placement')!.sources![0].lineStart++;
  assert.throws(()=>profileCapture(input.reports,input.view,input.graph),/refused/);
});
