import type { ParsedReport } from '../types';
import { cellNameTokens, DEF_CELL_MASTER_POLICY, type DefCellMasterEvidence } from './defCellMasters';
import { validateLefGeometry, type LefGeometry } from './lefGeometry';

export const DEF_PHYSICAL_POLICY='DEF_PHYSICAL_SNAPSHOT_V1' as const;
export interface DefDieGeometry {
  state:'AVAILABLE'|'UNAVAILABLE'|'UNSUPPORTED'|'REJECTED';
  dbuPerMicron:number|null;
  unitsLine:number|null;
  die:{bboxDbu:[number,number,number,number];bboxMicrons:[number,number,number,number];sourceLine:number}|null;
  reasons:string[];
}
export interface DefPhysicalSnapshot {
  schemaVersion:1;
  policy:typeof DEF_PHYSICAL_POLICY;
  binding:{captureId:string;manifestSha256:string;placementReportId:string;placementArtifactSha256:string;contextIdentity:string};
  fileName:string;
  geometry:DefDieGeometry;
  cellMasters?:DefCellMasterEvidence;
  lefGeometry?:LefGeometry;
}

/** Separate additive parser. Does not change existing saved report evidence.
 * This version supports rectangular, single-line DIEAREA declarations only. */
export function parseDefDieGeometry(text:string):DefDieGeometry {
  const lines=text.split(/\r?\n/),units=lines.flatMap((s,i)=>/^\s*UNITS\s+DISTANCE\s+MICRONS\b/.test(s)?[{text:s,line:i+1}]:[]);
  const result:DefDieGeometry={state:'UNAVAILABLE',dbuPerMicron:null,unitsLine:null,die:null,reasons:[]};
  if(units.length!==1)return {...result,state:units.length?'REJECTED':'UNAVAILABLE',reasons:['Single DEF units declaration required.']};
  const unit=units[0].text.match(/^\s*UNITS\s+DISTANCE\s+MICRONS\s+(\d+)\s*;\s*$/),dbu=unit?Number(unit[1]):NaN;
  if(!Number.isSafeInteger(dbu)||dbu<=0||dbu>1e9)return {...result,state:'REJECTED',reasons:['Invalid DEF database units.']};
  result.dbuPerMicron=dbu;result.unitsLine=units[0].line;
  const declarations=lines.flatMap((s,i)=>/^\s*DIEAREA\b/.test(s)?[{text:s,line:i+1}]:[]);
  if(!declarations.length)return {...result,reasons:['DIEAREA not reported.']};
  if(declarations.length!==1)return {...result,state:'REJECTED',reasons:['Multiple DIEAREA declarations.']};
  const match=declarations[0].text.match(/^\s*DIEAREA\s+\(\s*([-+]?\d+)\s+([-+]?\d+)\s*\)\s+\(\s*([-+]?\d+)\s+([-+]?\d+)\s*\)\s*;\s*$/);
  if(!match)return {...result,state:'UNSUPPORTED',reasons:['DIEAREA is malformed or outside the supported single-line rectangular grammar.']};
  const bbox=match.slice(1).map(Number) as [number,number,number,number];
  if(!bbox.every(Number.isSafeInteger)||bbox[2]<=bbox[0]||bbox[3]<=bbox[1])return {...result,state:'REJECTED',reasons:['Invalid rectangular DIEAREA coordinates.']};
  return {...result,state:'AVAILABLE',die:{bboxDbu:bbox,bboxMicrons:bbox.map(v=>v/dbu) as typeof bbox,sourceLine:declarations[0].line},reasons:[]};
}

/**
 * Binds additive DEF/optional LEF metadata to the currently loaded placement
 * report, capture manifest, artifact checksum and ingestion context identity.
 *
 * Available die coordinates must be safe-integer DBU with exact micron values
 * obtained by dividing by the declared units. Master entries must match saved
 * instance coordinates/source lines and supported metadata invariants. Optional
 * LEF is schema/identity checked; a missing individual master does not invalidate
 * accepted origin evidence and instead withholds that later footprint.
 *
 * This compares supplied metadata with saved evidence, not raw artifact bytes;
 * server capture verification supplies that trust boundary. It never migrates
 * saved reports or supplies missing core, pin, wire or electrical geometry.
 *
 * @returns The same snapshot object after validation; no enrichment is invented.
 * @throws If a source binding, coordinate conversion or supported schema fails.
 */
