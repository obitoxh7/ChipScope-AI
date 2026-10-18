import type { HotspotCoordinate } from '../types';
import type { DefPlacementEvidence } from './spatialEvidence';

/** Screen markers at reported origins; no cell dimensions or footprints. */
export function placementOriginCoordinates(evidence:DefPlacementEvidence):HotspotCoordinate[]{
  if(evidence.state!=='observed'||!evidence.unitsPerMicron)throw Error('Complete observed placement origins unavailable.');
  const names=new Set<string>();
  return evidence.placements.map(p=>{
    if(names.has(p.instanceName)||!p.locationDbu.every(Number.isSafeInteger)||p.unitsPerMicron!==evidence.unitsPerMicron
      || p.locationMicrons.some((v,i)=>!Number.isFinite(v)||v!==p.locationDbu[i]/p.unitsPerMicron))throw Error('Placement origin identity/units mismatch.');
    names.add(p.instanceName);
    return {id:p.instanceName,type:'PLACEMENT',point:[...p.locationMicrons],source:'REAL_COORDINATE',description:`${p.instanceName}: ${p.provenance.fileName} line ${p.provenance.line}; origin in microns (DEF DBU/${p.unitsPerMicron}); cell footprint unavailable`};
  });
}
