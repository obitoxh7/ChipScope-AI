import type { DefPhysicalSnapshot } from './defPhysicalSnapshot';
import type { ParsedReport } from '../types';
import { validatePhysicalSnapshot } from './defPhysicalSnapshot';
import type { DefCellMaster } from './defCellMasters';
import type { LefMasterGeometry } from './lefGeometry';
import { importedSpatialEvidence } from './importedSpatialEvidence';
export type Rectangle=[number,number,number,number];
export const ORIGIN_RELATION='INSTANCE_ORIGIN_IN_HOTSPOT' as const;
export const FOOTPRINT_RELATION='INSTANCE_FOOTPRINT_OVERLAPS_HOTSPOT' as const;
/** Positive-area intersection; touching edges/corners are not overlaps. */
export function rectanglesOverlap(a:readonly number[],b:readonly number[]):boolean {
  const valid=(r:readonly number[])=>r.length===4&&r.every(Number.isFinite)&&r[2]>r[0]&&r[3]>r[1];
  return valid(a)&&valid(b)&&Math.max(a[0],b[0])<Math.min(a[2],b[2])&&Math.max(a[1],b[1])<Math.min(a[3],b[3]);
}
/** LEF SIZE defines the placement box. DEF places its oriented lower-left,
 * not the transformed cell-local (0,0). ORIGIN affects local shapes, not the
 * SIZE placement extent. See LEF/DEF 5.8 MACRO SIZE/ORIGIN specification. */
export function placedFootprint(cell:DefCellMaster,master:LefMasterGeometry|undefined,dbu:number):Rectangle|null {
  if(!master||cell.masterName!==master.name||cell.orientationState!=='REPORTED_SUPPORTED'||!Number.isSafeInteger(dbu)||dbu<=0||!cell.locationDbu.every(Number.isSafeInteger)||![master.width,master.height].every(v=>Number.isFinite(v)&&v>0))return null;
  const rotated=['E','W','FE','FW'].includes(cell.orientationToken);if(!['N','S','FN','FS','E','W','FE','FW'].includes(cell.orientationToken))return null;
  const [x,y]=cell.locationDbu.map(v=>v/dbu),w=rotated?master.height:master.width,h=rotated?master.width:master.height;return [x,y,x+w,y+h];
}
export interface PhysicalFootprint {instanceId:string;masterName:string;orientation:string;locationDbu:[number,number];bboxMicrons:Rectangle;defLine:number;lefLine:number;lefSizeLine:number}
export interface FootprintProjection {policy:'LEF_DEF_PLACEMENT_BOX_V1';binding:DefPhysicalSnapshot['binding'];footprints:PhysicalFootprint[];unsupported:{instanceId:string;reason:string}[];associations:{instanceId:string;hotspotId:string;relationship:typeof ORIGIN_RELATION|typeof FOOTPRINT_RELATION;causation:'UNVERIFIED'}[]}
/**
 * Derives optional LEF placement boxes and two separate noncausal associations
 * for a source-bound physical snapshot and its matching saved report set.
 *
 * Exact DEF master names select LEF SIZE dimensions in micrometers. Placement
 * DBU, orientation and DEF/LEF lines are retained; DBU converts using the
 * snapshot's units. N/S/FN/FS preserve width/height; E/W/FE/FW swap them around
 * the DEF lower-left placement location. No pin or routed-wire shape is derived.
 *
 * Missing masters/library or unsupported geometry produce explicit unsupported
 * instance entries. With known units, origin associations remain independent:
 * INSTANCE_ORIGIN_IN_HOTSPOT includes boundary points, whereas footprint overlap
 * requires positive area. One instance can associate with several markers.
 * These records do not replace graph/QoR relationships or investigation verdicts.
 *
 * @param snapshot - Validated-capture selection, DEF metadata and optional LEF.
 * @param reports - Matching reports used to validate binding and marker context.
 * @returns Micron boxes, unsupported instances and provenance-bound associations.
 * @throws If source/context/snapshot invariants do not match the saved reports.
 */
export function derivePhysicalFootprints(snapshot:DefPhysicalSnapshot,reports:readonly ParsedReport[]):FootprintProjection {
  validatePhysicalSnapshot(snapshot,reports);const result:FootprintProjection={policy:'LEF_DEF_PLACEMENT_BOX_V1',binding:{...snapshot.binding},footprints:[],unsupported:[],associations:[]};
  const masters=new Map(snapshot.lefGeometry?.masters.map(m=>[m.name,m])||[]),dbu=snapshot.geometry.dbuPerMicron;
  const hotspots=importedSpatialEvidence([...reports])?.hotspots||[];
  for(const cell of snapshot.cellMasters?.instances||[]){const master=masters.get(cell.masterName),box=dbu?placedFootprint(cell,master,dbu):null;
    if(box&&master)result.footprints.push({instanceId:cell.instanceName,masterName:cell.masterName,orientation:cell.orientationToken,locationDbu:[...cell.locationDbu],bboxMicrons:box,defLine:cell.sourceLine,lefLine:master.sourceLine,lefSizeLine:master.sizeLine});
    else result.unsupported.push({instanceId:cell.instanceName,reason:!master?'Authoritative LEF master unavailable.':'Unsupported placement geometry.'});
    if(!dbu)continue;const [x,y]=cell.locationDbu.map(v=>v/dbu);
    for(const h of hotspots){const b=h.bboxMicrons;if(x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3])result.associations.push({instanceId:cell.instanceName,hotspotId:h.id,relationship:ORIGIN_RELATION,causation:'UNVERIFIED'});if(box&&rectanglesOverlap(box,b))result.associations.push({instanceId:cell.instanceName,hotspotId:h.id,relationship:FOOTPRINT_RELATION,causation:'UNVERIFIED'});}
  }
  return result;
}
