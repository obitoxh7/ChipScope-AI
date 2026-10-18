import assert from 'node:assert/strict';
import test from 'node:test';
import { build6Capture } from './support/build6Capture';
import { importedSpatialEvidence } from '../src/lib/importedSpatialEvidence';
import { buildCaptureGraph } from '../src/lib/engineering/captureGraph';

const fixture=await build6Capture(),view=importedSpatialEvidence(fixture.reports)!;
const start=performance.now(),graph=buildCaptureGraph(fixture.reports,view);
console.info(JSON.stringify({graphProjectionMs:performance.now()-start,nodes:graph.nodes.length,edges:graph.edges.length}));
test('genuine capture graph is deterministic, immutable, source bound and referentially complete',()=>{
  const before=structuredClone(fixture.reports);assert.deepEqual(buildCaptureGraph(fixture.reports,view),graph);assert.deepEqual(fixture.reports,before);
  const ids=new Set(graph.nodes.map(n=>n.id));assert.equal(ids.size,graph.nodes.length);
  for(const e of graph.edges){assert.ok(ids.has(e.from)&&ids.has(e.to));assert.ok(e.sources?.length);assert.equal(e.causation,'unverified');if(e.kind==='derived')assert.ok(e.derivation);}
  const instances=graph.nodes.filter(n=>n.type==='instance');assert.equal(new Set(instances.map(n=>n.properties.physicalName)).size,instances.length);
  assert.equal(graph.nodes.filter(n=>n.type==='path').length,301);assert.equal(graph.nodes.filter(n=>n.type==='hotspot').length,11);
  assert.ok(graph.nodes.filter(n=>n.type==='hotspot').every(n=>n.properties.layer===null&&n.properties.severity===null));
  assert.ok(graph.nodes.filter(n=>n.type==='stage').every(n=>n.properties.individualSourceLine===null));
});
test('path 226 has noncausal source-backed overlap; path 101 has no association edge',()=>{
  const a=fixture.investigate(27957),b=fixture.investigate(6059),pn=graph.pathNodes[a.selection.timingPathId];
  const overlap=graph.edges.find(e=>e.from===pn&&e.relation==='PATH_HAS_GEOMETRIC_ASSOCIATION')!;assert.ok(overlap);
  assert.equal(graph.nodes.find(n=>n.id===overlap.to)!.label,'openroad-tr-line-17');assert.ok(overlap.sources!.some(s=>s.lineStart===8677));assert.equal(overlap.kind,'derived');
  assert.ok(!graph.edges.some(e=>e.from===graph.pathNodes[b.selection.timingPathId]&&e.relation==='PATH_HAS_GEOMETRIC_ASSOCIATION'));
  assert.equal(a.result.preview!.previews.find(h=>h.hypothesisCategory==='ROUTING_DETOUR_CONGESTION')!.confidence,'LOW');assert.equal(b.result.preview!.state,'BLOCKED_EVIDENCE');
});
test('stage order, consecutive pins, repeated visits and port gaps have separate occurrence identities',()=>{
  const reports=structuredClone(fixture.reports),timing=reports.find(r=>r.metrics.timing_paths?.length)!,path=timing.metrics.timing_paths![0];
  const name=view.resolutions.find(r=>r.physicalName)!.staName;
  path.pathElements=[`${name}/A`,`${name}/Y`,'port_i',`${name}/A`,'missing_instance/A',`${name}/Y`].map(pin=>({pin,type:'',incr:0,path:0}));
  timing.metrics.timing_paths=[path];const v=importedSpatialEvidence(reports)!,g=buildCaptureGraph(reports,v);
  assert.deepEqual(g.nodes.filter(n=>n.type==='stage').map(n=>n.properties.ordinal),[0,1,2,3,4,5]);
  const occurrences=g.nodes.filter(n=>n.type==='occurrence');assert.deepEqual(occurrences.map(n=>n.properties.firstStageOrdinal),[0,3,4,5]);
  const firstStages=g.edges.filter(e=>e.relation==='STAGE_BELONGS_TO_OCCURRENCE'&&e.to===occurrences[0].id);assert.equal(firstStages.length,2);
  assert.ok(!g.edges.some(e=>e.from===occurrences[0].id&&e.to===occurrences[1].id));
  assert.equal(g.nodes.filter(n=>n.type==='instance').length,1);assert.equal(occurrences[2].properties.resolution,'UNRESOLVED');
});
for(const kind of ['hash','owner','run','manifest','source-report','stale-path'] as const)test(`graph refuses ${kind} mismatch`,()=>{
  const reports=structuredClone(fixture.reports),r=reports[0];
  if(kind==='hash')r.ingestionIdentity!.artifactChecksum='0'.repeat(64);
  if(kind==='owner')r.ingestionIdentity!.ownerId='other';
  if(kind==='run')r.runId='other';
  if(kind==='manifest')r.captureProvenance!.manifestSha256='0'.repeat(64);
  if(kind==='source-report')r.fileName='unrelated.rpt';
  if(kind==='stale-path')fixture.report.metrics.timing_paths![0].id='changed-temporarily';
  try{assert.throws(()=>buildCaptureGraph(reports,view),/Graph refused/);}finally{if(kind==='stale-path')fixture.report.metrics.timing_paths![0].id=graph.nodes.find(n=>n.type==='path')!.properties.timingPathId as string;}
});
test('missing placement produces unresolved occurrences and no invented physical nodes',()=>{
  const reports=fixture.reports.filter(r=>r.spatialEvidence?.kind!=='placement'),g=buildCaptureGraph(reports,importedSpatialEvidence(reports)!);
  assert.equal(g.nodes.filter(n=>['instance','placement'].includes(n.type)).length,0);assert.ok(g.nodes.some(n=>n.type==='occurrence'&&n.properties.resolution==='UNRESOLVED'));
});
