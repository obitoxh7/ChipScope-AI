import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { cellNameTokens,parseDefCellMasters } from '../src/lib/defCellMasters';
import { validatePhysicalSnapshot } from '../src/lib/defPhysicalSnapshot';
import { physicalSnapshot } from '../server/physicalSnapshot';
import { physicalCoverage } from '../src/lib/physicalCoverage';
import { importedSpatialEvidence } from '../src/lib/importedSpatialEvidence';
import { derivePlacementSpan } from '../src/lib/placementSpan';
import { build6Capture } from './support/build6Capture';
const fixture=await build6Capture(),view=importedSpatialEvidence(fixture.reports)!,selection={captureId:view.capture.captureId,manifestSha256:view.capture.manifestSha256};
test('genuine DEF masters have exact instance, coordinate, orientation and source-line associations',()=>{
  const text=readFileSync('tests/fixtures/real-eda/openroad-phase2-placement.def','utf8'),lines=text.split(/\r?\n/),m=parseDefCellMasters(text);
  assert.equal(m.state,'AVAILABLE');assert.equal(m.instances.length,21297);assert.equal(m.distinctMasters.length,165);assert.deepEqual([...new Set(m.instances.map(c=>c.orientationToken))].sort(),['FS','N']);
  const placement=fixture.reports.find(r=>r.spatialEvidence?.kind==='placement')!.spatialEvidence!;if(placement.kind!=='placement')throw Error('Placement required');
  m.instances.forEach((c,i)=>{const p=placement.evidence.placements[i];assert.equal(c.instanceName,p.instanceName);assert.deepEqual(c.locationDbu,p.locationDbu);assert.equal(c.sourceLine,p.provenance.line);const tokens=lines[c.sourceLine-1].trim().split(/\s+/);assert.equal(c.instanceName,tokens[1]);assert.equal(c.masterName,tokens[2]);assert.equal(c.orientationToken,tokens.at(-2));});
  const before=structuredClone(fixture.records),snapshot=physicalSnapshot('local-developer',selection,fixture.records);assert.equal(snapshot.cellMasters!.distinctMasters.length,165);assert.deepEqual(validatePhysicalSnapshot(snapshot,fixture.reports),snapshot);assert.deepEqual(fixture.records,before);
});
test('name tokens are syntactic labels and unsupported variants never gain electrical meaning',()=>{
  assert.deepEqual(cellNameTokens('sky130_fd_sc_hd__buf_2'),{state:'NAME_PATTERN_ONLY',family:'buf',variant:'2'});
  for(const name of ['BUF_2','sky130_fd_sc_hs__buf_2','sky130_fd_sc_hd__buf_x','sky130_fd_sc_hd__buf_01','sky130_fd_sc_hd__buf_1_2','sky130_fd_sc_hd__buf',''])assert.deepEqual(cellNameTokens(name),{state:'UNSUPPORTED',family:null,variant:null});
  assert.equal((cellNameTokens('sky130_fd_sc_hd__buf_4') as any).driveStrength,undefined);
});
test('missing masters, duplicate identities, incomplete records and unknown orientations remain explicit',()=>{
  const wrap=(rows:string,count=1)=>`COMPONENTS ${count} ;\n${rows}\nEND COMPONENTS`;
  const row='- u sky130_fd_sc_hd__buf_2 + PLACED ( 10 20 ) N ;';
  const duplicate=parseDefCellMasters(wrap(row+'\n'+row,2));assert.equal(duplicate.state,'REJECTED');assert.deepEqual(duplicate.instances,[]);assert.deepEqual(duplicate.ambiguousInstances,['u']);
  assert.equal(parseDefCellMasters(wrap('- u + PLACED ( 10 20 ) N ;')).state,'REJECTED');
  assert.equal(parseDefCellMasters('COMPONENTS 1 ;\n'+row).state,'PARTIAL');
  const unknown=parseDefCellMasters(wrap(row.replace(' N ;',' XYZ ;')));assert.equal(unknown.state,'PARTIAL');assert.equal(unknown.instances[0].orientationToken,'XYZ');assert.equal(unknown.instances[0].orientationState,'UNSUPPORTED');
  const all=['N','S','E','W','FN','FS','FE','FW'].map((o,i)=>row.replace(' u ',' u'+i+' ').replace(' N ;',' '+o+' ;')).join('\n');assert.equal(parseDefCellMasters(wrap(all,8)).state,'AVAILABLE');
});
test('additive enrichment refuses inconsistent master provenance, geometry and source scope',()=>{
  const good=physicalSnapshot('local-developer',selection,fixture.records);
  for(const kind of ['line','coordinates','duplicate','count','naming','orientation'] as const){const bad=structuredClone(good),m=bad.cellMasters!;if(kind==='line')m.instances[0].sourceLine++;if(kind==='coordinates')m.instances[0].locationDbu[0]++;if(kind==='duplicate')m.instances.push(m.instances[0]);if(kind==='count')m.distinctMasters.pop();if(kind==='naming')m.instances[0].naming.variant='fake';if(kind==='orientation')m.instances[0].orientationState='UNSUPPORTED';assert.throws(()=>validatePhysicalSnapshot(bad,fixture.reports));}
  const altered=structuredClone(fixture.records),p=altered.find(r=>r.report.spatialEvidence?.kind==='placement')!.report.spatialEvidence!;if(p.kind==='placement')p.evidence.placements[0].locationDbu=[1,2];assert.throws(()=>physicalSnapshot('local-developer',selection,altered));
});
test('coverage matrix derives real counts and preserves unavailable physical domains',()=>{
  const snapshot=physicalSnapshot('local-developer',selection,fixture.records),path=view.paths.find(p=>p.provenance?.sourceLineStart===27957)!,span=derivePlacementSpan(view,path),rows=physicalCoverage(view,snapshot,span);
  assert.equal(rows.find(r=>r.domain==='Timing paths')!.count,301);assert.equal(rows.find(r=>r.domain==='Physical placement origins')!.count,21297);assert.equal(rows.find(r=>r.domain==='Congestion markers')!.count,11);assert.equal(rows.find(r=>r.domain==='Cell master identities')!.count,21297);
  for(const domain of ['Core boundary','Physical cell footprints','Routed-wire geometry','Extracted SPEF parasitics','Cell/net delay split','Validated ECO results']){const row=rows.find(r=>r.domain===domain)!;assert.equal(row.state,'UNAVAILABLE');assert.equal(row.count,null);}
  assert.equal(physicalCoverage(view,null,null).find(r=>r.domain==='Die boundary')!.state,'UNAVAILABLE');
  const other=structuredClone(snapshot);other.binding.captureId='other';assert.throws(()=>physicalCoverage(view,other,span));
});
