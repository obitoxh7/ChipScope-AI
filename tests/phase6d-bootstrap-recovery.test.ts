import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { phase6d1Fixture } from './helpers/phase6d1Native';
import { GuardedNativeHost, OneShotNativeTransport, type LocalLaunchSystem } from '../server/guardedNativeLaunch';
import { NATIVE_SPAWN_OPTIONS } from '../server/nativeManagedTransport';
import { NativeStreamParser, NATIVE_BANNER, NATIVE_BODY_LIMIT, NATIVE_HEADER_LIMIT, EMPTY_DIGEST, ZERO_BINDING, controlFrame, wireHeader, type WireBinding } from '../server/nativeWorkerProtocol';
import { sha256 } from '../server/phase4Target';

// Exact 253-byte stderr retained from the failed genuine attempt. This is
// replayed evidence, never a new native execution or Tcl runtime simulator.
const nativeError=Buffer.from('unknown encoding "binary": No longer supported.\n\tplease use either "-translation binary" or "-encoding iso8859-1"\n    while executing\n"fconfigure stdin -translation binary -encoding binary -buffering none"\n    (file "/work/worker-bootstrap.tcl" line 2)\n');
const binding:WireBinding={identity:{workerId:'worker-00000000-0000-0000-0000-000000000001',generation:1,processStart:'00000000-0000-0000-0000-000000000002',transportId:'transport-00000000-0000-0000-0000-000000000003',imageId:'sha256:'+'a'.repeat(64),executableSha256:'b'.repeat(64),pid:1234},
  container:'chipscope-managed-worker-00000000-0000-0000-0000-000000000001',stagingId:'00000000-0000-0000-0000-000000000004',bootstrapSha256:'c'.repeat(64),requestId:'00000000-0000-0000-0000-000000000002',kind:'START',sequence:0,epochStart:0,epochEnd:0,commandSha256:EMPTY_DIGEST,bindingDigest:ZERO_BINDING};
function parser(channel:'stdout'|'stderr') {
  const errors:string[]=[],hello:string[]=[],body:Buffer[]=[];
  const stream=new NativeStreamParser(channel,h=>hello.push(h),(_s,b)=>body.push(b),e=>errors.push(e));
  return {stream,errors,hello,body};
}
function fragments(p:ReturnType<typeof parser>,bytes:Buffer,size:number) {
  for(let n=0;n<bytes.length&&!p.errors.length;n+=size)p.stream.push(bytes.subarray(n,n+size));
}
function guardedFixture(absentInitially=false,wrongIdentity=false) {
  let guard:GuardedNativeHost,removed=absentInitially;const calls:string[][]=[];
  const f=phase6d1Fixture((host,p)=>{
    const sys:LocalLaunchSystem={platform:'win32',endpoint:'npipe:////./pipe/docker_engine',privateDirectory:async()=>{},configure:()=>{},
      spawn:argv=>host.spawn('docker',argv,NATIVE_SPAWN_OPTIONS),
      async docker(argv,timeout,maxBuffer){calls.push([...argv]);
        if(argv[1]==='ls')return Buffer.from(removed?'':'b'.repeat(64)+'\n');
        const result=await host.execFile('docker',argv,{shell:false,windowsHide:true,timeout,maxBuffer});
        if(argv[1]==='kill')removed=true;return result;
      }};
    guard=new GuardedNativeHost(sys,p);return new OneShotNativeTransport(guard);
  });
  if(wrongIdentity)f.inspectMutate(v=>({...v,Name:'/unrelated'}));
  return {...f,guard:()=>guard,calls};
}

test('recorded unsupported-encoding error is exact; historical overflow is explained by the original bound-first branch',()=>{
  assert.equal(nativeError.length,253);assert.equal(NATIVE_BANNER.length,252);
  assert.equal(sha256(nativeError),'35be9c9fc17d298733f6c1ac66c980c85212e5418f47248136f8128c567e4b6d');
  // The old START branch checked length before channel/prefix. A single full
  // stderr chunk violated its banner bound; fragmented chunks could fail earlier.
  assert.ok(nativeError.length>NATIVE_BANNER.length);
});

