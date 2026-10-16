import assert from 'node:assert/strict';
import test from 'node:test';
import {parseReportLocally,parseTimingReport} from '../src/lib/parser';
import {readSavedInvestigationResponse} from '../src/lib/savedInvestigationResponse';
import type {SavedInvestigationResult,SavedInvestigationSelection} from '../src/lib/engineering/investigation';

// Synthetic grammar regressions, not measurements or a second genuine capture.
const path=(name:string,slack='-2')=>[`Startpoint: ${name}/Q`,`Endpoint: ${name}/D`,'Path Group: clock','Path Type: max',`slack ${slack}`].join('\n');
const parse=(text:string)=>parseTimingReport(text,[],'synthetic-unit-index.rpt').timing_paths!;
const legacyUnitAt=(text:string,offset:number)=>{
  let unit:string|null|undefined;
  for(const d of text.slice(0,offset).matchAll(/^\s*(?:time unit|time units|units)\s*[:=]\s*([^\s]+)\s*$/gim))unit=/^(ps|ns|us)$/i.test(d[1])?d[1].toLowerCase():null;
  return unit;
};
for(const newline of ['\n','\r\n'])test(`unit lookup retains source-scoped declarations and original prefix semantics (${JSON.stringify(newline)})`,()=>{
  const text=['Report: timing','Time Unit: ps',path('first'),'Units = us',path('second'),'Time Units: unsupported',path('third'),'Units: ns',path('fourth'),'Units: ps'].join('\n').replaceAll('\n',newline);
  const result=parse(text);assert.equal(result.length,4);
  const factors:{[key:string]:number}={ps:.001,ns:1,us:1000};
  for(const p of result){const row='slack -2',start=text.indexOf('Startpoint: '+p.startpoint),offset=text.indexOf(row,start);const unit=legacyUnitAt(text,offset);assert.equal(p.provenance!.timeUnitContext,unit||null);
    if(unit===null){assert.equal(p.slack,'N/A');assert.equal(p.status,'UNKNOWN');assert.equal(p.provenance!.canonicalSlack,undefined);}
    else assert.equal(p.provenance!.canonicalSlack!.value,-2*factors[unit||'ns']);
  }
  // The established parser sorts paths by slack; source identity, not array
  // position, identifies each independently normalized measurement.
  const named=(name:string)=>result.find(p=>p.startpoint===name+'/Q')!;
  assert.equal(named('first').provenance!.canonicalSlack!.value,-.002);assert.equal(named('second').provenance!.canonicalSlack!.value,-2000);assert.equal(named('fourth').provenance!.canonicalSlack!.value,-2);
});
test('nonmonotonic field queries keep earlier arrival units and later required/slack units distinct',()=>{
  const text=['Time Unit: ps','Startpoint: mixed/Q','Endpoint: mixed/D','Path Group: clock','Path Type: max','arrival time: 100','Units: us','required time: 2','Units: ns','slack -3'].join('\n');
  const p=parse(text)[0];assert.equal(p.arrivalTime,.1);assert.equal(p.requiredTime,2000);assert.equal(p.provenance!.canonicalSlack!.value,-3);assert.equal(p.provenance!.timeUnitContext,'ns');
});
test('unsupported units block unitless evidence while explicit units remain authoritative',()=>{
  const a=parse('Units: ms\n'+path('unknown'))[0],b=parse('Units: ms\n'+path('explicit','-2 ps'))[0];
  assert.equal(a.slack,'N/A');assert.equal(a.status,'UNKNOWN');assert.equal(b.provenance!.canonicalSlack!.value,-.002);assert.equal(b.provenance!.timeUnitContext,null);
});
test('declarations after a measurement and in proposed sections cannot rewrite its unit evidence',()=>{
  const a=parseReportLocally('Report: timing\nTime Unit: ps\n'+path('observed')+'\nRecommendations:\nUnits: us\n'+path('proposed'),'synthetic-unit-boundary.rpt');
  assert.equal(a.metrics.timing_paths!.length,1);assert.equal(a.metrics.timing_paths![0].provenance!.canonicalSlack!.value,-.002);
});
test('unit indices are bounded request-local data and cannot leak between reports',()=>{
  const a=parse('Units: us\n'+path('a'))[0],b=parse(path('b'))[0],c=parse('Units: ps\n'+path('c'))[0];
  assert.equal(a.provenance!.canonicalSlack!.value,-2000);assert.equal(b.provenance!.canonicalSlack!.value,-2);assert.equal(b.provenance!.timeUnitContext,null);assert.equal(c.provenance!.canonicalSlack!.value,-.002);
  const many=parse(Array.from({length:100},(_,i)=>'Units: '+(i%2?'ns':'ps')+'\n'+path('p'+i)).join('\n'));assert.equal(many.length,100);many.forEach(p=>{const i=Number(p.startpoint.match(/^p(\d+)\/Q$/)![1]);assert.equal(p.provenance!.canonicalSlack!.value,i%2?-2:-.002);});
  assert.equal(many.filter(p=>p.provenance!.canonicalSlack!.value===-.002).length,50);assert.equal(many.filter(p=>p.provenance!.canonicalSlack!.value===-2).length,50);
});

