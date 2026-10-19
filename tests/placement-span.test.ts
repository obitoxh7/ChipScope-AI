import assert from 'node:assert/strict';
import test from 'node:test';
import { build6Capture } from './support/build6Capture';
import { importedSpatialEvidence } from '../src/lib/importedSpatialEvidence';
import { derivePlacementSpan } from '../src/lib/placementSpan';
const fixture=await build6Capture(),view=importedSpatialEvidence(fixture.reports)!;
function synthetic(pins:string[],excerpt=''){
  const v=structuredClone(view),path={...v.paths[0],pathElements:pins.map(pin=>({pin,type:'',incr:0,path:0})),provenance:{...v.paths[0].provenance!,excerpt}};
  v.paths=[path];v.resolutions=[{staName:'u',physicalName:'u',state:'EXACT'},{staName:'v',physicalName:'v',state:'NORMALIZED'},{staName:'bad',physicalName:null,state:'AMBIGUOUS'}] as typeof v.resolutions;
  v.coordinates=[{id:'u',type:'PLACEMENT',point:[1,2]},{id:'v',type:'PLACEMENT',point:[4,6]}] as typeof v.coordinates;
  return {v,path};
}
test('origin span uses Manhattan units, collapses same-instance stages and preserves repeated visits',()=>{
  const {v,path}=synthetic(['u/A','u/Y','v/A','v/Y','u/A']),before=structuredClone({v,path}),s=derivePlacementSpan(v,path);
  assert.equal(s.state,'COMPLETE');assert.equal(s.supportedHops,2);assert.equal(s.totalSupportedMicrons,14);assert.equal(s.maxSupportedMicrons,7);assert.equal(s.sameInstanceStageTransitions,2);assert.deepEqual({v,path},before);
});
test('ports and unresolved instances create unavailable hops, never a bridge or an invented zero',()=>{
  for(const gap of ['port_i','bad/A','missing/A']){const {v,path}=synthetic(['u/A',gap,'v/A','u/Y']),s=derivePlacementSpan(v,path);assert.equal(s.state,'PARTIAL');assert.equal(s.supportedHops,1);assert.equal(s.unavailableHops,2);assert.equal(s.totalSupportedMicrons,7);}
  const {v,path}=synthetic(['port_i','bad/A']);assert.equal(derivePlacementSpan(v,path).totalSupportedMicrons,null);
  const empty=synthetic([]);assert.equal(derivePlacementSpan(empty.v,empty.path).state,'UNAVAILABLE');
});
test('explicitly reported endpoint ports add a gap, while bare register names are not classified as ports',()=>{
  const {v,path}=synthetic(['u/A','v/Y']);path.endpoint='out';path.provenance.excerpt='Endpoint: out (output port clocked by clk)';const s=derivePlacementSpan(v,path);assert.equal(s.state,'PARTIAL');assert.equal(s.unavailableHops,1);assert.equal(s.hops.at(-1)!.toStage,null);
  path.provenance.excerpt='Endpoint: out (rising edge-triggered flip-flop clocked by clk)';assert.equal(derivePlacementSpan(v,path).unavailableHops,0);
});
test('genuine witness spans agree with reported coordinate pairs and preserve investigation outcomes',()=>{
  // Independent accepted witness observations are test expectations only.
  for(const [line,hops,gaps,total,max]of [[27957,32,1,1404.140,369.16],[6059,50,0,1875.080,218]]){const path=view.paths.find(p=>p.provenance?.sourceLineStart===line)!,s=derivePlacementSpan(view,path),sum=s.hops.reduce((n,h)=>n+(h.distanceMicrons??0),0);assert.equal(s.supportedHops,hops);assert.equal(s.unavailableHops,gaps);assert.ok(Math.abs(s.totalSupportedMicrons!-total)<1e-9);assert.ok(Math.abs(s.maxSupportedMicrons!-max)<1e-9);assert.equal(s.state,gaps?'PARTIAL':'COMPLETE');assert.equal(s.totalSupportedMicrons,sum);assert.equal(s.source.timingLineStart,line);assert.equal(s.hops.length,s.supportedHops+s.unavailableHops);console.info(JSON.stringify({sourceLine:line,state:s.state,supportedHops:s.supportedHops,unavailableHops:s.unavailableHops,totalSupportedMicrons:s.totalSupportedMicrons,maxSupportedMicrons:s.maxSupportedMicrons}));}
  assert.equal(fixture.investigate(6059).result.preview!.state,'BLOCKED_EVIDENCE');
  const stale=structuredClone(view.paths[0]);assert.throws(()=>derivePlacementSpan(view,stale));
});
