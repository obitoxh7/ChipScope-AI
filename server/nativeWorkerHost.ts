import { execFile, spawn } from 'node:child_process';
import { chmodSync, lstatSync } from 'node:fs';
import { platform } from 'node:os';
import type { NativeHost, NativeChild } from './nativeManagedTransport';
import { assertNoSymlinkPath } from './nativeWorkerStaging';

// No environment variable, JSON flag or public grant can enable real launch.
// Changing this guard requires a separately reviewed/approved future run.
const assertLaunchApproved=():void=>{throw new Error('Real native execution is disabled; launch approval is absent.');};
function boundedLocalExec(file:string,argv:readonly string[],timeout=10000,maxBuffer=4096):Promise<Buffer> {
  assertLaunchApproved();
  return new Promise((resolve,reject)=>execFile(file,[...argv],{shell:false,windowsHide:true,encoding:'buffer',timeout,maxBuffer},
    (error,stdout)=>{if(error)reject(error);else resolve(stdout);}));
}
/** Actual argv-based OS handoff, guarded off in this entire software phase.
 * Neither helper nor this dependency is exposed by the HTTP server. */
export const disabledNativeHost:NativeHost=Object.freeze({
  spawn(file,argv,options):NativeChild {
    assertLaunchApproved();
    return spawn(file,[...argv],{shell:false,windowsHide:true,stdio:[...options.stdio]}) as unknown as NativeChild;
  },
  execFile(file,argv,options){return boundedLocalExec(file,argv,options.timeout,options.maxBuffer);},
  async attestPrivateDirectory(root):Promise<void> {
    assertLaunchApproved();assertNoSymlinkPath(root);
    if(platform()==='win32') {
      const owner=await boundedLocalExec('whoami.exe',['/user','/fo','csv','/nh']);
      const match=owner.toString('utf8').match(/^"[^"\r\n]+","(S-1-[0-9-]+)"\r?\n?$/);
      if(!match)throw new Error('Cannot establish staging owner SID.');
      // Directory is fresh and empty. Remove inherited ACEs and grant solely
      // the actual OS owner, before inputs/bootstrap or CID are written.
      await boundedLocalExec('icacls.exe',[root,'/inheritance:r','/grant:r','*'+match[1]+':(OI)(CI)F']);
    } else {
      chmodSync(root,0o700);if((lstatSync(root).mode&0o777)!==0o700)throw new Error('Private staging permissions unavailable.');
    }
    assertNoSymlinkPath(root);
  }
});
