import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiHandler} from '../lib/http.mjs';
import {createAnalysisService} from '../lib/analysis.mjs';
import worker from '../worker/index.js';

const base = 'https://api.example.test';
function request(body = {query: '该去哪里'}, extraHeaders = {}) {
  return new Request(`${base}/api/analyze`, {method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: 'https://frontend.example.test',
    'CF-Connecting-IP': '192.0.2.1', ...extraHeaders}, body: JSON.stringify(body)});
}
const service = () => ({health: async () => ({configured: true}), analyze: async ({query}) => ({query, cacheHit: false})});

test('preflight supports a cross-site JSON request without cookies or credentials', async () => {
  const response = await createApiHandler(service())(new Request(`${base}/api/analyze`, {method: 'OPTIONS',
    headers: {Origin: 'https://frontend.example.test', 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type'}}));
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(response.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
  assert.equal(response.headers.has('Access-Control-Allow-Credentials'), false);
});

test('cross-origin analysis succeeds and forwards the request cancellation signal', async () => {
  const inputRequest = request();
  let received;
  const handler = createApiHandler({...service(), analyze: async input => {received = input; return {query: input.query};}});
  const response = await handler(inputRequest);
  assert.equal(response.status, 200);
  assert.equal(received.signal, inputRequest.signal);
  assert.equal((await response.json()).map.query, '该去哪里');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
});

test('unconfigured Worker health is safe and analysis fails without an upstream request', async () => {
  const health = await worker.fetch(new Request(`${base}/api/health`), {});
  assert.equal((await health.json()).configured, false);
  const response = await worker.fetch(request(), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'NOT_CONFIGURED');
});

test('invalid query and nontext context are rejected before upstream access', async () => {
  let upstreamCalls = 0;
  const handler = createApiHandler(createAnalysisService({getSecret: () => 'test-only-placeholder',
    fetchImpl: async () => {upstreamCalls++; throw new Error('must not be called');}}));
  for (const [input, code] of [[{query: 'x'}, 'INVALID_QUERY'], [{query: '转行建议', context: false}, 'INVALID_CONTEXT']]) {
    const response = await handler(request(input));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, code);
  }
  assert.equal(upstreamCalls, 0);
});

test('oversize, malformed JSON and content type are rejected without processing', async () => {
  let calls = 0;
  const handler = createApiHandler({...service(), analyze: async () => {calls++;}});
  assert.equal((await handler(request({}, {'Content-Length': '12289'}))).status, 413);
  assert.equal((await handler(request({query: 'x'.repeat(13000)}))).status, 413);
  assert.equal((await handler(new Request(`${base}/api/analyze`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{bad'}))).status, 400);
  assert.equal((await handler(new Request(`${base}/api/analyze`, {method: 'POST', body: 'text'}))).status, 415);
  assert.equal(calls, 0);
});

test('rate limit cannot be bypassed with an arbitrary authenticated-user header and expires', async () => {
  let now = 0;
  const handler = createApiHandler(service(), {now: () => now, maxPerMinute: 2});
  assert.equal((await handler(request({}, {'oai-authenticated-user-id': 'one'}))).status, 200);
  assert.equal((await handler(request({}, {'oai-authenticated-user-id': 'two'}))).status, 200);
  const limited = await handler(request({}, {'oai-authenticated-user-id': 'three'}));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.equal(limited.headers.get('Access-Control-Allow-Origin'), '*');
  now = 60000;
  assert.equal((await handler(request())).status, 200);
});

test('unexpected service errors never reflect raw messages or stacks', async () => {
  const handler = createApiHandler({...service(), analyze: async () => {throw new Error('private-upstream-detail');}});
  const response = await handler(request());
  assert.equal(response.status, 502);
  const text = await response.text();
  assert.equal(text.includes('private-upstream-detail'), false);
  assert.equal(text.includes('stack'), false);
  assert.equal(JSON.parse(text).error.code, 'ANALYSIS_FAILED');
});

test('healthz, unknown routes and methods have bounded JSON responses and CORS', async () => {
  const handler = createApiHandler(service());
  assert.equal((await handler(new Request(`${base}/healthz`))).status, 200);
  const missing = await handler(new Request(`${base}/not-an-api`));
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('Access-Control-Allow-Origin'), '*');
  const method = await handler(new Request(`${base}/api/analyze`));
  assert.equal(method.status, 405);
  assert.equal(method.headers.get('Allow'), 'POST, OPTIONS');
});
