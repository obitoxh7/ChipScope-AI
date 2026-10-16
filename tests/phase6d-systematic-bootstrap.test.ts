import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { standaloneFixture, TCL } from './helpers/bootstrapStandalone';
import { sha256 } from '../server/phase4Target';
import { NativeStreamParser, NATIVE_BODY_LIMIT, NATIVE_HEADER_LIMIT } from '../server/nativeWorkerProtocol';
import { phase6d1Fixture } from './helpers/phase6d1Native';

test('installed standalone Tcl runs complete generated startup, PREPARE stubs and CLOSE with byte-exact independent HELLO',async()=>{
  assert.ok(readFileSync(TCL).length);const f=standaloneFixture();
  const r=await f.execute();assert.equal(r.status,0,r.stderr.toString());assert.deepEqual(r.errors,[]);
  assert.deepEqual(r.hello,['stdout','stderr']);assert.deepEqual(r.sent,['PREPARE','CLOSE']);
  assert.equal(r.bodies.length,4);const body=r.bodies.find((v:any)=>v.channel==='stdout'&&v.kind==='PREPARE').body.toString();
  assert.ok(body.includes('FIXTURE_LOAD:liberty\nFIXTURE_LOAD:odb\nFIXTURE_LOAD:sdc\nCHIPSCOPE_PREPARED:'));
  assert.equal(r.bodies.find((v:any)=>v.channel==='stderr'&&v.kind==='PREPARE').body.length,0);
  assert.ok(r.stdout.includes(0)&&r.stderr.includes(0));
});
test('existing GNU SHA executable and standalone Tcl validate generated checksum/pipe programs end-to-end',async()=>{
  const f=standaloneFixture('success','success',true);const r=await f.execute(undefined,1);
  assert.equal(r.status,0,r.stderr.toString());assert.deepEqual(r.errors,[]);assert.deepEqual(r.sent,['PREPARE','CLOSE']);
});
test('command pipe hashes exact UTF-8, LF, CRLF, NUL, empty and repeated values without here-string or added newline',()=>{
  const values=['','hello','hello\n','hello\r\n','λ € $ [] {} \\','nul\0byte','hello',''];
  const r=standaloneFixture().probe(values);assert.equal(r.status,0,r.stderr.toString());
  assert.deepEqual(r.stdout.toString('utf8').trimEnd().split(/\r?\n/),values.map(v=>sha256(v)));
});
for(const mode of ['malformed','duplicate','oversize','unterminated','stderr','nonzero'])test('command checksum refuses '+mode+' actual subprocess behavior',()=>{
  const r=standaloneFixture('success',mode).probe(['hello']);assert.notEqual(r.status,0);
  assert.equal(r.stdout.length,0);assert.ok(r.stderr.length>0);
  if(mode==='nonzero')assert.match(r.stderr.toString(),/child process exited abnormally/);
  else assert.match(r.stderr.toString(),/Invalid command checksum output/);
});
for(const mode of ['malformed','duplicate','stderr','nonzero','missing','executable-wrong'])test('startup checksum failure '+mode+' prevents HELLO and PREPARE',async()=>{
  const r=await standaloneFixture(mode).execute();assert.notEqual(r.status,0);
  assert.deepEqual(r.hello,[]);assert.deepEqual(r.sent,[]);assert.equal(r.stdout.includes(0),false);
  assert.equal(r.errors[0],'Unframed native stderr before HELLO.');
});
test('wrong bootstrap digest is refused by the exact HELLO receiver before PREPARE',async()=>{
  const r=await standaloneFixture('wrong').execute();assert.notEqual(r.status,0);
  assert.deepEqual(r.hello,[]);assert.deepEqual(r.sent,[]);assert.ok(r.errors.includes('Wrong native startup identity.'));
});
test('wrong command digest fails after HELLO and before BEGIN or synthetic load',async()=>{
  const r=await standaloneFixture().execute('0'.repeat(64));assert.notEqual(r.status,0);
  assert.equal(r.hello.length,2);assert.deepEqual(r.sent,['PREPARE']);assert.equal(r.bodies.length,0);
  assert.ok(r.stderr.toString().includes('Trusted command digest mismatch'));assert.equal(r.stdout.toString().includes('FIXTURE_LOAD:'),false);
});
test('all generated external checksum paths route stderr, no here-string or filesystem output redirection remains',()=>{
  const f=standaloneFixture();const script=f.original;
  const calls=script.split('\n').filter(v=>v.includes('exec ')||v.includes('open [list |'));
  assert.equal(calls.length,3);assert.ok(calls.every(v=>v.includes('2>@1')));
  assert.doesNotMatch(script,/<<|\bwrite_db\b|\bwrite_def\b|\bglobal_route\b|\bestimate_parasitics\b/);
  assert.ok(script.indexOf('variable bootstrap')<script.indexOf('proc run'));
  assert.ok(script.indexOf('command_digest $command')<script.indexOf('frame BEGIN'));
  assert.equal(NATIVE_HEADER_LIMIT,2048);assert.equal(NATIVE_BODY_LIMIT,65536);
});
test('synthetic transport still refuses invalid HELLO, sends no PREPARE and cannot launch again',async()=>{
  const f=phase6d1Fixture();try{
    f.helloMutate((_c,b)=>Buffer.from(b.toString().replace('CSW1','CSW2')));
    await assert.rejects(f.worker.start());assert.equal(f.requests.length,0);
    await assert.rejects(f.worker.start(),/single-use/);assert.equal(f.spawns(),1);
  }finally{await f.cleanup();}
});
test('unframed boot error remains refused; production default host remains disabled',()=>{
  const record=JSON.parse(readFileSync('.verification/phase6d-native-preparation-20261010-d743f0d5-0b7c-4b20-ade6-bda4986a48b1/native-evidence.json','utf8'));
  const retained=record.records.find((v:any)=>v.file.endsWith('native-stderr.bin'));
  const bytes=Buffer.from(retained.base64,'base64');assert.equal(bytes.length,401);
  assert.equal(sha256(bytes),'d8321ce7a01ffb062330a6df764c9c9e5183bdb4cf937c29941f266962f3957f');
  for(const size of [1,401]){
    const errors:string[]=[];const p=new NativeStreamParser('stderr',()=>assert.fail('no HELLO'),()=>assert.fail('no body'),e=>errors.push(e));
    for(let offset=0;offset<bytes.length&&!errors.length;offset+=size)p.push(bytes.subarray(offset,offset+size));
    assert.equal(errors[0],'Unframed native stderr before HELLO.');
  }
  assert.match(readFileSync('server/nativeWorkerHost.ts','utf8'),/const assertLaunchApproved=.*throw new Error\('Real native execution is disabled/);
});
