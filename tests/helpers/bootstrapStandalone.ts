import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { nativeWorkerBootstrap } from '../../server/nativeWorkerBootstrap';
import { managedPreparationScript, type WorkerLaunch } from '../../server/managedWorker';
import { PHASE4_OPENROAD, tclLiteral } from '../../server/phase4Template';
import { sha256 } from '../../server/phase4Target';
import { NativeStreamParser, wireHeader, EMPTY_DIGEST, ZERO_BINDING, type WireBinding } from '../../server/nativeWorkerProtocol';

export const TCL='C:/Program Files/Git/mingw64/bin/tclsh.exe';
const GNU_SHA='C:/Program Files/Git/usr/bin/sha256sum.exe';
const audit=resolve('.verification/phase6d-systematic-bootstrap-20261010');
const hex=(s:string)=>Buffer.from(s).toString('hex');
const slash=(p:string)=>p.replaceAll('\\','/');
const escapeRegex=(s:string)=>s.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&');

// Real local subprocess fixture; deliberately malformed cases are not a
// production hasher. Successful values are computed from actual file/stdin bytes.
const hasher=`const fs=require('fs'),crypto=require('crypto');
const file=process.argv[4],fileMode=process.argv[2],inputMode=process.argv[3];
const mode=file?(file.endsWith('bootstrap.tcl')?fileMode:fileMode==='executable-wrong'?'wrong':'success'):inputMode;
function emit(bytes){let hash=crypto.createHash('sha256').update(bytes).digest('hex');if(mode==='wrong')hash='0'.repeat(64);
 const record=hash+'  '+(file||'-')+'\\n';
 if(mode==='malformed')process.stdout.write('not a digest\\n');
 else if(mode==='duplicate')process.stdout.write(record+record);
 else if(mode==='oversize')process.stdout.write('x'.repeat(200));
 else if(mode==='unterminated')process.stdout.write(record.trimEnd());
 else process.stdout.write(record);
 if(mode==='stderr')process.stderr.write('checksum fixture warning\\n');
 if(mode==='nonzero')process.exitCode=7;
}
if(file)emit(fs.readFileSync(file));else{const chunks=[];process.stdin.on('data',b=>chunks.push(b));process.stdin.on('end',()=>emit(Buffer.concat(chunks)));}
`;

