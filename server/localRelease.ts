import {basename,dirname,join,resolve} from 'node:path';
import {lstatSync} from 'node:fs';
import type {SecurityConfig} from './security';

/** Trusted startup profile only; never request data or an execution enable flag. */
export function localReleaseEnabled(env:NodeJS.ProcessEnv=process.env):boolean {
  const value=env.CHIPSCOPE_LOCAL_RELEASE;
  if(value===undefined)return false;
  if(value!=='true')throw Error('Invalid local release profile');
  return true;
}
export function localReleaseWebRoot(config:SecurityConfig,entryFile:string|undefined):string {
  if(config.mode!=='local'||config.production||config.externalAI||config.host!=='127.0.0.1')throw Error('Local release requires non-production local authentication, IPv4 loopback and disabled external AI');
  if(!entryFile||basename(entryFile)!=='server.cjs')throw Error('Local release requires its compiled server entrypoint');
  const root=join(dirname(resolve(entryFile)),'web');
  for(const p of [root,join(root,'index.html')]){const s=lstatSync(p);if(s.isSymbolicLink()||!(p===root?s.isDirectory():s.isFile()))throw Error('Invalid local release assets');}
  return root;
}
export const LOCAL_RELEASE_CSP="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
