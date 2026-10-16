import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {localReleaseEnabled,localReleaseWebRoot,LOCAL_RELEASE_CSP} from '../server/localRelease';
import {readSecurityConfig} from '../server/security';
const requireHere=createRequire(import.meta.url),{prepare,argumentsFor}=requireHere('../packaging/offline-local/launch.cjs');
const hash=(b:Uint8Array|string)=>createHash('sha256').update(b).digest('hex');
function fixture(){const root=mkdtempSync(join(tmpdir(),'chipscope-release-test-')),pkg=join(root,'package'),profile=join(root,'profile');mkdirSync(pkg);mkdirSync(profile);mkdirSync(join(pkg,'web'));writeFileSync(join(root,'package-lock.json'),'{}');
 const content={'server.cjs':'// synthetic','preflight.cjs':'// synthetic','launch.cjs':'// synthetic','offline-guard.cjs':'// synthetic','web/index.html':'<html></html>'};for(const [p,b]of Object.entries(content))writeFileSync(join(pkg,p),b);
 const manifest={schemaVersion:1,profile:'compiled-offline-local-node',nodeMajor:Number(process.versions.node.split('.')[0]),packageLockSha256:hash('{}'),externalModules:[],files:Object.entries(content).map(([path,b])=>({path,size:Buffer.byteLength(b),sha256:hash(b)}))};
 const save=()=>writeFileSync(join(pkg,'release-manifest.json'),JSON.stringify(manifest));save();return {root,pkg,profile,manifest,save,args:['--install-root',root,'--profile-base',profile,'--port','43141']};}
test('normal deployment defaults and production/local authentication restriction remain unchanged',()=>{assert.equal(localReleaseEnabled({}),false);assert.equal(localReleaseEnabled({CHIPSCOPE_LOCAL_RELEASE:'true'}),true);assert.throws(()=>localReleaseEnabled({CHIPSCOPE_LOCAL_RELEASE:'yes'}));assert.throws(()=>readSecurityConfig({AUTH_MODE:'local',NODE_ENV:'production'}));});
test('compiled profile requires local non-production loopback authentication, inactive AI and fixed assets',()=>{const f=fixture(),safe=readSecurityConfig({AUTH_MODE:'local'});assert.equal(localReleaseWebRoot(safe,join(f.pkg,'server.cjs')),join(f.pkg,'web'));
 for(const change of [{mode:'firebase'},{production:true},{externalAI:true},{host:'0.0.0.0'},{host:'localhost'}])assert.throws(()=>localReleaseWebRoot({...safe,...change} as any,join(f.pkg,'server.cjs')));
 assert.throws(()=>localReleaseWebRoot(safe,join(f.pkg,'server.ts')));assert.throws(()=>localReleaseWebRoot(safe,undefined));assert.ok(LOCAL_RELEASE_CSP.includes("connect-src 'self'"));assert.ok(LOCAL_RELEASE_CSP.includes("frame-src 'none'"));});