export function standaloneFixture(fileMode='success',inputMode='success',gnu=false) {
  const root=join(audit,'standalone-'+randomUUID());mkdirSync(root);
  const file=slash(join(root,'bootstrap.tcl')),executable=slash(join(root,'synthetic-executable.bin'));
  const inputs={liberty:Buffer.from('fake liberty\r\n'),snapshot:Buffer.from('fake odb\0bytes'),sdc:Buffer.from('fake sdc\n')};
  writeFileSync(executable,Buffer.from('synthetic executable bytes'));writeFileSync(join(root,'hasher.cjs'),hasher);
  const paths={liberty:slash(join(root,'capture.lib')),snapshot:slash(join(root,'state.odb')),sdc:slash(join(root,'state.sdc'))};
  for(const role of ['liberty','snapshot','sdc'] as const)writeFileSync(paths[role],inputs[role]);
  const identity={workerId:'worker-'+randomUUID(),generation:1,processStart:randomUUID(),transportId:'transport-'+randomUUID(),imageId:'sha256:'+'a'.repeat(64),executableSha256:sha256(readFileSync(executable))};
  const launch:WorkerLaunch={schemaVersion:1,identity,ownership:{},inputs:{},executable:PHASE4_OPENROAD};
  const preparation=managedPreparationScript('synthetic_design',{liberty:sha256(inputs.liberty),snapshot:sha256(inputs.snapshot),sdc:sha256(inputs.sdc)},identity.executableSha256,identity.workerId);
  const container='chipscope-managed-'+identity.workerId,stagingId=randomUUID();
  const original=nativeWorkerBootstrap(launch,container,stagingId,{preparation,observationTemplate:'error {Offline observation forbidden}'});
  writeFileSync(join(root,'generated-original.tcl'),original);
  // Test-only OS/file adaptation, explicitly retained for review. Production
  // generator, framing, checksum procedures and PREPARE command order are used.
  const mocks=`proc read_liberty {path} {set c [open $path rb]; read $c; close $c; puts {FIXTURE_LOAD:liberty}}
proc read_db {flag path} {if {$flag ne "-hier"} {error {wrong db flag}};set c [open $path rb];read $c;close $c;puts {FIXTURE_LOAD:odb}}
proc read_sdc {path} {set c [open $path rb];read $c;close $c;puts {FIXTURE_LOAD:sdc}}
namespace eval ord {proc get_db {} {return ::fixture_db}}
proc fixture_db {method} {if {$method ne "getChip"} {error {wrong db call}};return ::fixture_chip}
proc fixture_chip {method} {if {$method ne "getBlock"} {error {wrong chip call}};return ::fixture_block}
proc fixture_block {method} {if {$method ne "getName"} {error {wrong block call}};return synthetic_design}
if {![info complete ${tclLiteral(original)}]} {error {Incomplete original generated Tcl}}
`;
  let source=original.replaceAll(hex(PHASE4_OPENROAD),hex(executable));
  for(const [native,p]of [['/work/capture.lib',paths.liberty],['/work/state.odb',paths.snapshot],['/work/state.sdc',paths.sdc]])source=source.replaceAll(hex(native),hex(p));
  source=source.replace('sha256sum /work/worker-bootstrap.tcl','sha256sum '+tclLiteral(file));
  source=source.replace('/work/worker-bootstrap[.]tcl',escapeRegex(file));
  const program=fileMode==='missing'?tclLiteral(slash(join(root,'absent-hasher.exe'))):gnu?tclLiteral(GNU_SHA):[tclLiteral(slash(process.execPath)),tclLiteral(slash(join(root,'hasher.cjs'))),fileMode,inputMode].join(' ');
  const adaptedPreparation=preparation.replaceAll(hex(PHASE4_OPENROAD),hex(executable)).replaceAll(hex('/work/capture.lib'),hex(paths.liberty)).replaceAll(hex('/work/state.odb'),hex(paths.snapshot)).replaceAll(hex('/work/state.sdc'),hex(paths.sdc)).replaceAll('sha256sum',program);
  source=source.replace(hex(preparation),hex(adaptedPreparation));
  source=source.replaceAll('sha256sum',program);
  source=mocks+source;writeFileSync(file,source);
  const env={...process.env,npm_config_offline:'true',npm_config_update_notifier:'false',NO_UPDATE_NOTIFIER:'1'};
  const probe=(values:string[])=>{
    const run='if {[catch {::csw::run} csw_error]} { puts stderr $csw_error; exit 1 }';
    const p=slash(join(root,'digest-probe.tcl'));
    const script=source.replace(run,values.map(v=>'puts [::csw::command_digest '+tclLiteral(v)+']').join('\n')+'\nexit 0');
    writeFileSync(p,script);
    try {const stdout=execFileSync(TCL,[p],{shell:false,windowsHide:true,stdio:'pipe',env,timeout:30000,maxBuffer:4096});writeFileSync(join(root,'probe-stdout.bin'),stdout);return {status:0,stdout,stderr:Buffer.alloc(0)};}
    catch(error:any){const stdout=Buffer.from(error.stdout||''),stderr=Buffer.from(error.stderr||'');writeFileSync(join(root,'probe-stdout.bin'),stdout);writeFileSync(join(root,'probe-stderr.bin'),stderr);return {status:error.status,stdout,stderr};}
  };
  const execute=(requestDigest?:string,fragmentSize?:number):Promise<any>=>new Promise((ok,no)=>{
    const child=spawn(TCL,[file],{shell:false,windowsHide:true,stdio:['pipe','pipe','pipe'],env});
    const raw={stdout:[] as Buffer[],stderr:[] as Buffer[]},errors:string[]=[],hello=new Set<string>(),bodies:any[]=[],sent:string[]=[];
    let phase:'PREPARE'|'CLOSE'='PREPARE';
    const start:WireBinding={identity:{...identity,pid:child.pid!},container,stagingId,bootstrapSha256:sha256(readFileSync(file)),requestId:identity.processStart,kind:'START',sequence:0,epochStart:0,epochEnd:0,commandSha256:EMPTY_DIGEST,bindingDigest:ZERO_BINDING};
    let binding:WireBinding;
    const parsers={} as Record<'stdout'|'stderr',NativeStreamParser>;
    const send=(kind:'PREPARE'|'CLOSE')=>{
      const command=kind==='PREPARE'?adaptedPreparation:'';
      binding={...start,requestId:randomUUID(),kind,sequence:kind==='PREPARE'?1:2,epochStart:kind==='PREPARE'?0:1,epochEnd:1,commandSha256:kind==='PREPARE'?(requestDigest||sha256(command)):EMPTY_DIGEST};
      for(const channel of ['stdout','stderr'] as const)parsers[channel].expect(binding);
      sent.push(kind);child.stdin.write(wireHeader(binding,'REQUEST','stdin','-')+'\n');
    };
    for(const channel of ['stdout','stderr'] as const){parsers[channel]=new NativeStreamParser(channel,h=>{
      if(h!==wireHeader(start,'HELLO',channel,'0'))throw Error('Wrong native startup identity.');hello.add(channel);if(hello.size===2)send('PREPARE');
    },(status,body)=>{
      bodies.push({channel,status,body,kind:phase});
      if(bodies.filter(v=>v.kind===phase).length===2){
        if(phase==='PREPARE'){for(const c of ['stdout','stderr'] as const)parsers[c].idle();phase='CLOSE';send('CLOSE');}
        else child.stdin.end();
      }
    },e=>{errors.push(e);child.stdin.end();});
    child[channel].on('data',(b:Buffer)=>{raw[channel].push(Buffer.from(b));
      if(fragmentSize){for(let offset=0;offset<b.length;offset+=fragmentSize)parsers[channel].push(b.subarray(offset,offset+fragmentSize));}
      else parsers[channel].push(b);
    });}
    // Node-backed failure fixtures spawn repeatedly on Windows; this is a
    // test-only allowance, independent of the unchanged native deadline.
    const timer=setTimeout(()=>{child.kill();no(Error('Standalone fixture deadline exceeded.'));},30000);
    child.on('error',e=>{clearTimeout(timer);no(e);});
    child.on('close',(status,signal)=>{clearTimeout(timer);
      const stdout=Buffer.concat(raw.stdout),stderr=Buffer.concat(raw.stderr);
      writeFileSync(join(root,'stdout.bin'),stdout);writeFileSync(join(root,'stderr.bin'),stderr);
      const result={status,signal,stdout,stderr,hello:[...hello],errors,bodies,sent};
      writeFileSync(join(root,'result.json'),JSON.stringify(result)+'\n');ok(result);
    });
  });
  return {root,source,original,probe,execute};
}
