import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { installSecurity, apiErrorHandler, readSecurityConfig, validateAIInput, type SecurityConfig, type TokenVerifier } from '../server/security';

const base: SecurityConfig = { mode: 'firebase', production: false, host: '127.0.0.1', projectId: 'fixture-project', allowedUids: ['engineer-a'], externalAI: true, rateLimit: 60, bodyLimit: '2kb' };
const verified: TokenVerifier = async token => {
  if (token === 'valid') return { uid: 'engineer-a' };
  if (token === 'no-access') return { uid: 'engineer-b' };
  if (token === 'claim') return { uid: 'engineer-c', chipscope: true };
  throw new Error('sensitive verifier error');
};
async function fixture(t: any, overrides: Partial<SecurityConfig> = {}) {
  const app = express();
  installSecurity(app, { ...base, ...overrides }, verified);
  app.post('/api/copilot/intent', (_req, res) => res.json({ intentType: 'ANALYZE', confidence: 0.5, actionPlan: 'Fixture response', generatedTcl: '' }));
  app.post('/processor/chat', (_req, res) => res.json({ text: 'Fixture response' }));
  app.get('/api/private', (_req, res) => res.json({ uid: res.locals.uid }));
  app.get('/api/error', () => { throw new Error('secret service credential'); });
  app.use(apiErrorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  const address = server.address() as { port: number };
  return (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${address.port}${path}`, init);
}
const headers = { Authorization: 'Bearer valid', 'Content-Type': 'application/json', 'X-ChipScope-AI-Consent': 'true' };

test('secure configuration defaults and local/production restrictions', () => {
  assert.equal(readSecurityConfig({}).mode, 'firebase');
  assert.equal(readSecurityConfig({}).externalAI, false);
  assert.throws(() => readSecurityConfig({ AUTH_MODE: 'disabled' }));
  assert.throws(() => readSecurityConfig({ AUTH_MODE: 'local', HOST: '0.0.0.0' }));
  assert.throws(() => readSecurityConfig({ AUTH_MODE: 'local', NODE_ENV: 'production' }));
  assert.throws(() => readSecurityConfig({ NODE_ENV: 'production' }));
  assert.throws(() => readSecurityConfig({ NODE_ENV: 'production', FIREBASE_PROJECT_ID: 'test', APP_URL: 'http://localhost' }));
});
test('public health remains available, reports truthful unavailable execution', async t => {
  const request = await fixture(t);
  const response = await request('/api/health');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).executionAvailable, false);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
});
test('missing configuration fails closed', async t => {
  const request = await fixture(t, { projectId: undefined });
  assert.equal((await request('/api/private', { headers })).status, 503);
});
test('missing/invalid token rejected without verifier details', async t => {
  const request = await fixture(t);
  assert.equal((await request('/api/private')).status, 401);
  const response = await request('/api/private', { headers: { Authorization: 'Bearer forged' } });
  assert.equal(response.status, 401);
  assert.doesNotMatch(await response.text(), /sensitive/);
});
test('verified identities still require authorization', async t => {
  const request = await fixture(t);
  assert.equal((await request('/api/private', { headers: { Authorization: 'Bearer no-access' } })).status, 403);
  const response = await request('/api/private', { headers });
  assert.equal((await response.json()).uid, 'engineer-a');
  assert.equal((await request('/api/private', { headers: { Authorization: 'Bearer claim' } })).status, 200);
});
test('AI disabled by policy and requires explicit consent', async t => {
  const request = await fixture(t, { externalAI: false });
  assert.equal((await request('/api/copilot/intent', { method: 'POST', headers, body: '{"request":"explain timing"}' })).status, 403);
  const allowed = await fixture(t);
  assert.equal((await allowed('/api/copilot/intent', { method: 'POST', headers: { Authorization: 'Bearer valid', 'Content-Type': 'application/json' }, body: '{"request":"explain timing"}' })).status, 403);
});
test('case and trailing slash cannot bypass external AI policy', async t => {
  const request = await fixture(t, { externalAI: false });
  for (const path of ['/API/COPILOT/INTENT/', '/processor/chat/']) assert.equal((await request(path, { method: 'POST', headers, body: '{"request":"test","message":"test"}' })).status, 403);
});
test('validated AI responses explicitly declare interpretation and no execution', async t => {
  const request = await fixture(t);
  const response = await request('/api/copilot/intent', { method: 'POST', headers, body: '{"request":"explain timing"}' });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.analysisKind, 'ai-interpretation');
  assert.equal(body.signoffValidated, false);
  assert.equal(body.executed, false);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});
test('malformed and oversized bodies fail safely', async t => {
  const request = await fixture(t);
  for (const body of ['{', '{"request":12}', '{"request":"ok","history":{}}', '[]']) {
    assert.equal((await request('/api/copilot/intent', { method: 'POST', headers, body })).status, 400);
  }
  assert.equal((await request('/api/copilot/intent', { method: 'POST', headers, body: JSON.stringify({ request: 'x'.repeat(3000) }) })).status, 413);
});
test('execution/session routes return unavailable without executing', async t => {
  const request = await fixture(t);
  for (const path of ['/api/execute-tcl', '/api/sessions', '/api/sessions/other/execute', '/api/sessions/other/stream']) {
    const response = await request(path, { method: 'POST', headers, body: '{"script":"exec whoami"}' });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).success, false);
  }
});
test('same-origin protection rejects cross-site traffic', async t => {
  const request = await fixture(t);
  assert.equal((await request('/api/private', { headers: { ...headers, Origin: 'https://attacker.test' } })).status, 403);
  assert.equal((await request('/api/private', { headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
});
test('bounded request rate limits and safe internal errors', async t => {
  const request = await fixture(t, { rateLimit: 2 });
  const error = await request('/api/error', { headers });
  assert.equal(error.status, 500);
  assert.doesNotMatch(await error.text(), /credential|secret/);
  await request('/api/private', { headers });
  const response = await request('/api/private', { headers });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '60');
});
test('local mode rejects forwarded traffic', async t => {
  const request = await fixture(t, { mode: 'local' });
  assert.equal((await request('/api/private')).status, 200);
  assert.equal((await request('/api/private', { headers: { 'X-Forwarded-For': '127.0.0.1' } })).status, 403);
});
test('input contracts reject wrong report/metric structures', () => {
  assert.ok(validateAIInput('/api/copilot/analyze-report', { metrics: [] }));
  assert.ok(validateAIInput('/api/copilot/decision-intelligence', { designSnapshot: { rootCauses: {} } }));
  assert.ok(validateAIInput('/api/copilot/compare-sessions', { currentSession: {}, compareSession: {} }));
  assert.ok(validateAIInput('/processor/chat', { message: 'hello', fileContext: {} }));
});
