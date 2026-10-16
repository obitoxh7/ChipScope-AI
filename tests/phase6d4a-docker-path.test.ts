import test from 'node:test';
import assert from 'node:assert/strict';
import * as childProcess from 'node:child_process';
import * as fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createRequire } from 'node:module';
import { tmpdir, platform } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { localLaunchSystem, WINDOWS_DOCKER_CLI, WINDOWS_DOCKER_CLI_SHA256 } from '../server/localLaunchSystem';
import { sha256 } from '../server/phase4Target';
import { FakeNativeChild } from './helpers/phase6d1Native';

const require=createRequire(import.meta.url),cp=require('node:child_process') as typeof childProcess,io=require('node:fs') as typeof fs;
const onlyWindows={skip:platform()!=='win32'};
function temporaryRoot():string {return fs.mkdtempSync(join(resolve(tmpdir()),'chipscope-docker-path-test-'));}
function cleanup(root:string):void {const rel=relative(resolve(tmpdir()),resolve(root));assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));fs.rmSync(root,{recursive:true,force:true});}

test('fixed Windows executable is the verified local Docker Client; read only',onlyWindows,()=>{
  assert.equal(WINDOWS_DOCKER_CLI,'C:\\Users\\Sai Naveen\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin\\docker.exe');
  assert.equal(fs.statSync(WINDOWS_DOCKER_CLI).size,44785072);assert.equal(sha256(fs.readFileSync(WINDOWS_DOCKER_CLI)),WINDOWS_DOCKER_CLI_SHA256);
});
test('both OS handoffs use the same pinned CLI and local endpoint, ignoring inherited overrides',onlyWindows,async t=>{
  const root=temporaryRoot(),original=process.env.DOCKER_HOST;
  let spawns=0,helpers=0;
  try {
    process.env.DOCKER_HOST='tcp://untrusted:2375';
    t.mock.method(cp,'spawn',(file:string,argv:string[],options:any)=>{spawns++;assert.equal(file,WINDOWS_DOCKER_CLI);
      assert.deepEqual(argv,['synthetic-run']);assert.equal(options.shell,false);assert.equal(options.env.DOCKER_HOST,'npipe:////./pipe/docker_engine');
      assert.equal(options.env.DOCKER_CONTEXT,undefined);return new FakeNativeChild(()=>{});});
    t.mock.method(cp,'execFile',(file:string,argv:string[],options:any,callback:any)=>{helpers++;assert.equal(file,WINDOWS_DOCKER_CLI);
      assert.deepEqual(argv,['synthetic-inspect']);assert.equal(options.shell,false);assert.equal(options.env.DOCKER_HOST,'npipe:////./pipe/docker_engine');callback(null,Buffer.from('synthetic'));return {};});
    syncBuiltinESMExports();const system=localLaunchSystem();system.configure(root);
    assert.equal((await system.docker(['synthetic-inspect'],10000,4096)).toString(),'synthetic');system.spawn(['synthetic-run']);
    assert.equal(spawns,1);assert.equal(helpers,1);
  }finally{if(original===undefined)delete process.env.DOCKER_HOST;else process.env.DOCKER_HOST=original;t.mock.restoreAll();syncBuiltinESMExports();cleanup(root);}
});
for(const handoff of ['spawn','helper'] as const)test('replaced CLI bytes refuse '+handoff+' before any OS handoff',onlyWindows,async t=>{
  const root=temporaryRoot();let called=false;
  try {
    t.mock.method(cp,'spawn',()=>{called=true;throw Error('Unexpected native handoff');});
    t.mock.method(cp,'execFile',()=>{called=true;throw Error('Unexpected native handoff');});
    const original=io.readFileSync;
    // Substitute descriptor reads in memory only; never alter installed bytes.
    t.mock.method(io,'readFileSync',((file:any,...args:any[])=>typeof file==='number'?Buffer.from('substituted executable'):(original as any)(file,...args)) as any);
    syncBuiltinESMExports();const system=localLaunchSystem();system.configure(root);
    if(handoff==='spawn')assert.throws(()=>system.spawn(['synthetic']),/CLI bytes changed/);
    else await assert.rejects(system.docker(['synthetic'],10000,4096),/CLI bytes changed/);
    assert.equal(called,false);
  }finally{t.mock.restoreAll();syncBuiltinESMExports();cleanup(root);}
});
test('signature/path correction does not enable a system before private configuration',()=>{
  const system=localLaunchSystem();assert.throws(()=>system.spawn(['synthetic']),/not configured/);
});
