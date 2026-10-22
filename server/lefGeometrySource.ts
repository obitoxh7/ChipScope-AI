import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseLefGeometry, SKY130HD_LEF_SHA256, type LefGeometry } from '../src/lib/lefGeometry';
const fileName='sky130_fd_sc_hd_merged.lef';
/** Fixed local source only; no request paths, downloads or external tools. */
export function readLocalLefGeometry(file?:string):LefGeometry|undefined {
  const adjacent=path.dirname(path.resolve(process.argv[1]||'.'));
  const source=file||(fs.existsSync(path.join(adjacent,'release-manifest.json'))?path.join(adjacent,'technology/sky130hd',fileName):path.resolve('data/technology/sky130hd',fileName));
  try{const stat=fs.lstatSync(source);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>8*1024*1024)return undefined;const bytes=fs.readFileSync(source);if(createHash('sha256').update(bytes).digest('hex')!==SKY130HD_LEF_SHA256)return undefined;return parseLefGeometry(bytes.toString('utf8'),{fileName,sha256:SKY130HD_LEF_SHA256});}catch{return undefined;}
}
