export const DEF_CELL_MASTER_POLICY='DEF_CELL_MASTERS_V1' as const;
export const DEF_SUPPORTED_ORIENTATIONS=['N','S','E','W','FN','FS','FE','FW'] as const;
export interface CellNameTokens {
  state:'NAME_PATTERN_ONLY'|'UNSUPPORTED';
  family:string|null;
  variant:string|null;
}
export interface DefCellMaster {
  instanceName:string;
  masterName:string;
  orientationToken:string;
  orientationState:'REPORTED_SUPPORTED'|'UNSUPPORTED';
  placementStatus:'PLACED'|'FIXED'|'COVER';
  locationDbu:[number,number];
  sourceLine:number;
  naming:CellNameTokens;
}
export interface DefCellMasterEvidence {
  policy:typeof DEF_CELL_MASTER_POLICY;
  state:'AVAILABLE'|'PARTIAL'|'UNAVAILABLE'|'REJECTED';
  instances:DefCellMaster[];
  distinctMasters:string[];
  ambiguousInstances:string[];
  reasons:string[];
}

/** Syntactic tokens only. No library membership, function, electrical drive,
 * dimensions or characterized behavior follows from matching this name. */
export function cellNameTokens(master:string):CellNameTokens {
  const match=master.match(/^sky130_fd_sc_hd__([a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)*)_(0|[1-9][0-9]*)$/);
  return match?{state:'NAME_PATTERN_ONLY',family:match[1],variant:match[2]}:{state:'UNSUPPORTED',family:null,variant:null};
}

/**
 * Extracts instance-to-master associations from supported single-line placed
 * DEF COMPONENTS records without changing the saved placement representation.
 *
 * Coordinates remain safe-integer DEF DBU; conversion and oriented box geometry
 * belong to later projections. Original orientation/status tokens and one-based
 * source lines are retained. Recognized orientations report parser support, not
 * row/site legality. No cell dimensions or characterized drive are inferred.
 *
 * Duplicate instance identities are removed from usable associations rather
 * than overwritten. UNPLACED records supply no placed master entry; malformed
 * records, unsupported orientations and section/count inconsistencies produce
 * explicit partial/rejected reasons while retaining supported observations.
 *
 * @returns Placed master entries, distinct master names and ambiguity coverage.
 */
export function parseDefCellMasters(text:string):DefCellMasterEvidence {
  const lines=text.split(/\r?\n/),instances=new Map<string,DefCellMaster>(),seen=new Set<string>(),ambiguous=new Set<string>(),reasons:string[]=[];
  let inside=false,sections=0,closed=0,declared:number|null=null,records=0;
  for(const [i,line]of lines.entries()){
    const begin=line.match(/^\s*COMPONENTS\s+(\d+)\s*;\s*$/);
    if(begin){inside=true;sections++;declared=Number(begin[1]);continue;}
    if(/^\s*END COMPONENTS\s*$/.test(line)){if(inside)closed++;inside=false;continue;}
    if(!inside||!/^\s*-\s+/.test(line))continue;
    records++;const name=line.match(/^\s*-\s+(\S+)/)?.[1];
    if(name&&seen.has(name)){instances.delete(name);ambiguous.add(name);reasons.push(`Duplicate instance association at line ${i+1}.`);continue;}
    if(name)seen.add(name);
    if(/\+\s+UNPLACED\b/.test(line))continue;
    const match=line.match(/^\s*-\s+(\S+)\s+(\S+)\s+.*?\+\s+(PLACED|FIXED|COVER)\s+\(\s*([-+]?\d+)\s+([-+]?\d+)\s*\)\s+(\S+)\s*;\s*$/);
    if(!match||match[2]==='+'||!Number.isSafeInteger(Number(match[4]))||!Number.isSafeInteger(Number(match[5]))){reasons.push(`Unsupported or malformed placed master record at line ${i+1}.`);continue;}
    const orientationState=(DEF_SUPPORTED_ORIENTATIONS as readonly string[]).includes(match[6])?'REPORTED_SUPPORTED':'UNSUPPORTED';
    if(orientationState==='UNSUPPORTED')reasons.push(`Unsupported reported orientation at line ${i+1}.`);
    instances.set(match[1],{instanceName:match[1],masterName:match[2],placementStatus:match[3] as DefCellMaster['placementStatus'],locationDbu:[Number(match[4]),Number(match[5])],orientationToken:match[6],orientationState,sourceLine:i+1,naming:cellNameTokens(match[2])});
  }
  if(sections!==1||closed!==1||inside||!Number.isSafeInteger(declared)||declared!==records)reasons.push('Missing, duplicate, incomplete or count-inconsistent COMPONENTS section.');
  const values=[...instances.values()];
  return {policy:DEF_CELL_MASTER_POLICY,state:reasons.length?(values.length?'PARTIAL':'REJECTED'):values.length?'AVAILABLE':'UNAVAILABLE',instances:values,distinctMasters:[...new Set(values.map(v=>v.masterName))].sort(),ambiguousInstances:[...ambiguous].sort(),reasons};
}
