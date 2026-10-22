export const LEF_GEOMETRY_POLICY='SKY130HD_LEF_GEOMETRY_V1' as const;
export const SKY130HD_LEF_SHA256='1846913989364748783c84c828d5dbc2168d7b2e0f29debcc58c29711c716a1e';
export interface LefMasterGeometry {name:string;width:number;height:number;origin:[number,number]|null;symmetry:string[];sourceLine:number;sizeLine:number}
export interface LefGeometry {policy:typeof LEF_GEOMETRY_POLICY;technology:'sky130hd';source:{fileName:string;sha256:string};masters:LefMasterGeometry[]}
const number='[-+]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][-+]?[0-9]+)?';
const sizePattern=new RegExp(`^SIZE\\s+(${number})\\s+BY\\s+(${number})\\s*;$`),originPattern=new RegExp(`^ORIGIN\\s+(${number})\\s+(${number})\\s*;$`);
/**
 * Extracts SKY130HD macro placement dimensions from a bounded LEF text subset.
 *
 * MACRO SIZE is positive finite width/height in micrometers, not DEF DBU.
 * Optional ORIGIN and SYMMETRY plus one-based macro/SIZE lines are retained.
 * Supported PIN/PORT/OBS nesting is skipped structurally so nested geometry
 * cannot supply a macro SIZE. Missing sizes, malformed supported blocks and
 * conflicting extracted duplicate definitions throw; identical definitions
 * retain the first source location. Input/line/master limits bound this reader.
 *
 * Source metadata identifies the supplied text but this function does not hash
 * its bytes. The server must verify the pinned local asset before calling it.
 * This is not a complete LEF validator or a pin/obstruction/electrical parser.
 *
 * @param text - Decoded LEF containing the supported high-density macro names.
 * @param source - Logical LEF filename and asserted SHA-256 provenance.
 * @returns Macro geometry with source metadata; absent ORIGIN remains null.
 */
export function parseLefGeometry(text:string,source:LefGeometry['source']):LefGeometry {
  if(text.length>8*1024*1024||!source.fileName||!/^[-\w.]+\.lef$/.test(source.fileName)||!/^[a-f0-9]{64}$/.test(source.sha256))throw Error('LEF bounds/source refused.');
  const lines=text.split(/\r?\n/);if(lines.length>200000)throw Error('LEF line bound exceeded.');
  const masters=new Map<string,LefMasterGeometry>();let macro:LefMasterGeometry|null=null,sizeSeen=false,originSeen=false,symmetrySeen=false;const stack:string[]=[];
  for(let i=0;i<lines.length;i++){
    const line=lines[i].replace(/#.*$/,'').trim();if(!line)continue;if(line.length>16384)throw Error('LEF line bound exceeded.');
    const begin=line.match(/^MACRO\s+(\S+)$/);
    if(begin){if(macro||stack.length||!/^sky130_(?:fd|ef)_sc_hd__[A-Za-z0-9_]+$/.test(begin[1]))throw Error('LEF technology/block mismatch.');macro={name:begin[1],width:NaN,height:NaN,origin:null,symmetry:[],sourceLine:i+1,sizeLine:0};sizeSeen=false;originSeen=false;symmetrySeen=false;continue;}
    if(!macro)continue;
    const pin=line.match(/^PIN\s+(\S+)$/);
    if(pin){if(stack.length)throw Error('Nested LEF PIN refused.');stack.push(pin[1]);continue;}
    if(line==='PORT'||line==='OBS'){if(line==='PORT'&&stack.length!==1||line==='OBS'&&stack.length!==0)throw Error('LEF geometry block mismatch.');stack.push('');continue;}
    const end=line.match(/^END(?:\s+(\S+))?$/);
    if(end){if(stack.length){if((end[1]||'')!==stack.pop())throw Error('LEF nested END mismatch.');continue;}
      if(end[1]!==macro.name||!sizeSeen)throw Error('Incomplete LEF macro.');
      const previous=masters.get(macro.name);if(previous&&JSON.stringify({...previous,sourceLine:0,sizeLine:0})!==JSON.stringify({...macro,sourceLine:0,sizeLine:0}))throw Error('Conflicting duplicate LEF master.');
      if(!previous)masters.set(macro.name,macro);if(masters.size>4096)throw Error('LEF master bound exceeded.');macro=null;continue;}
    if(stack.length)continue;
    if(/^SIZE\b/.test(line)){const m=line.match(sizePattern);if(sizeSeen||!m)throw Error('Invalid/duplicate LEF SIZE.');macro.width=Number(m[1]);macro.height=Number(m[2]);macro.sizeLine=i+1;sizeSeen=true;if(![macro.width,macro.height].every(v=>Number.isFinite(v)&&v>0&&v<1e6))throw Error('Invalid LEF dimensions.');}
    else if(/^ORIGIN\b/.test(line)){const m=line.match(originPattern);if(originSeen||!m)throw Error('Invalid/duplicate LEF ORIGIN.');macro.origin=[Number(m[1]),Number(m[2])];originSeen=true;if(!macro.origin.every(v=>Number.isFinite(v)&&Math.abs(v)<1e6))throw Error('Invalid LEF origin.');}
    else if(/^SYMMETRY\b/.test(line)){const m=line.match(/^SYMMETRY\s+((?:(?:X|Y|R90)\s*)+);$/);if(symmetrySeen||!m)throw Error('Unsupported LEF symmetry.');macro.symmetry=m[1].trim().split(/\s+/);symmetrySeen=true;}
    else if(/^(?:MACRO|PIN|PORT|OBS|TIMING|DENSITY|PROPERTYDEFINITIONS)\b/.test(line))throw Error('Unsupported LEF block.');
  }
  if(macro||stack.length||!masters.size)throw Error('Incomplete/empty LEF library.');
  return {policy:LEF_GEOMETRY_POLICY,technology:'sky130hd',source:{...source},masters:[...masters.values()]};
}
/**
 * Checks the optional geometry payload against the pinned SKY130HD identity and
 * supported finite-dimension/source-line schema. Duplicate masters are refused.
 *
 * This validates metadata and values, not the original LEF bytes or full DEF
 * coverage. Missing individual DEF masters are handled by footprint derivation;
 * callers must not turn this check into electrical or placement-legality proof.
 *
 * @throws If the library identity or a supported geometry invariant mismatches.
 */
export function validateLefGeometry(value:LefGeometry):void {
  if(value.policy!==LEF_GEOMETRY_POLICY||value.technology!=='sky130hd'||value.source.sha256!==SKY130HD_LEF_SHA256||value.source.fileName!=='sky130_fd_sc_hd_merged.lef'||!Array.isArray(value.masters)||value.masters.length>4096||!value.masters.length)throw Error('LEF source identity refused.');
  const names=new Set<string>();for(const m of value.masters){if(!/^sky130_(?:fd|ef)_sc_hd__[A-Za-z0-9_]+$/.test(m.name)||names.has(m.name)||![m.width,m.height].every(v=>Number.isFinite(v)&&v>0&&v<1e6)||!Number.isSafeInteger(m.sourceLine)||m.sourceLine<1||!Number.isSafeInteger(m.sizeLine)||m.sizeLine<=m.sourceLine||(m.origin!==null&&(!Array.isArray(m.origin)||m.origin.length!==2||!m.origin.every(v=>Number.isFinite(v)&&Math.abs(v)<1e6)))||!Array.isArray(m.symmetry)||m.symmetry.some(s=>!['X','Y','R90'].includes(s)))throw Error('LEF master geometry refused.');names.add(m.name);}
}
