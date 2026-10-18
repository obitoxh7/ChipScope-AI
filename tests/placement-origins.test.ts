import assert from 'node:assert/strict';
import test from 'node:test';
import { build6Capture } from './support/build6Capture';
import { placementOriginCoordinates } from '../src/lib/placementOrigins';
const f=await build6Capture(),e=f.reports.find(r=>r.spatialEvidence?.kind==='placement')!.spatialEvidence!;
if(e.kind!=='placement')throw Error('Genuine DEF placement required.');const evidence=e.evidence;
test('all genuine origin markers retain complete unique source identities and exact micron coordinates',()=>{
  const before=structuredClone(evidence),points=placementOriginCoordinates(evidence);assert.equal(points.length,21297);assert.equal(new Set(points.map(p=>p.id)).size,21297);
  points.forEach((p,i)=>{assert.deepEqual(p.point,evidence.placements[i].locationMicrons);assert.equal(p.bbox,undefined);assert.equal(p.source,'REAL_COORDINATE');assert.ok(p.description!.includes(`line ${evidence.placements[i].provenance.line}`));assert.ok(p.description!.includes('footprint unavailable'));});assert.deepEqual(evidence,before);
});
test('partial evidence, duplicate identity and contradictory units are refused instead of drawn',()=>{
  for(const change of ['partial','duplicate','units','coordinates'] as const){const x=structuredClone(evidence);if(change==='partial')x.state='partial';if(change==='duplicate')x.placements.push(x.placements[0]);if(change==='units')x.unitsPerMicron=2000;if(change==='coordinates')x.placements[0].locationMicrons=[Infinity,0];assert.throws(()=>placementOriginCoordinates(x));}
});
