import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { build6Capture } from './support/build6Capture';
import { evidenceMarkdown, markdownText } from '../src/lib/evidenceMarkdown';
import { investigationMarkdown } from '../src/lib/investigationMarkdown';
import { diagnosticTcl } from '../src/lib/diagnosticTcl';
import { importedSpatialEvidence } from '../src/lib/importedSpatialEvidence';
import { buildCaptureGraph } from '../src/lib/engineering/captureGraph';
import { physicalSnapshot } from '../server/physicalSnapshot';
import { physicalCoverage } from '../src/lib/physicalCoverage';
import { derivePhysicalFootprints } from '../src/lib/physicalFootprints';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PhysicalCoverageMatrix } from '../src/components/PhysicalCoverageMatrix';
import { investigationRecordId } from '../server/investigationStore';
import type { InvestigationRecord } from '../src/lib/engineering/investigationMemory';

const fixture=await build6Capture(),view=importedSpatialEvidence(fixture.reports)!,graph=buildCaptureGraph(fixture.reports,view),a=fixture.investigate(27957);
const physical=physicalSnapshot('local-developer',{captureId:a.selection.captureId,manifestSha256:a.selection.manifestSha256},fixture.records);
const enrichment={view,reports:fixture.reports,graph,physical};
for(const line of [27957,6059])test(`integrated export retains genuine path ${line}, graph, physical source and unsupported states`,()=>{
  const selected=fixture.investigate(line),text=evidenceMarkdown({...selected,enrichment});
  for(const value of ['Selected-path Evidence Graph','CAPTURE_EVIDENCE_GRAPH_V1','SOURCE_OBSERVATION','DERIVED_GEOMETRY','ILLUSTRATIVE','BLOCKED_COMPATIBILITY_VALIDATION','510555','165 distinct masters','Core boundary: UNAVAILABLE','Electrical drive unavailable; dimensions and footprints not included in this export'])assert.ok(text.includes(markdownText(value))||text.includes(value),value);
  assert.ok(text.includes(line===27957?'1404\\.14':'1875\\.08'));assert.ok(!text.includes('sourceBlock'));assert.ok(!text.includes('C:\\Users'));
  if(line===6059)assert.ok(text.includes('BLOCKED\\_EVIDENCE'));
});
for(const loaded of [true,false])test(`footprint presentation preserves matrix/export scope with compatible LEF ${loaded?'present':'absent'}`,()=>{
  const snapshot=structuredClone(physical);assert.ok(snapshot.lefGeometry);
  if(!loaded)delete snapshot.lefGeometry;
  const projection=derivePhysicalFootprints(snapshot,fixture.reports);
  assert.equal(projection.footprints.length,loaded?21297:0);
  assert.equal(projection.unsupported.length,loaded?0:21297);
  const rows=physicalCoverage(view,snapshot,null),row=rows.find(r=>r.domain==='Physical cell footprints')!;
  assert.equal(row.state,'UNAVAILABLE');assert.equal(row.count,null);assert.equal(row.evidence,'UNAVAILABLE');
  assert.ok(row.detail.includes('not assessed by this matrix or its Markdown export'));
  assert.ok(row.detail.includes('when compatible evidence is loaded'));
  assert.ok(row.detail.includes('pin and obstruction geometry remain unavailable'));
  const html=renderToStaticMarkup(createElement(PhysicalCoverageMatrix,{rows}));
  assert.ok(html.includes(row.detail));assert.ok(html.includes('Physical cell footprints'));
  const text=evidenceMarkdown({...a,enrichment:{...enrichment,physical:snapshot}});
  assert.ok(text.includes(markdownText(row.detail)));
  assert.ok(text.includes('Electrical drive unavailable; dimensions and footprints not included in this export.'));
  assert.ok(!text.includes('Electrical drive and dimensions unavailable'));
  assert.ok(!text.includes('No compatible master dimensions'));
  // Optional LEF changes viewer boxes, not the evidence serialized by this export.
  assert.equal(text,evidenceMarkdown({...a,enrichment}));
  assert.ok(!text.includes('LEF macro line'));
});
for(const mismatch of ['capture','LEF source'] as const)test(`footprint export refuses incompatible ${mismatch} instead of claiming viewer geometry`,()=>{
  const snapshot=structuredClone(physical);
  if(mismatch==='capture')snapshot.binding.captureId='other';
  else snapshot.lefGeometry!.source.sha256='0'.repeat(64);
  assert.throws(()=>derivePhysicalFootprints(snapshot,fixture.reports),/refused/);
  assert.throws(()=>evidenceMarkdown({...a,enrichment:{...enrichment,physical:snapshot}}),/refused/);
  if(mismatch==='capture')assert.throws(()=>physicalCoverage(view,snapshot,null),/refused/);
});
for(const change of ['graph','path-node','physical','view','reports'] as const)test(`export refuses stale ${change} enrichment`,()=>{
  // Preserve object identity between view paths and their report when cloning.
  const cloned=structuredClone({...a,enrichment});
  if(change==='graph')cloned.enrichment.graph.captureKey='other';
  if(change==='path-node')cloned.enrichment.graph.pathNodes[a.selection.timingPathId]='other';
  if(change==='physical')cloned.enrichment.physical.binding.placementArtifactSha256='0'.repeat(64);
  if(change==='view')cloned.enrichment.view.capture.captureId='other';
  if(change==='reports')cloned.enrichment.reports=[];
  assert.throws(()=>evidenceMarkdown(cloned),/refused/);
});
test('unloaded additive physical evidence stays unavailable while derived span remains valid',()=>{
  const text=evidenceMarkdown({...a,enrichment:{...enrichment,physical:null,graph:null}});assert.ok(text.includes('Die boundary: UNAVAILABLE'));assert.ok(text.includes('no compatible graph'));assert.ok(text.includes('1404\\.14'));
});
function historical(line:number):InvestigationRecord{
  const x=fixture.investigate(line),p=x.report.metrics.timing_paths!.find(p=>p.id===x.selection.timingPathId)!,result=x.result;
  const material:Omit<InvestigationRecord,'id'|'createdAt'>={schemaVersion:1,ownerId:'local-developer',context:fixture.records.find(r=>r.report.id===x.report.id)!.context,capture:x.report.captureProvenance!,selection:x.selection,
    path:{startpoint:p.startpoint||null,endpoint:p.endpoint,slackNs:p.provenance!.canonicalSlack!.value,timingScope:p.provenance!.timingScope,sourceLineStart:result.binding!.sourceLineStart,sourceLineEnd:result.binding!.sourceLineEnd},
    algorithms:{parser:x.report.parserVersion!,investigation:result.preview!.policy,hypotheses:result.preview!.assessment?.policy||'unknown',graph:graph.policy},result,validatedOutcome:null};
  return {...material,id:investigationRecordId(material),createdAt:'2026-10-19T00:00:00Z'};
}
for(const line of [27957,6059])test(`historical record ${line} exports its own evidence without live-state fabrication`,()=>{
  const record=historical(line),text=investigationMarkdown(record,a.exportedAt);
  for(const value of [record.id,record.selection.manifestSha256,record.result.code,'Source lines',record.algorithms.graph,'not backfilled'])assert.ok(text.includes(markdownText(value))||text.includes(value),value);
  assert.ok(!text.includes('sourceBlock'));assert.ok(!text.includes('\nStartpoint:'));assert.ok(text.includes('array index: Unavailable'));assert.ok(!text.includes('ownerId'));
  const bad=structuredClone(record);bad.path.slackNs=42;assert.throws(()=>investigationMarkdown(bad,a.exportedAt),/refused/);
  bad.path.slackNs=record.path.slackNs;bad.capture.manifestSha256='0'.repeat(64);assert.throws(()=>investigationMarkdown(bad,a.exportedAt),/refused/);
});
test('diagnostic TCL remains an immutable refusal, with disabled UI and no script download handler',()=>{
  assert.equal(diagnosticTcl.enabled,false);assert.equal(diagnosticTcl.state,'BLOCKED_COMPATIBILITY_VALIDATION');assert.ok(Object.isFrozen(diagnosticTcl));
  const source=readFileSync('src/App.tsx','utf8');assert.ok(!source.includes('TCL Script exported.'));assert.ok(!source.includes('Script synced to active EDA session buffer.'));
});
