import assert from 'node:assert/strict';
import test from 'node:test';
import { evidenceMarkdown, markdownText } from '../src/lib/evidenceMarkdown';
import { readSavedInvestigationResponse } from '../src/lib/savedInvestigationResponse';
import { build6Capture } from './support/build6Capture';

const capture=await build6Capture(), a=capture.investigate(27957), b=capture.investigate(6059);
test('genuine Markdown preserves inconclusive evidence, separate identities, hashes, sources and numeric slack',()=>{
  const before=structuredClone(a), text=evidenceMarkdown(a);
  for(const value of ['INCONCLUSIVE / LOW','27957–28079','0\\.5332 ns','_18070_','openroad-tr-line-17','8677','SHA-256','Native path index (zero-based): 226','Imported array index (zero-based): 125'])
    assert.ok(text.includes(value.startsWith('_')||value==='openroad-tr-line-17'?markdownText(value):value),value);
  assert.ok(text.includes(markdownText(a.result.binding!.historicalTimingPathId)));
  assert.ok(text.includes('Capture time: Unavailable'));assert.deepEqual(a,before);
});
test('genuine blocked result preserves the assessment slack fact without fabricated preview or hypotheses',()=>{
  const text=evidenceMarkdown(b);
  for(const value of ['BLOCKED_EVIDENCE','PATH_SPATIAL_ASSOCIATION_UNPROVEN','-1.3749 ns','6059–6253'])assert.ok(text.includes(markdownText(value)),value);
  assert.ok(text.includes('No investigation hypotheses available'));assert.deepEqual(b.result.preview!.previews,[]);
});
for(const kind of ['selection','hash','source','context','slack','unsupported','rejected','policy-state','timestamp'] as const)test(`Markdown refuses ${kind} without mutation`,()=>{
  const x=structuredClone(a);
  if(kind==='selection')x.selection.timingPathId='other';
  if(kind==='hash')x.result.binding!.timingArtifactSha256='0'.repeat(64);
  if(kind==='source')x.result.binding!.sourceLineStart++;
  if(kind==='context')x.result.preview!.subject!.context.runId='other';
  if(kind==='slack')x.result.preview!.assessment!.evidence.find(e=>e.measurement)!.measurement!.value=42;
  if(kind==='unsupported')x.result.status='UNSUPPORTED';
  if(kind==='rejected')x.result.status='REJECTED';
  if(kind==='policy-state')x.result.code='anything';
  if(kind==='timestamp')x.exportedAt='invalid';
  const before=structuredClone(x);assert.throws(()=>evidenceMarkdown(x),/Export refused/);assert.deepEqual(x,before);
});
test('Markdown text cannot introduce HTML, links, headings, fences or multiline directives',()=>{
  const text=markdownText('<script>\n# [x](file:///private) `code` $bus[0]');
  assert.ok(!text.includes('<script>'));assert.ok(!text.includes('\n'));assert.ok(text.includes('\\[x\\]'));assert.ok(text.includes('\\`code\\`'));
  const x=structuredClone(a);x.report.captureProvenance!.artifacts.placement.file='C:\\private\\report.def';assert.throws(()=>evidenceMarkdown(x),/unsafe source/);
});
test('transport and authentication failures remain errors rather than exportable engineering verdicts',async()=>{
  for(const status of [401,403,500,503])await assert.rejects(readSavedInvestigationResponse(new Response(JSON.stringify(a.result),{status}),a.selection));
  await assert.rejects(readSavedInvestigationResponse(new Response('not json',{status:200}),a.selection));
});
