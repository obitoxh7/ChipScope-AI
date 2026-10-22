import assert from 'node:assert/strict';
import test from 'node:test';
import { build6Capture } from './support/build6Capture';
import { importedSpatialEvidence } from '../src/lib/importedSpatialEvidence';
import { buildCaptureGraph } from '../src/lib/engineering/captureGraph';
import { deriveEcoCandidates } from '../src/lib/ecoCandidates';
import { physicalSnapshot } from '../server/physicalSnapshot';
import { evidenceMarkdown, markdownText } from '../src/lib/evidenceMarkdown';
const fixture=await build6Capture(),view=importedSpatialEvidence(fixture.reports)!,graph=buildCaptureGraph(fixture.reports,view),a=fixture.investigate(27957);
const physical=physicalSnapshot('local-developer',{captureId:a.selection.captureId,manifestSha256:a.selection.manifestSha256},fixture.records);
for(const line of [27957,6059])test(`genuine selected path ${line}: exact source masters, occurrences and top three supported origin hops`,()=>{
  const path=view.paths.find(p=>p.provenance?.sourceLineStart===line)!,c=deriveEcoCandidates(fixture.reports,view,graph,path,physical);
  assert.equal(c.longHops.length,3);assert.equal(c.timingPathId,path.id);assert.equal(c.executable,false);assert.equal(c.expectedImprovement,null);assert.deepEqual(c.replacementCandidates,[]);assert.ok(c.variants.length>0);assert.ok(c.variants.every(v=>v.masterConsistency==='MATCHED'&&v.defMaster&&v.sources[0].lineStart!>0));
  assert.ok(c.variants.some(v=>['1','2'].includes(v.naming.variant!)));assert.ok(c.longHops.every(h=>h.individualTimingSourceLines===null&&graph.nodes.some(n=>n.id===h.fromOccurrenceId)&&graph.nodes.some(n=>n.id===h.toOccurrenceId)));
  for(const h of c.longHops)assert.equal(h.distanceMicrons,Math.abs(h.fromPointMicrons[0]-h.toPointMicrons[0])+Math.abs(h.fromPointMicrons[1]-h.toPointMicrons[1]));
  assert.ok(c.longHops[0].distanceMicrons>=c.longHops[1].distanceMicrons);assert.equal(c.span.state,line===27957?'PARTIAL':'COMPLETE');
  if(line===27957){assert.ok(Math.abs(c.longHops[0].distanceMicrons-369.16)<1e-9);assert.ok(c.variants.some(v=>v.instanceName==='_18070_'&&v.hotspotIds.includes('openroad-tr-line-17')));}
  if(line===6059)assert.equal(fixture.investigate(line).result.preview!.state,'BLOCKED_EVIDENCE');
});
test('master evidence is unavailable until loaded, and a stale physical/capture binding is refused',()=>{
  const path=view.paths.find(p=>p.id===a.selection.timingPathId)!,c=deriveEcoCandidates(fixture.reports,view,graph,path,null);assert.equal(c.state,'PARTIAL');assert.ok(c.variants.every(v=>v.defMaster===null&&v.state==='MASTER_UNAVAILABLE'));assert.equal(c.longHops.length,3);
  const bad=structuredClone(physical);bad.binding.captureId='other';assert.throws(()=>deriveEcoCandidates(fixture.reports,view,graph,path,bad));assert.throws(()=>deriveEcoCandidates(fixture.reports,view,graph,structuredClone(path),physical),/refused/);
});
function synthetic(pins:string[],types?:string[]){const reports=structuredClone(fixture.reports),timing=reports.find(r=>r.metrics.timing_paths?.length)!,path=timing.metrics.timing_paths![0];path.pathElements=pins.map((pin,i)=>({pin,type:types?.[i]||'',incr:0,path:0}));path.provenance!.excerpt='';timing.metrics.timing_paths=[path];const v=importedSpatialEvidence(reports)!,g=buildCaptureGraph(reports,v);return {reports,path,v,g};}
const u=view.resolutions.find(r=>r.physicalName)!,v=view.resolutions.find(r=>r.physicalName!==u.physicalName&&r.physicalName)!;
test('repeated visits retain separate ordered occurrences; fewer than three hops stay bounded',()=>{
  const f=synthetic([u.staName+'/A',u.staName+'/Y',v.staName+'/A',u.staName+'/A']);const c=deriveEcoCandidates(f.reports,f.v,f.g,f.path,null);assert.equal(c.longHops.length,2);assert.equal(c.variants.find(i=>i.instanceName===u.physicalName)!.occurrenceIds.length,2);assert.notEqual(c.longHops[0].fromOccurrenceId,c.longHops[1].toOccurrenceId);
});
test('ports, missing coordinates and unresolved identities create explicit gaps and never buffering sites',()=>{
  const f=synthetic([u.staName+'/A','port_i',v.staName+'/A',u.staName+'/A']),c=deriveEcoCandidates(f.reports,f.v,f.g,f.path,null);assert.equal(c.longHops.length,1);assert.equal(c.span.unavailableHops,2);assert.equal(c.longHops[0].adjacentUnresolvedGap,true);
  const missing=synthetic([u.staName+'/A','unknown_instance/A',v.staName+'/A']);assert.equal(deriveEcoCandidates(missing.reports,missing.v,missing.g,missing.path,null).longHops.length,0);
  const coords=synthetic([u.staName+'/A',v.staName+'/A']);coords.v.coordinates.find(c=>c.id===u.physicalName)!.point=undefined;assert.equal(deriveEcoCandidates(coords.reports,coords.v,coords.g,coords.path,null).longHops.length,0);
});
test('mismatched timing/DEF master names withhold the family investigation rather than proposing a replacement',()=>{
  const f=synthetic([u.staName+'/A'],['not_the_def_master']),c=deriveEcoCandidates(f.reports,f.v,f.g,f.path,physical);assert.equal(c.variants[0].state,'MASTER_IDENTITY_CONFLICT');assert.equal(c.variants[0].familyInvestigationOnly,false);assert.deepEqual(c.replacementCandidates,[]);
});
test('unknown/malformed master naming remains observed without electrical interpretation',()=>{
  const f=synthetic([u.staName+'/A'],['unrecognized_1']),p=structuredClone(physical),m=p.cellMasters!.instances.find(m=>m.instanceName===u.physicalName)!;m.masterName='unrecognized_1';m.naming={state:'UNSUPPORTED',family:null,variant:null};p.cellMasters!.distinctMasters=[...new Set(p.cellMasters!.instances.map(m=>m.masterName))].sort();const c=deriveEcoCandidates(f.reports,f.v,f.g,f.path,p);assert.equal(c.variants[0].state,'UNSUPPORTED_NAMING');assert.equal(c.variants[0].naming.variant,null);assert.equal(c.variants[0].familyInvestigationOnly,false);
});
test('duplicate hotspot graph edges do not inflate candidate association lists',()=>{
  const g=structuredClone(graph);g.edges.push(...g.edges.filter(e=>e.relation==='INSTANCE_ORIGIN_OVERLAPS_HOTSPOT'));const path=view.paths.find(p=>p.id===a.selection.timingPathId)!;assert.deepEqual(deriveEcoCandidates(fixture.reports,view,g,path,physical),deriveEcoCandidates(fixture.reports,view,graph,path,physical));
});
for(const line of [27957,6059])test(`Markdown exports path-bound candidates and separate captured groups for source line ${line}`,()=>{
  const x=fixture.investigate(line),text=evidenceMarkdown({...x,enrichment:{view,reports:fixture.reports,graph,physical}});
  for(const value of ['ECO Investigation Candidates','READ_ONLY_ECO_INVESTIGATION_V1','Captured-Subset Negative-Slack Sum','Library-verified replacement candidates: UNAVAILABLE','individual timing source lines UNAVAILABLE','No proven timing fix'])assert.ok(text.includes(markdownText(value))||text.includes(value),value);
  assert.ok(text.includes(markdownText(x.selection.timingPathId)));assert.ok(!text.includes('set_driving_cell'));if(line===6059)assert.ok(text.includes('BLOCKED\\_EVIDENCE'));
});