const selection:SavedInvestigationSelection={captureId:'synthetic-capture',manifestSha256:'a'.repeat(64),reportId:'synthetic-report',timingPathId:'synthetic-path'};
const resolved=()=>({schemaVersion:1,status:'RESOLVED',code:'PREVIEW_AVAILABLE',binding:{...selection,historicalReportId:'historical-report',historicalTimingPathId:'historical-path'},preview:{selection:{reportId:'historical-report',timingPathId:'historical-path'},causation:'unverified',previews:[{executable:false,expectedImpact:null,executionState:'PREVIEW_ONLY',hypothesisState:'INCONCLUSIVE',confidence:'LOW'}]}});
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
test('valid preview decoding preserves the existing result and uncertainty without transformations',async()=>{const body=resolved();assert.deepEqual(await readSavedInvestigationResponse(response(body),selection),body);});
for(const status of [401,403])test(`HTTP ${status} remains authorization failure even with a non-JSON body`,async()=>{
  await assert.rejects(readSavedInvestigationResponse(new Response('private upstream body',{status}),selection),/^Error: Unauthorized:/);
});
for(const status of [500,503])test(`HTTP ${status} cannot become a legitimate unsupported engineering result`,async()=>{
  await assert.rejects(readSavedInvestigationResponse(response({schemaVersion:1,status:'UNSUPPORTED',code:'SYNTHETIC'},status),selection),/backend unavailable/);
});
test('malformed and empty response bodies fail without exposing upstream text',async()=>{
  for(const body of [null,{},[],{schemaVersion:2,status:'RESOLVED'}, {schemaVersion:1,status:'REJECTED'}])await assert.rejects(readSavedInvestigationResponse(response(body),selection),/no validated result/);
  await assert.rejects(readSavedInvestigationResponse(new Response('private upstream body',{status:200}),selection),e=>e instanceof Error&&e.message==='Preview failed: no validated result was returned.');
});
test('an unsuccessful HTTP response cannot publish a resolved result',async()=>{await assert.rejects(readSavedInvestigationResponse(response(resolved(),409),selection),/unsuccessful response/);});
for(const key of ['captureId','manifestSha256','reportId','timingPathId'] as const)test(`returned ${key} mismatch cannot misattribute selected evidence`,async()=>{
  const body=resolved();body.binding[key]='other';await assert.rejects(readSavedInvestigationResponse(response(body),selection),/binding does not match/);
});
test('historical selection, uncertainty and non-execution guards remain mandatory',async()=>{
  const changes=[(r:ReturnType<typeof resolved>)=>r.preview.selection.timingPathId='other',(r:ReturnType<typeof resolved>)=>r.preview.causation='verified',(r:ReturnType<typeof resolved>)=>(r.preview.previews[0].executable=true),
    (r:ReturnType<typeof resolved>)=>(r.preview.previews[0].expectedImpact=1 as any),(r:ReturnType<typeof resolved>)=>(r.preview.previews[0].executionState='EXECUTE')];
  for(const change of changes){const body=resolved();change(body);await assert.rejects(readSavedInvestigationResponse(response(body),selection),/binding does not match/);}
});
test('legitimate rejected and unsupported contracts remain explicit engineering outcomes',async()=>{
  for(const status of ['REJECTED','UNSUPPORTED']){const body={schemaVersion:1,status,code:'MISSING_EVIDENCE'};assert.deepEqual(await readSavedInvestigationResponse(response(body,409),selection),body);}
});