export function validatePhysicalSnapshot(snapshot:DefPhysicalSnapshot,reports:readonly ParsedReport[]):DefPhysicalSnapshot {
  const placement=reports.find(r=>r.spatialEvidence?.kind==='placement'),capture=placement?.captureProvenance,b=snapshot?.binding,g=snapshot?.geometry;
  if(!placement||!capture||snapshot.schemaVersion!==1||snapshot.policy!==DEF_PHYSICAL_POLICY||!b||!g
    || b.captureId!==capture.captureId||b.manifestSha256!==capture.manifestSha256||b.placementReportId!==placement.id
    || b.placementArtifactSha256!==placement.ingestionIdentity?.artifactChecksum||b.contextIdentity!==placement.ingestionIdentity?.contextIdentity
    || snapshot.fileName!==placement.fileName||g.dbuPerMicron!==capture.units.defDbuPerMicron
    || !['AVAILABLE','UNAVAILABLE','UNSUPPORTED','REJECTED'].includes(g.state)
    || (g.state==='AVAILABLE'&&(!g.die||g.die.bboxDbu.length!==4||g.die.bboxMicrons.length!==4||!g.die.bboxDbu.every(Number.isSafeInteger)||!Number.isSafeInteger(g.die.sourceLine)||g.die.sourceLine<1||!Number.isSafeInteger(g.unitsLine)||g.unitsLine===null||g.unitsLine<1||g.die.bboxDbu[2]<=g.die.bboxDbu[0]||g.die.bboxDbu[3]<=g.die.bboxDbu[1]||g.die.bboxMicrons.some((v,i)=>!Number.isFinite(v)||v!==g.die!.bboxDbu[i]/g.dbuPerMicron!))))throw Error('Physical snapshot refused: source/context/geometry binding mismatch.');
  if(snapshot.cellMasters){
    const m=snapshot.cellMasters,evidence=placement.spatialEvidence;
    if(m.policy!==DEF_CELL_MASTER_POLICY||!['AVAILABLE','PARTIAL','UNAVAILABLE','REJECTED'].includes(m.state)||evidence?.kind!=='placement')throw Error('Physical snapshot refused: master schema mismatch.');
    const placed=new Map(evidence.evidence.placements.map(p=>[p.instanceName,p])),seen=new Set<string>();
    for(const cell of m.instances){const p=placed.get(cell.instanceName);if(!p||seen.has(cell.instanceName)||!cell.masterName||/\s/.test(cell.masterName)||cell.sourceLine!==p.provenance.line||cell.locationDbu.length!==2||cell.locationDbu.some((v,i)=>v!==p.locationDbu[i])||!['PLACED','FIXED','COVER'].includes(cell.placementStatus)||JSON.stringify(cell.naming)!==JSON.stringify(cellNameTokens(cell.masterName))||cell.orientationState!==(['N','S','E','W','FN','FS','FE','FW'].includes(cell.orientationToken)?'REPORTED_SUPPORTED':'UNSUPPORTED'))throw Error('Physical snapshot refused: master identity/provenance mismatch.');seen.add(cell.instanceName);}
    if(JSON.stringify(m.distinctMasters)!==JSON.stringify([...new Set(m.instances.map(c=>c.masterName))].sort())||(m.state==='AVAILABLE'&&(m.instances.length!==placed.size||m.ambiguousInstances.length||m.reasons.length)))throw Error('Physical snapshot refused: master coverage mismatch.');
  }
  // A valid library may lack an individual master. Keep the accepted origin
  // evidence readable; the additive footprint projection withholds that box.
  if(snapshot.lefGeometry)validateLefGeometry(snapshot.lefGeometry);
  return snapshot;
}
