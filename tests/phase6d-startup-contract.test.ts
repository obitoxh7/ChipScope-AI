import test from 'node:test';
import assert from 'node:assert/strict';
import { NativeManagedTransport } from '../server/nativeManagedTransport';
import { phase6d1Fixture } from './helpers/phase6d1Native';

// Date advances while timer callbacks are withheld: models elapsed synchronous
// work / delayed event-loop timer delivery, not a new native time allowance.
test('elapsed pre-spawn deadline refuses handoff even before timer callback runs',async t=>{
  t.mock.timers.enable({apis:['Date']});
  const f=phase6d1Fixture(host=>new NativeManagedTransport({...host,beforeSpawn:async()=>{t.mock.timers.tick(120001);}}));
  try {
    await assert.rejects(f.worker.start(),/Native startup deadline exceeded/);
    assert.equal(f.spawns(),0);assert.equal(f.requests.length,0);
    await assert.rejects(f.worker.start(),/single-use/);assert.equal(f.spawns(),0);
  }finally{t.mock.timers.reset();await f.cleanup();}
});

test('elapsed attestation deadline refuses startup health before preparation',async t=>{
  t.mock.timers.enable({apis:['Date']});
  const f=phase6d1Fixture(host=>new NativeManagedTransport({...host,execFile:async(file,argv,options)=>{
    const result=await host.execFile(file,argv,options);
    if(argv[1]==='inspect')t.mock.timers.tick(120001);
    return result;
  }}));
  try {
    await assert.rejects(f.worker.start(),/Native startup deadline exceeded/);
    assert.equal(f.spawns(),1);assert.equal(f.requests.length,0);
    assert.equal(f.worker.status().phase,'FAILED');
  }finally{t.mock.timers.reset();await f.cleanup();}
});

for(const kind of ['foreign','case alias','parent alias'] as const)test('transport independently refuses '+kind+' mount Source with otherwise valid ownership',async()=>{
  const f=phase6d1Fixture();
  try {
    f.inspectMutate((v:any)=>({...v,Mounts:v.Mounts.map((m:any)=>({...m,
      Source:kind==='foreign'?'/different-private-root/inputs':kind==='case alias'?m.Source.toUpperCase():m.Source+'\\..\\inputs'}))}));
    await assert.rejects(f.worker.start(),/Created container identity\/envelope mismatch/);
    assert.equal(f.requests.length,0);assert.equal(f.spawns(),1);
    assert.equal(f.execs.some(a=>a[1]==='kill'),false);
  }finally{await f.cleanup();}
});

test('exact transport mount binding still permits synthetic preparation and bounded close',async()=>{
  const f=phase6d1Fixture();
  try {
    await f.worker.start();assert.equal(f.worker.status().phase,'READY');
    await f.worker.close();assert.deepEqual(f.requests.map(r=>r.kind),['PREPARE','CLOSE']);
    assert.equal(f.spawns(),1);
  }finally{await f.cleanup();}
});
