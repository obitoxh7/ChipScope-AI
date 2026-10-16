import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sha256 } from './phase4Target';
import type { WorkerLaunch } from './managedWorker';
import { nativeWorkerBootstrap } from './nativeWorkerBootstrap';

export interface NativeStaging {
  root:string;directory:string;cidFile:string;stagingId:string;container:string;bootstrapSha256:string;
  hashes:Readonly<Record<string,string>>;bootstrap:string;
}
export function assertNoSymlinkPath(file:string):void {
  let cursor=resolve(file);const top=parse(cursor).root;
  while(cursor!==top){if(lstatSync(cursor).isSymbolicLink())throw new Error('Symlink/reparse staging path refused.');cursor=dirname(cursor);}
  if(resolve(realpathSync(file))!==resolve(file))throw new Error('Staging real path differs.');
}
function readRegular(file:string):Buffer {
  assertNoSymlinkPath(file);
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try {const stat=fstatSync(fd);if(!stat.isFile()||stat.nlink!==1||stat.size>512*1024*1024)throw new Error('Non-private or unbounded staged file.');return readFileSync(fd);}
  finally {closeSync(fd);}
}
/** Only copied buffers are accepted; there is no caller-selected path/root.
 * A fresh private directory under the OS user temp root is retained for audit.
 * Windows ACL isolation must also be attested by the trusted launch executor
 * before any future real spawn; mode bits alone are not an ACL attestation. */
export async function stageNativeWorker(launch:WorkerLaunch,program:{preparation:string;observationTemplate:string},
  attestPrivateDirectory:(root:string)=>Promise<void>):Promise<NativeStaging> {
  if(Object.keys(launch.inputs).sort().join(',')!=='capture.lib,state.odb,state.sdc')throw new Error('Unexpected staged input name.');
  const parent=resolve(tmpdir());assertNoSymlinkPath(parent);
  const root=mkdtempSync(join(parent,'chipscope-native-'));chmodSync(root,0o700);
  // Tighten/attest platform ACLs before copying any evidence bytes.
  await attestPrivateDirectory(root);assertNoSymlinkPath(root);
  const directory=join(root,'inputs');mkdirSync(directory,{mode:0o700});
  const stagingId=randomUUID(),container='chipscope-managed-'+launch.identity.workerId;
  const bootstrap=nativeWorkerBootstrap(launch,container,stagingId,program),hashes:Record<string,string>={};
  for(const [name,data] of [...Object.entries(launch.inputs),['worker-bootstrap.tcl',Buffer.from(bootstrap,'utf8')] as const]) {
    const bytes=Buffer.from(data);if(!bytes.length||bytes.length>512*1024*1024)throw new Error('Invalid staged buffer.');
    const file=join(directory,name);writeFileSync(file,bytes,{flag:'wx',mode:0o400});chmodSync(file,0o400);hashes[name]=sha256(bytes);
    if(sha256(readRegular(file))!==hashes[name])throw new Error('Post-copy staged hash mismatch.');
  }
  chmodSync(directory,0o500);
  const stage={root,directory,cidFile:join(root,'owned-container.cid'),stagingId,container,bootstrapSha256:hashes['worker-bootstrap.tcl'],hashes:Object.freeze(hashes),bootstrap};
  verifyNativeStaging(stage);return Object.freeze(stage);
}
export function verifyNativeStaging(stage:NativeStaging):void {
  assertNoSymlinkPath(stage.root);assertNoSymlinkPath(stage.directory);
  const rel=relative(stage.root,stage.directory);
  if(rel!=='inputs'||isAbsolute(rel)||!/^[a-f0-9]{64}$/.test(stage.bootstrapSha256)||stage.hashes['worker-bootstrap.tcl']!==stage.bootstrapSha256)throw new Error('Invalid private staging identity.');
  if(readdirSync(stage.directory).sort().join(',')!==Object.keys(stage.hashes).sort().join(','))throw new Error('Unexpected staged file set.');
  for(const [name,hash] of Object.entries(stage.hashes))if(sha256(readRegular(join(stage.directory,name)))!==hash)throw new Error('Staged input/bootstrap changed.');
}
export function readContainerId(stage:NativeStaging):string {
  const bytes=readRegular(stage.cidFile),id=bytes.toString('ascii');
  if(!/^[a-f0-9]{64}\n?$/.test(id))throw new Error('Invalid owned container ID.');
  return id.replace(/\n$/,'');
}
