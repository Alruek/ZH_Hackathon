import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApiHandler } from '../lib/http.mjs';
const service = { health: async () => ({ configured: true }), analyze: async ({ query }) => ({ id: 'real', title: query, nodes: [], cacheHit: false }) };
const req = (body, headers = {}) => new Request('https://example.test/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
test('health returns capability state without credentials', async () => {
  const r = await createApiHandler(service)(new Request('https://example.test/api/health'));
  const j = await r.json(); assert.equal(j.configured, true); assert.equal(j.provider, 'zhihu'); assert.equal(j.secret, undefined);
});
test('same-origin JSON analysis and error boundaries', async () => {
  const h = createApiHandler(service);
  assert.equal((await h(req({ query: '问题' }, { Origin: 'https://other.test' }))).status, 403);
  assert.equal((await h(new Request('https://example.test/api/analyze'))).status, 405);
  const r = await h(req({ query: '问题' }, { Origin: 'https://example.test' })); assert.equal((await r.json()).map.title, '问题');
});
test('oversized bodies and non-JSON are rejected before analysis', async () => {
  const h = createApiHandler(service);
  assert.equal((await h(req({ query: 'x'.repeat(13000) }))).status, 413);
  assert.equal((await h(new Request('https://example.test/api/analyze', { method: 'POST', body: '{}' }))).status, 415);
});
test('bounded rate limit expires and unexpected exceptions stay private', async () => {
  let time = 1000; const h = createApiHandler(service, { now: () => time, maxPerMinute: 1 });
  assert.equal((await h(req({ query: 'q' }))).status, 200);
  assert.equal((await h(req({ query: 'q' }))).status, 429);
  time += 61000; assert.equal((await h(req({ query: 'q' }))).status, 200);
  const bad = createApiHandler({ ...service, analyze: async () => { throw new Error('PRIVATE_SECRET'); } });
  const r = await bad(req({ query: 'q' })); assert.equal(r.status, 502); assert.ok(!(await r.text()).includes('PRIVATE_SECRET'));
});