test('generated channels retain byte translation, explicit one-byte stdin and UTF-8 output; synthetic startup sends only PREPARE and CLOSE',async()=>{
  const f=phase6d1Fixture();try {
    await f.worker.start();const script=f.transport.reviewPackage().staging.bootstrap;
    assert.ok(script.includes('fconfigure stdin -translation binary -encoding iso8859-1 -buffering none\n'));
    assert.doesNotMatch(script,/-encoding binary/);
    for(const channel of ['stdout','stderr'])assert.ok(script.includes(`fconfigure ${channel} -translation binary -encoding utf-8 -buffering none\n`));
    assert.ok(script.includes('set nul [format %c 0]'));assert.ok(script.includes('puts -nonewline $channel "$nul$header$nul"'));
    assert.ok(script.includes('if {$byte eq "\\n"} { return $line }'));
    assert.ok(script.includes('$value < 32 || $value > 126 || [string length $line] >= 2048'));
    // No stdin encoding is used by checksum subprocesses or file hashing.
    assert.ok(script.includes('exec -keepnewline sha256sum /work/worker-bootstrap.tcl 2>@1'));assert.ok(script.includes('exec sha256sum $path 2>@1'));
    const request=Buffer.from(wireHeader(f.requests[0],'REQUEST','stdin','-')+'\n','ascii');
    assert.equal(request.at(-1),10);assert.equal(request.subarray(0,-1).some(x=>x<32||x>126),false);
    assert.equal(request.toString('ascii').trimEnd().split('|').length,21);
    await f.worker.close();assert.deepEqual(f.requests.map(x=>x.kind),['PREPARE','CLOSE']);assert.equal(f.spawns(),1);
  }finally{await f.cleanup();}
});