test('launcher sanitizes secrets and sets its release contract without changing persisted namespaces',()=>{const f=fixture(),old=process.env.GEMINI_API_KEY;process.env.GEMINI_API_KEY='synthetic-parent-secret';try{const p=prepare(f.args,f.pkg);assert.equal(p.installRoot,resolve(f.root));assert.equal(p.env.AUTH_MODE,'local');assert.equal(p.env.NODE_ENV,'development');assert.equal(p.env.HOST,'127.0.0.1');assert.equal(p.env.ENABLE_EXTERNAL_AI,'false');assert.equal(p.env.CHIPSCOPE_LOCAL_RELEASE,'true');assert.equal(p.env.LOCALAPPDATA,f.profile);assert.equal(p.env.GEMINI_API_KEY,undefined);assert.equal(p.env.APP_URL,'http://127.0.0.1:43141');assert.ok(p.env.NODE_OPTIONS.includes('offline-guard.cjs'));}finally{if(old===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=old;}});
for(const [name,change] of [
 ['tampered file',(f:ReturnType<typeof fixture>)=>writeFileSync(join(f.pkg,'server.cjs'),'changed')],
 ['wrong hash',(f:ReturnType<typeof fixture>)=>{f.manifest.files[0].sha256='0'.repeat(64);f.save();}],
 ['missing role',(f:ReturnType<typeof fixture>)=>{f.manifest.files=f.manifest.files.filter(r=>r.path!=='server.cjs');f.save();}],
 ['path traversal',(f:ReturnType<typeof fixture>)=>{f.manifest.files[0].path='../secret';f.save();}],
 ['absolute path',(f:ReturnType<typeof fixture>)=>{f.manifest.files[0].path='C:/Windows/secret';f.save();}],
 ['duplicate role',(f:ReturnType<typeof fixture>)=>{f.manifest.files.push(f.manifest.files[0]);f.save();}],
 ['wrong node major',(f:ReturnType<typeof fixture>)=>{f.manifest.nodeMajor=1;f.save();}],
 ['wrong lock',(f:ReturnType<typeof fixture>)=>writeFileSync(join(f.root,'package-lock.json'),'changed')],
 ['unbounded file',(f:ReturnType<typeof fixture>)=>{f.manifest.files[0].size=17*1024*1024;f.save();}],
 ['hardlink',(f:ReturnType<typeof fixture>)=>linkSync(join(f.pkg,'server.cjs'),join(f.pkg,'alias.cjs'))],
] as const)test(`package preflight rejects ${name} before any server spawn`,()=>{const f=fixture();change(f);assert.throws(()=>prepare(f.args,f.pkg));});
test('launch arguments cannot select an interface, environment, command or unbounded port',()=>{for(const a of [['--host','0.0.0.0'],['--command','docker'],['--port','3000','--port','4000'],['--profile-base']])assert.throws(()=>argumentsFor(a));const f=fixture();for(const port of ['0','65536','NaN'])assert.throws(()=>prepare([...f.args.slice(0,-1),port],f.pkg));});
test('outbound guard blocks actual external transports, while allowing literal loopback requests',async()=>{let calls=0;const http={request:(..._args:unknown[])=>{calls++;},get:(..._args:unknown[])=>{calls++;}},https={request:(..._args:unknown[])=>{},get:(..._args:unknown[])=>{}};const scope:any={require:(name:string)=>name==='node:http'?http:https,URL,globalThis:{fetch:async()=>{calls++;return 'local';}}};runInNewContext(readFileSync('packaging/offline-local/offline-guard.cjs','utf8'),scope);
 assert.throws(()=>http.get('https://example.invalid') as any);assert.throws(()=>https.request('https://example.invalid') as any);assert.throws(()=>scope.globalThis.fetch('https://example.invalid'));assert.equal(calls,0);http.get('http://127.0.0.1:3000');await scope.globalThis.fetch('http://127.0.0.1:3000/api/health');assert.equal(calls,2);
});

test('launcher owns stdin, forwards separate output pipes and stops only its child once',()=>{
 const f=fixture(),child:any=new EventEmitter(),stdin=new PassThrough(),stdout=new PassThrough(),stderr=new PassThrough(),signals:string[]=[],spawns:any[]=[];
 Object.assign(child,{pid:12345,exitCode:null,signalCode:null,stdout:new PassThrough(),stderr:new PassThrough(),kill:(signal:string)=>{signals.push(signal);child.signalCode=signal;return true;}});
 let out='',err='';stdout.on('data',b=>out+=b);stderr.on('data',b=>err+=b);
 const proc:any=Object.assign(new EventEmitter(),{env:{...process.env},versions:process.versions,execPath:process.execPath,stdin,stdout,stderr});
 const mod:any={exports:{}};
 runInNewContext(readFileSync('packaging/offline-local/launch.cjs','utf8'),{require:(name:string)=>name==='node:child_process'?{
  spawnSync:()=>({status:0,stdout:JSON.stringify({ready:true,verifiedInputs:true})}),
  spawn:(file:string,args:string[],options:any)=>{spawns.push({file,args,options});return child;},
 }:requireHere(name),module:mod,__dirname:f.pkg,process:proc,console:{log:()=>{},error:()=>{}}});
 mod.exports.launch(f.args);assert.equal(spawns.length,1);assert.equal(spawns[0].file,process.execPath);assert.deepEqual(Array.from(spawns[0].options.stdio),['ignore','pipe','pipe']);assert.equal(spawns[0].options.shell,false);assert.equal(spawns[0].args[0],join(f.pkg,'server.cjs'));
 child.stdout.write('server-ready');child.stderr.write('separate-warning');assert.equal(out,'server-ready');assert.equal(err,'separate-warning');
 stdin.write('docker run anything\n');assert.deepEqual(signals,[]);stdin.write('STOP\n');stdin.write('STOP\n');proc.emit('SIGINT');assert.deepEqual(signals,['SIGTERM']);
 child.emit('exit',null,'SIGTERM');assert.equal(proc.exitCode,0);
});
