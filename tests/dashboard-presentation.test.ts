import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardMetric } from '../src/lib/dashboardPresentation';
import { correlateReports } from '../src/lib/correlation';
import { parseReportLocally } from '../src/lib/parser';

function report(text = 'WNS = 0 ns', run = 'run-a') {
  const r = parseReportLocally('Report: timing\nDesign: demo\n'+text, 'timing.rpt');
  r.ingestionIdentity = { eventId: 'event-'+run, artifactChecksum: 'a'.repeat(64), ownerId: 'owner-a',
    context: { projectId:'project-a', workspaceId:'workspace-a', design:'demo', runId:run, stage:'route', corner:'tt', mode:'func', scenario:'func-tt' } } as any;
  return r;
}
test('dashboard separates unloaded and unreported summary metrics from measured zero', () => {
  const r=report();const metrics=correlateReports([r]).metrics;
  assert.deepEqual(dashboardMetric(metrics, [], 'wns'),{label:'Not loaded',value:'Not loaded'});
  assert.equal(dashboardMetric(metrics,[r],'wns').value,'0ns');
  assert.equal(dashboardMetric(metrics,[r],'wns').label,'Reported');
  assert.equal(dashboardMetric(metrics,[r],'tns').label,'Not reported');
  assert.equal(dashboardMetric(metrics,[r],'health_score').label,'Not reported');
});
test('dashboard cannot display a scalar from a previous or mixed run', () => {
  const r=report(), other=report('WNS = -2 ns','run-b');const metrics=correlateReports([r]).metrics;
  assert.equal(dashboardMetric(metrics,[other],'wns').label,'Context mismatch');
  assert.equal(dashboardMetric(metrics,[r,other],'wns').label,'Context mismatch');
  assert.notEqual(dashboardMetric(correlateReports([r,other]).metrics,[r,other],'wns').label,'Reported');
});
test('unsupported, conflicting, rejected and partial evidence is never displayed as measured zero', () => {
  const r=report();const metrics=correlateReports([r]).metrics;
  for(const [state,label] of [['unsupported','Unsupported'],['conflicting','Conflicting'],['rejected','Failed'],['partial','Partial evidence']] as const){
    metrics.metric_resolutions![0].state=state;
    assert.deepEqual(dashboardMetric(metrics,[r],'wns'),{label,value:label});
  }
});
test('invalid canonical value or unit fails presentation without numeric fallback', () => {
  const r=report();const metrics=correlateReports([r]).metrics;const resolution=metrics.metric_resolutions![0];
  for(const value of [NaN,Infinity,-Infinity,null]) {resolution.value=value;assert.equal(dashboardMetric(metrics,[r],'wns').label,'Failed');}
  resolution.value=0;resolution.unit='seconds';assert.equal(dashboardMetric(metrics,[r],'wns').label,'Failed');
});
