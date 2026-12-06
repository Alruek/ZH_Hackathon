import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createApiHandler, parseAllowedOrigins} from '../lib/http.mjs';
import {createAnalysisService} from '../lib/analysis.mjs';
import {createQuotaLimiter} from '../lib/limits.mjs';
import worker from '../worker/index.js';

const base = 'https://api.example.test', origin = 'https://frontend.example.test';
const headers = {'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.1'};
function request(body = {query: '该去哪里'}, extraHeaders = {}, options = {}) {
  return new Request(`${base}/api/analyze`, {method: 'POST', headers: {...headers, ...extraHeaders}, body: JSON.stringify(body), ...options});
}
const service = () => ({health: async () => ({configured: true}), analyze: async ({query}) => ({query, cacheHit: false})});
const handler = (implementation = service(), options = {}) => createApiHandler(implementation, {allowedOrigins: origin,
  quota: createQuotaLimiter(), ...options});

test('HTTPS exact origin allowlist fails closed on invalid configurations', async () => {
  assert.equal(parseAllowedOrigins(`${origin},https://other.test`).size, 2);
  for (const value of ['*', 'http://frontend.example.test', `${origin}/`, `${origin},*`, 'https://user:pass@frontend.example.test'])
    assert.equal(parseAllowedOrigins(value).size, 0);
  for (const value of ['null', 'https://frontend.example.test.evil.test', 'http://frontend.example.test']) {
    const response = await handler()(request(undefined, {Origin: value}));
    assert.equal(response.status, 403);
    assert.equal(response.headers.has('Access-Control-Allow-Origin'), false);
  }
  const missing = request(); missing.headers.delete('Origin');
  assert.equal((await handler()(missing)).status, 403);
  assert.equal((await createApiHandler(service())(request())).status, 403);
});

test('preflight allows only exact frontend JSON requests without credentials', async () => {
  const api = handler();
  const preflight = (method = 'POST', allowHeaders = 'Content-Type') => new Request(`${base}/api/analyze`, {method: 'OPTIONS',
    headers: {Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': allowHeaders}});
  const response = await api(preflight());
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(response.headers.get('Vary'), 'Origin');
  assert.equal(response.headers.has('Access-Control-Allow-Credentials'), false);
  assert.equal(response.headers.has('Set-Cookie'), false);
  assert.equal((await api(preflight('DELETE'))).status, 403);
  assert.equal((await api(preflight('POST', 'Content-Type, Authorization'))).status, 403);
});

test('analysis forwards only validated fields and trusted quota callback', async () => {
  const inputRequest = request(); let received;
  const response = await handler({...service(), analyze: async input => {received = input; return {query: input.query};}})(inputRequest);
  assert.equal(response.status, 200);
  assert.ok(received.signal instanceof AbortSignal);
  assert.equal(typeof received.reserve, 'function');
  assert.equal((await response.json()).map.query, '该去哪里');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
});

test('Worker health and credential failure are safe; runtime origin updates apply', async () => {
  const health = await worker.fetch(new Request(`${base}/api/health`), {});
  assert.equal((await health.json()).configured, false);
  const response = await worker.fetch(request(), {ALLOWED_ORIGINS: origin});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'NOT_CONFIGURED');
  const denied = await worker.fetch(request(), {ALLOWED_ORIGINS: 'https://different.test'});
  assert.equal(denied.status, 403);
});

test('invalid inputs never reach service or quota', async () => {
  let calls = 0;
  const api = handler({...service(), analyze: async () => {calls++;}});
  for (const [input, code] of [[{query: 'x'}, 'INVALID_QUERY'], [{query: 'x'.repeat(161)}, 'INVALID_QUERY'],
    [{query: '转行建议', context: false}, 'INVALID_CONTEXT'], [{query: '转行建议', context: 'x'.repeat(801)}, 'INVALID_CONTEXT'],
    [{query: '正常问题', identity: 'attacker'}, 'INVALID_INPUT'], [{query: '正常问题', reserve: 'bypass'}, 'INVALID_INPUT'], [[], 'INVALID_INPUT']]) {
    const response = await api(request(input));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, code);
  }
  assert.equal(calls, 0);
});

test('size limits include streamed bodies; malformed JSON and content types are bounded', async () => {
  let calls = 0;
  const api = handler({...service(), analyze: async () => {calls++;}});
  assert.equal((await api(request({}, {'Content-Length': '12289'}))).status, 413);
  assert.equal((await api(request({query: 'x'.repeat(13000)}))).status, 413);
  assert.equal((await api(new Request(`${base}/api/analyze`, {method: 'POST', headers, body: '{bad'}))).status, 400);
  assert.equal((await api(request(undefined, {'Content-Type': 'text/plain'}))).status, 415);
  const stream = new ReadableStream({start(controller) {controller.enqueue(new Uint8Array(12289)); controller.close();}});
  assert.equal((await api(new Request(`${base}/api/analyze`, {method: 'POST', headers, body: stream, duplex: 'half'}))).status, 413);
  assert.equal(calls, 0);
});

test('slow body is cancelled by deadline and releases request capacity', async () => {
  let cancelled = false;
  const stream = new ReadableStream({cancel() {cancelled = true;}});
  const api = handler(service(), {bodyTimeoutMs: 8, maxRequests: 1});
  const response = await api(new Request(`${base}/api/analyze`, {method: 'POST', headers, body: stream, duplex: 'half'}));
  assert.equal(response.status, 408);
  assert.equal(cancelled, true);
  assert.equal((await api(request())).status, 200);
});

test('request deadline and user cancellation propagate to shared service consumers', async () => {
  const waits = {...service(), analyze: ({signal}) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {once: true}))};
  const api = handler(waits, {requestTimeoutMs: 8});
  assert.equal((await api(request())).status, 504);
  const controller = new AbortController();
  const cancelled = handler(waits)(request(undefined, {}, {signal: controller.signal}));
  await nextTurn(); controller.abort();
  assert.equal((await cancelled).status, 499);
});

