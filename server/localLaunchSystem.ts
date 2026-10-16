import { execFile, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platform } from 'node:os';
import type { LocalLaunchSystem } from './guardedNativeLaunch';
import type { NativeChild } from './nativeManagedTransport';
import { assertNoSymlinkPath } from './nativeWorkerStaging';
import { sha256 } from './phase4Target';

// Verified local Docker Inc installation; no request/env/PATH-selected binary.
export const WINDOWS_DOCKER_CLI='C:\\Users\\Sai Naveen\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin\\docker.exe';
export const WINDOWS_DOCKER_CLI_SHA256='575b19fdc3cc3054714e6cbe92bcf86b708cc5dc46ad5e75bfd7591220de86fe';
function assertWindowsDockerCli():void {
  assertNoSymlinkPath(WINDOWS_DOCKER_CLI);
  const fd=openSync(WINDOWS_DOCKER_CLI,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try {
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.nlink!==1||stat.size!==44785072||sha256(readFileSync(fd))!==WINDOWS_DOCKER_CLI_SHA256)throw new Error('Verified local Docker CLI bytes changed.');
  }finally{closeSync(fd);}
}

/** Pure environment construction: no remote context, proxy, TLS or SSH input
 * survives. This data helper carries no process or launch authorization. */
export function localDockerEnvironment(os:'win32'|'linux',root:string,input:NodeJS.ProcessEnv):NodeJS.ProcessEnv {
  const env:NodeJS.ProcessEnv={};
  for(const key of ['SystemRoot','WINDIR','TEMP','TMP','PATH','HOME','USERPROFILE','LOCALAPPDATA'])if(input[key])env[key]=input[key];
  return Object.freeze({...env,DOCKER_HOST:os==='win32'?'npipe:////./pipe/docker_engine':'unix:///var/run/docker.sock',DOCKER_CONFIG:join(root,'docker-config')});
}

/** Trusted local CLI dependency only. No commands run on import/construction.
 * The interactive entrypoint creates this after fresh human launch consent.
 * Never installed as the production default NativeHost. */
export function localLaunchSystem():LocalLaunchSystem {
  const os=platform();if(os!=='win32'&&os!=='linux')throw new Error('Unsupported local platform.');
  const endpoint=os==='win32'?'npipe:////./pipe/docker_engine':'unix:///var/run/docker.sock';
  const docker=os==='win32'?WINDOWS_DOCKER_CLI:'/usr/bin/docker';
  // Do not inherit Docker context, TLS, SSH, proxy, plugin or package settings.
  const base:NodeJS.ProcessEnv={};
  for(const key of ['SystemRoot','WINDIR','TEMP','TMP','PATH','HOME','USERPROFILE','LOCALAPPDATA'])if(process.env[key])base[key]=process.env[key];
  const system32='C:\\Windows\\System32';
  let environment:NodeJS.ProcessEnv|undefined;
  let privateRoot:string|undefined,helperSequence=0;
  function exec(file:string,argv:readonly string[],timeout:number,maxBuffer:number,env=base):Promise<Buffer> {
    if(os==='win32'&&file===docker)assertWindowsDockerCli();
    return new Promise((ok,no)=>execFile(file,[...argv],{shell:false,windowsHide:true,encoding:'buffer',timeout,maxBuffer,env},
      (error,stdout)=>error?no(error):ok(stdout)));
  }
  let sid:string|undefined;
  return Object.freeze({platform:os,endpoint,
    async privateDirectory(root:string,seal:boolean) {
      assertNoSymlinkPath(root);
      if(os==='win32') {
        if(!sid) {
          const bytes=await exec(join(system32,'whoami.exe'),['/user','/fo','csv','/nh'],10000,4096);
          const m=bytes.toString('utf8').match(/^"[^"\r\n]+","(S-1-[0-9-]+)"\r?\n?$/);
          if(!m)throw new Error('OS owner SID unavailable.');sid=m[1];
        }
        const bytes=await exec(join(system32,'WindowsPowerShell','v1.0','powershell.exe'),
          ['-NoLogo','-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('./localLaunchAcl.ps1',import.meta.url)),
            '-Root',root,'-ExpectedSid',sid,'-Mode',seal?'Seal':'Verify'],10000,4096);
        if(bytes.toString('utf8')!==JSON.stringify({Root:root,OwnerSid:sid,Private:true})+'\r\n'
          &&bytes.toString('utf8')!==JSON.stringify({Root:root,OwnerSid:sid,Private:true})+'\n')throw new Error('Private Windows ACL proof unavailable.');
      } else {
        if(seal)chmodSync(root,0o700);
        const stat=lstatSync(root);
        if(!stat.isDirectory()||stat.uid!==process.getuid?.()||(stat.mode&0o777)!==0o700)throw new Error('Private Unix owner/mode proof unavailable.');
      }
      assertNoSymlinkPath(root);
    },
    configure(root:string) {
      if(environment)throw new Error('Local endpoint composition is single-use.');
      const config=join(root,'docker-config');mkdirSync(config,{mode:0o700});
      // An empty private configuration plus an explicit local endpoint overrides
      // inherited remote contexts. No network daemon discovery is attempted.
      environment=localDockerEnvironment(os,root,base);
      privateRoot=root;
    },
    spawn(argv:readonly string[]):NativeChild {
      if(!environment)throw new Error('Local endpoint not configured.');
      if(os==='win32')assertWindowsDockerCli();
      const files=Object.fromEntries(['stdout','stderr'].map(channel=>{
        const file=join(privateRoot!,'native-'+channel+'.bin');writeFileSync(file,Buffer.alloc(0),{flag:'wx',mode:0o600});return [channel,file];
      }));
      const child=spawn(docker,[...argv],{shell:false,windowsHide:true,stdio:['pipe','pipe','pipe'],env:environment});
      for(const channel of ['stdout','stderr'] as const) {
        const file=files[channel];
        let total=0;
        child[channel].on('data',(chunk:Buffer)=>{
          try {
            const remaining=262144-total;total+=chunk.length;
            if(remaining>0)appendFileSync(file,chunk.subarray(0,remaining));
            if(total>262144)throw new Error('Native audit stream bound exceeded.');
          }catch(error){child.emit('error',error);}
        });
      }
      return child as unknown as NativeChild;
    },
    async docker(argv:readonly string[],timeout:number,maxBuffer:number) {
      if(!environment)throw new Error('Local endpoint not configured.');
      const file=join(privateRoot!,'docker-helper-'+(++helperSequence)+'.json');
      const audit:Record<string,unknown>={argv:[...argv],endpoint,timeout,maxBuffer,shell:false};
      try {const bytes=await exec(docker,argv,timeout,maxBuffer,environment);audit.stdoutBase64=bytes.toString('base64');return bytes;}
      catch(error){audit.failure=error instanceof Error?error.message:String(error);throw error;}
      finally{writeFileSync(file,JSON.stringify(audit)+'\n',{flag:'wx',mode:0o600});}
    }
  });
}
