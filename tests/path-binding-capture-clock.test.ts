import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { FileReportRepository } from '../server/fileReportRepository';
import { sha256 } from '../server/phase4Target';
import { readVerifiedCapture,LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';
import { parseOpenstaDiagnosticUnits,parseOpenstaPathDiagnostics,validatePathDiagnostics } from '../src/lib/openstaDiagnostics';

test('genuine required-side capture-clock pins bind to their own source frame, retaining arrival membership and fail-closed checks',async()=>{
  const repository=new FileReportRepository(resolve('.verification/layout-20261011/private-profile/ChipScopeAI/report-store-v1',sha256(resolve(process.cwd()))));
  const records=await repository.list('local-developer',100),capture=readVerifiedCapture(LOCAL_PHASE4_REGISTRATION),a=capture.manifest.artifacts;
  const timing=records.find(r=>r.report.fileName===a.timing.file)!.report;
  const path=timing.metrics.timing_paths!.find(p=>p.provenance!.sourceLineStart===6059)!;
  const text=capture.bytes[a.timing.file].toString('utf8'),units=parseOpenstaDiagnosticUnits(capture.bytes[a.log.file].toString('utf8'),a.log.file,a.log.sha256);
  const sourceContext=capture.manifest.context;
  assert.ok(sourceContext.design&&sourceContext.stage&&sourceContext.corner&&sourceContext.mode);
  const context={...sourceContext,design:sourceContext.design,stage:sourceContext.stage,corner:sourceContext.corner,mode:sourceContext.mode};
  const input={text,fileName:a.timing.file,artifactSha256:a.timing.sha256,reportId:timing.id,path,context,units,freshness:'CAPTURED_SNAPSHOT' as const};
  const original=structuredClone({records,input}),d=parseOpenstaPathDiagnostics(input);
  assert.equal(d.state,'partial');assert.deepEqual(d.reasons,[]);assert.deepEqual(validatePathDiagnostics(d,{path,reportId:timing.id,context:input.context}),[]);
  const pin=path.endpoint+'/CLK';assert.ok(!path.pathElements!.some(e=>e.pin===pin));
  const step=d.measurements.find(m=>m.metric==='pin_step_delay'&&m.association.pin===pin)!;
  assert.equal(step.association.region,'required_side');assert.equal(step.association.clockRole,'capture');assert.equal(step.association.clock,'core_clock');
  assert.equal(step.provenance.source.line,6245);assert.equal(step.provenance.clockSource!.line,6223);assert.equal(step.value,.0016);
  assert.equal(step.provenance.source.text,text.split(/\r?\n/)[6244]);assert.equal(step.provenance.source.artifactSha256,a.timing.sha256);
  const captureOnly=d.measurements.filter(m=>m.metric==='pin_step_delay'&&m.association.region==='required_side'&&!path.pathElements!.some(e=>e.pin===m.association.pin));
  // The bound source contains 13 cell pins AND a bare clk_i (in) port.
  // Structural parsing intentionally omits that port in both clock regions.
  const ports=captureOnly.filter(m=>/\((in|out)\)$/.test(m.provenance.source.text.trim()));
  const cells=captureOnly.filter(m=>!ports.includes(m));
  assert.equal(captureOnly.length,14);assert.equal(cells.length,13);assert.equal(ports.length,1);
  assert.equal(ports[0].association.pin,'clk_i');assert.equal(ports[0].provenance.source.line,6225);
  assert.ok(captureOnly.every(m=>m.association.clockRole==='capture'&&m.provenance.clockSource!.line===6223));
  const launchPort=d.measurements.find(m=>m.metric==='pin_step_delay'&&m.association.pin==='clk_i'&&m.association.region==='arrival_side')!;
  assert.equal(launchPort.association.clockRole,'launch');assert.equal(launchPort.provenance.source.line,6068);
  assert.notEqual(launchPort.id,ports[0].id);
  // Mutations are in-memory synthetic attacks, never writes to captured bytes.
  // A report contains repeated clock-frame rows. Bind each attack to its
  // diagnostic source line so it cannot silently mutate an earlier path.
  const replaceSourceRow=(row:{line:number;text:string},replacement:string)=>{
    const sourceLines=text.split(/\r?\n/),index=row.line-1;
    assert.ok(row.line>=path.provenance!.sourceLineStart&&row.line<=path.provenance!.sourceLineEnd);
    assert.equal(sourceLines[index],row.text);
    sourceLines.splice(index,1,...replacement.split('\n'));
    assert.deepEqual(sourceLines.slice(0,index),text.split(/\r?\n/).slice(0,index));
    assert.equal(sourceLines[index],replacement.split('\n')[0]);
    assert.deepEqual(sourceLines.slice(index+replacement.split('\n').length),text.split(/\r?\n/).slice(index+1));
    return sourceLines.join(text.includes('\r\n')?'\r\n':'\n');
  };
  const missingMember=structuredClone(input);missingMember.path.pathElements=path.pathElements!.filter(e=>e.pin!==path.pathElements![0].pin);
  assert.ok(parseOpenstaPathDiagnostics(missingMember).reasons.includes('PIN_NOT_IN_PARSED_PATH'));
  const frame=d.measurements.find(m=>m.metric==='clock_edge_time'&&m.association.region==='required_side')!.provenance.source;
  for(const replacement of ['',frame.text.replace('core_clock','wrong_clock')]){
    const attack={...input,text:replaceSourceRow(frame,replacement)},result=parseOpenstaPathDiagnostics(attack);
    assert.equal(result.state,'unsupported');
    assert.ok(result.reasons.includes(replacement?'CLOCK_ROLE_IDENTITY_MISMATCH':'CLOCK_ASSOCIATION_MISSING'));
  }
  const duplicate={...input,text:replaceSourceRow(step.provenance.source,step.provenance.source.text+'\n'+step.provenance.source.text),path:structuredClone(path)};
  duplicate.path.provenance!.sourceLineEnd++;const repeated=parseOpenstaPathDiagnostics(duplicate);assert.equal(repeated.state,'conflicting');assert.ok(repeated.reasons.includes('AMBIGUOUS_PIN_OCCURRENCE'));
  const malformed={...input,text:replaceSourceRow(step.provenance.source,step.provenance.source.text.replace('0.0016','   NaN'))};
  assert.ok(parseOpenstaPathDiagnostics(malformed).reasons.includes('MEASUREMENT_NUMERIC_OR_UNIT_INVALID'));
  const forged=structuredClone(d);forged.measurements.find(m=>m.id===step.id)!.association.pin='other/CLK';
  assert.deepEqual(validatePathDiagnostics(forged,{path,reportId:timing.id,context:input.context}),['DIAGNOSTIC_BINDING_INVALID']);
  assert.deepEqual({records,input},original);
});