for(const size of [1,17,251,253])test(`unframed pre-HELLO stderr classification is invariant for chunk size ${size}`,()=>{
  const p=parser('stderr');fragments(p,nativeError,size);
  assert.equal(p.errors[0],'Unframed native stderr before HELLO.');assert.equal(p.hello.length,0);assert.equal(p.body.length,0);
});
test('huge unframed stderr is rejected before startup buffering; limits remain fixed',()=>{
  const p=parser('stderr');p.stream.push(Buffer.alloc(NATIVE_BODY_LIMIT+1,65));
  assert.equal(p.errors[0],'Unframed native stderr before HELLO.');assert.equal(NATIVE_HEADER_LIMIT,2048);assert.equal(NATIVE_BODY_LIMIT,65536);
});
test('exact stdout banner at the bound and fragmented NUL HELLO are accepted without merging stderr',()=>{
  for(const channel of ['stdout','stderr'] as const){const p=parser(channel),h=wireHeader(binding,'HELLO',channel,'0');
    const bytes=Buffer.concat([channel==='stdout'?NATIVE_BANNER:Buffer.alloc(0),controlFrame(h)]);
    fragments(p,bytes,1);assert.deepEqual(p.errors,[]);assert.deepEqual(p.hello,[h]);assert.equal(p.body.length,0);
  }
});
test('stdout banner plus one byte is still a startup overflow, with no HELLO accepted',()=>{
  const p=parser('stdout');p.stream.push(Buffer.concat([NATIVE_BANNER,Buffer.from('x')]));
  assert.equal(p.errors[0],'Startup output overflow.');assert.equal(p.hello.length,0);
});
test('unexpected stdout banner and EOF before or during HELLO remain refusals',()=>{
  const unexpected=parser('stdout');unexpected.stream.push(Buffer.from('OpenROAD ready\n'));assert.equal(unexpected.errors[0],'Unexpected startup bytes.');
  for(const bytes of [Buffer.alloc(0),NATIVE_BANNER,Buffer.from([0]),Buffer.from('\0CSW1|HELLO')]){
    const p=parser('stdout');p.stream.push(bytes);p.stream.eof();assert.ok(p.errors.length);assert.equal(p.hello.length,0);
  }
});
test('independent fragmented frames preserve UTF-8 bodies, CRLF and literal NUL delimiters',()=>{
  for(const channel of ['stdout','stderr'] as const){const p=parser(channel);
    const hello=wireHeader(binding,'HELLO',channel,'0'),framed=controlFrame(hello);
    assert.equal(framed[0],0);assert.equal(framed.at(-1),0);assert.deepEqual(framed.subarray(1,-1),Buffer.from(hello,'utf8'));
    fragments(p,framed,1);
    const b={...binding,kind:'PREPARE' as const,sequence:1,epochEnd:1};p.stream.expect(b);
    const body=Buffer.from(channel==='stdout'?' \r\nλ tail  ':' warning\t\r\n');
    fragments(p,Buffer.concat([controlFrame(wireHeader(b,'BEGIN',channel,'-')),body,controlFrame(wireHeader(b,'END',channel,'0'))]),1);
    assert.deepEqual(p.errors,[]);assert.deepEqual(p.body,[body]);
  }
});
for(const channel of ['stdout','stderr'] as const)test(`body-size boundary and channel identity remain enforced on ${channel}`,()=>{
  for(const length of [NATIVE_BODY_LIMIT,NATIVE_BODY_LIMIT+1]){
    const p=parser(channel);p.stream.push(controlFrame(wireHeader(binding,'HELLO',channel,'0')));
    const b={...binding,kind:'PREPARE' as const,sequence:1,epochEnd:1};p.stream.expect(b);
    p.stream.push(controlFrame(wireHeader(b,'BEGIN',channel,'-')));p.stream.push(Buffer.alloc(length,65));
    if(length===NATIVE_BODY_LIMIT){p.stream.push(controlFrame(wireHeader(b,'END',channel,'0')));assert.deepEqual(p.errors,[]);assert.equal(p.body[0].length,length);}
    else {assert.equal(p.errors[0],'Native body overflow.');assert.equal(p.body.length,0);}
  }
  const p=parser(channel);p.stream.push(controlFrame(wireHeader(binding,'HELLO',channel,'0')));
  const b={...binding,kind:'PREPARE' as const};p.stream.expect(b);
  p.stream.push(controlFrame(wireHeader(b,'BEGIN',channel==='stdout'?'stderr':'stdout','-')));assert.equal(p.errors[0],'Wrong or malformed BEGIN binding.');
});
test('replayed native startup error fails before PREPARE and retains its first cause across EOF; launch cannot retry',async()=>{
  const f=phase6d1Fixture();try{
    f.beforeSpawn(()=>assert.equal(readFileSync(f.transport.reviewPackage().staging.cidFile,'utf8'),'b'.repeat(64)+'\n'));
    f.helloMutate((c)=>c==='stdout'?NATIVE_BANNER:nativeError);
    await assert.rejects(f.worker.start(),/Unframed native stderr before HELLO/);
    f.child().stderr.end();f.child().stdout.end();
    assert.equal(f.worker.status().reason,'Unframed native stderr before HELLO.');assert.equal(f.requests.length,0);
    await assert.rejects(f.worker.start(),/single-use/);await assert.rejects(f.transport.start({} as never),/single-use/);
    assert.equal(f.spawns(),1);assert.equal(f.execs.some(x=>x[1]==='inspect'),false);
  }finally{await f.cleanup();}
});
test('missing stderr HELLO reaches the unchanged startup deadline without PREPARE or replacement',async t=>{
  const f=phase6d1Fixture();try{
    t.mock.timers.enable({apis:['setTimeout']});f.helloMutate((c,x)=>c==='stderr'?Buffer.alloc(0):x);
    const pending=f.worker.start();void pending.catch(()=>{});await new Promise<void>(r=>setImmediate(r));
    t.mock.timers.tick(120001);await assert.rejects(pending,/deadline/);assert.equal(f.requests.length,0);assert.equal(f.spawns(),1);
    await assert.rejects(f.worker.start(),/single-use/);
  }finally{t.mock.timers.reset();await f.cleanup();}
});
for(const scenario of ['present owned','absent unattested','present spoofed'] as const)test(`pre-HELLO containment: ${scenario} preserves proof requirements`,async()=>{
  const f=guardedFixture(scenario==='absent unattested',scenario==='present spoofed');try{
    f.helloMutate(c=>c==='stdout'?NATIVE_BANNER:nativeError);await assert.rejects(f.worker.start(),/Unframed native stderr/);
    assert.equal(f.requests.length,0);await f.worker.close();assert.equal(f.worker.status().phase,'CLOSED');
    const result=await f.guard().contain();assert.deepEqual(await f.guard().contain(),result);assert.equal(f.spawns(),1);
    if(scenario==='present owned'){
      assert.equal(result.status,'REMOVED');const inspect=f.calls.findIndex(x=>x[1]==='inspect'),kill=f.calls.findIndex(x=>x[1]==='kill');
      assert.ok(inspect>=0&&kill>inspect);assert.equal(f.calls.filter(x=>x[1]==='kill').length,1);
    }else{
      assert.equal(result.status,'UNRESOLVED');assert.equal(f.calls.filter(x=>x[1]==='kill').length,0);
      assert.match(result.reason!,scenario==='absent unattested'?/ownership attestation/:/proof failed/);
    }
    assert.ok(f.calls.every(x=>x[2]==='b'.repeat(64)||x[1]==='ls'));
  }finally{await f.cleanup();}
});
test('disabled production default host and startup-only audit authority remain unchanged',()=>{
  const source=readFileSync('server/nativeWorkerHost.ts','utf8');
  assert.match(source,/const assertLaunchApproved=.*throw new Error\('Real native execution is disabled/);
  const runner=readFileSync('.verification/phase6d4a-startup-resume-20261009/startup-only.ts','utf8');
  assert.doesNotMatch(runner,/new Phase4Authorization|new LiveCaptureSessions|authorizeCapture\(|\.observeApproved\(/);
});