test('rate limit ignores arbitrary user and forwarded headers, expires and never evicts live buckets', async () => {
  let now = 0;
  const api = handler(service(), {now: () => now, maxPerMinute: 2, maxBuckets: 1});
  assert.equal((await api(request(undefined, {'oai-authenticated-user-id': 'one'}))).status, 200);
  assert.equal((await api(request(undefined, {'X-Forwarded-For': '198.51.100.2'}))).status, 200);
  const limited = await api(request(undefined, {'oai-authenticated-user-id': 'three'}));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.equal(limited.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal((await api(request(undefined, {'CF-Connecting-IP': '192.0.2.2'}))).status, 503);
  now = 60000;
  assert.equal((await api(request())).status, 200);
});

test('global request concurrency is bounded and unexpected errors never expose raw details', async () => {
  let resolve, entered;
  const ready = new Promise(done => {entered = done;});
  const api = handler({...service(), analyze: () => new Promise(done => {resolve = done; entered();})}, {maxRequests: 1});
  const first = api(request()); await ready;
  assert.equal((await api(request())).status, 503);
  resolve({query: '该去哪里'}); assert.equal((await first).status, 200);
  const failure = await handler({...service(), analyze: async () => {throw Object.assign(new Error('private-upstream-detail'),
    {publicMessage: 'fake-secret-detail', code: 'UNTRUSTED'});}})(request());
  assert.equal(failure.status, 502);
  assert.equal((await failure.text()).includes('detail'), false);
});

test('health endpoints and unsupported routes/methods use safe JSON', async () => {
  const api = handler();
  assert.equal((await api(new Request(`${base}/healthz`))).status, 200);
  const health = await api(new Request(`${base}/api/health`, {headers: {Origin: origin}}));
  assert.equal((await health.json()).configured, true);
  assert.equal((await api(new Request(`${base}/not-an-api`))).status, 404);
  const method = await api(new Request(`${base}/api/analyze`));
  assert.equal(method.status, 405);
  assert.equal(method.headers.get('Allow'), 'POST, OPTIONS');
});

test('real service cannot call upstream when quota reservation fails', async () => {
  let calls = 0;
  const real = createAnalysisService({getSecret: () => 'test-only-placeholder', fetchImpl: async () => {calls++; throw new Error('not called');}});
  const response = await handler(real, {quota: null})(request());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'QUOTA_UNAVAILABLE');
  assert.equal(calls, 0);
});
