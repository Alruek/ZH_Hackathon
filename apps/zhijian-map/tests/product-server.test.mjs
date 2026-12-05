import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApplication} from '../lib/application.mjs';
import {createProductServer} from '../server.mjs';
import {snapshotDatabase} from '../scripts/database.mjs';
import {checkHealth} from '../scripts/healthcheck.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/map.json', import.meta.url), 'utf8')).map;
const origin = 'http://127.0.0.1:4173';
const password = 'test-only-password-2026';
function mockService(overrides = {}) {
  return {health: async () => ({configured: true}), analyze: async ({query, context, signal}) => { if (signal.aborted) throw new Error('cancelled'); return {...structuredClone(fixture), query, context}; }, ...overrides};
}
function client(app, ip = 'test-client') {
  let cookie = '', csrfToken;
  return {get cookie() { return cookie; }, get csrfToken() { return csrfToken; },
    async request(route, {method = 'GET', body, csrf = true, requestOrigin = origin, cookieOverride, signal} = {}) {
      const headers = {'Content-Type': 'application/json'};
      if (cookieOverride ?? cookie) headers.Cookie = cookieOverride ?? cookie;
      if (method !== 'GET') headers.Origin = requestOrigin;
      if (csrf && csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const response = await app.fetch(new Request(origin + route, {method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal}), {ip});
      const set = response.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const raw = await response.text(), data = raw ? JSON.parse(raw) : null;
      if (data?.csrfToken) csrfToken = data.csrfToken;
      return {response, data, raw, status: response.status};
    },
    register(username = 'reader1') { return this.request('/api/auth/register', {method: 'POST', body: {username, displayName: '阅读者', password}}); },
    login(username = 'reader1', value = password) { return this.request('/api/auth/login', {method: 'POST', body: {username, password: value}}); }
  };
}
function inMemory(t, options = {}) { const app = createApplication({analysisService: mockService(), dbPath: ':memory:', ...options}); t.after(() => app.close()); return app; }

test('account management rotates sessions, exports only owned maps and deletes account data', async t => {
  const app = inMemory(t), a = client(app, 'owner'), other = client(app, 'other'), secondDevice = client(app, 'device');
  await a.register('owner'); await other.register('other'); await secondDevice.login('owner');
  const id = (await a.request('/api/analyze', {method:'POST',body:{query:'需要长期保存的研究'}})).data.record.id;
  const renamed = await a.request('/api/auth/profile',{method:'PATCH',body:{displayName:'新的称呼'}});
  assert.equal(renamed.data.user.displayName,'新的称呼');
  assert.equal((await a.request('/api/auth/profile',{method:'PATCH',csrf:false,body:{displayName:'伪造'}})).status,403);
  const exported = await a.request('/api/account/export');
  assert.equal(exported.data.format,'zhijian-account'); assert.equal(exported.data.records[0].record.id,id);
  assert.ok(!exported.raw.includes('password_record') && !exported.raw.includes(a.csrfToken) && !exported.raw.includes(password));
  assert.equal((await other.request('/api/account/export')).data.records.length,0);
  const oldCookie = a.cookie, nextPassword='new-private-password-2026';
  const changed = await a.request('/api/auth/password',{method:'POST',body:{currentPassword:password,newPassword:nextPassword}});
  assert.equal(changed.status,200);assert.notEqual(a.cookie,oldCookie);
  assert.equal((await secondDevice.request('/api/auth/me')).data.user,null);
  assert.equal((await client(app).login('owner',password)).status,401);
  assert.equal((await a.request('/api/auth/password',{method:'POST',body:{currentPassword:password,newPassword:'another-private-password'}})).status,400);
  assert.ok((await a.request('/api/auth/me')).data.user,'Incorrect current password must not log the user out.');
  assert.equal((await a.request('/api/auth/account',{method:'DELETE',body:{password:nextPassword}})).status,400);
  assert.equal((await a.request('/api/auth/account',{method:'DELETE',body:{password:nextPassword,confirm:'DELETE'}})).status,204);
  assert.equal((await a.request('/api/maps')).status,401);
  assert.equal((await client(app).login('owner',nextPassword)).status,401);
  assert.equal((await other.request('/api/auth/me')).data.user.username,'other');
});

test('archive search is literal, paginated and isolated by account', async t => {
  const app=inMemory(t),a=client(app,'search-a'),b=client(app,'search-b');await a.register('searcha');await b.register('searchb');
  for(const query of ['学习方法','学习计划','包含百分号%与_的题目']) await a.request('/api/analyze',{method:'POST',body:{query}});
  const first=(await a.request('/api/maps?q=学习&limit=1')).data;assert.equal(first.matches,2);assert.equal(first.items.length,1);assert.ok(first.nextCursor);
  const next=(await a.request('/api/maps?q=学习&limit=1&cursor='+first.nextCursor)).data;assert.equal(next.items.length,1);assert.notEqual(first.items[0].id,next.items[0].id);
  assert.equal((await a.request('/api/maps?q=%25')).data.items.length,1);
  assert.equal((await a.request('/api/maps?q=_')).data.items.length,1);
  assert.equal((await a.request('/api/maps?q='+encodeURIComponent("' OR 1=1 --"))).data.items.length,0);
  assert.equal((await b.request('/api/maps?q=学习')).data.items.length,0);
});

test('backup includes live WAL state, refuses overwrite and restore revokes old sessions', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'zhijian-backup-')), source=path.join(dir,'live.sqlite'),backup=path.join(dir,'backup.sqlite'),restored=path.join(dir,'restored.sqlite');
  let app=createApplication({analysisService:mockService(),dbPath:source});
  try{
    const c=client(app);await c.register('backupuser');const result=await c.request('/api/analyze',{method:'POST',body:{query:'WAL中的最新档案'}});
    await snapshotDatabase(source,backup);await assert.rejects(()=>snapshotDatabase(source,backup),{code:'EEXIST'});
    await snapshotDatabase(backup,restored,{revokeSessions:true});app.close();app=createApplication({analysisService:mockService(),dbPath:restored});
    const restoredClient=client(app);assert.equal((await restoredClient.request('/api/auth/me',{cookieOverride:c.cookie})).data.user,null);
    assert.equal((await restoredClient.login('backupuser')).status,200);
    assert.equal((await restoredClient.request('/api/maps/'+result.data.record.id)).data.map.query,'WAL中的最新档案');
  }finally{app.close();assert.ok(path.dirname(path.resolve(dir))===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('zhijian-backup-'));await rm(dir,{recursive:true,force:true});}
});

test('register, login and logout use private sessions and neutral login errors', async t => {
  const app = inMemory(t), c = client(app);
  assert.deepEqual((await c.request('/api/auth/me')).data, {user: null});
  const registered = await c.register(); assert.equal(registered.status, 201);
  assert.equal(registered.data.user.username, 'reader1');
  assert.match(registered.response.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  assert.ok(!registered.raw.includes(password)); assert.ok(!registered.raw.includes('password_record'));
  assert.equal((await c.request('/api/auth/me')).data.user.id, registered.data.user.id);
  const duplicate = await c.register(); assert.equal(duplicate.status, 409);
  const oldCookie = c.cookie;
  assert.equal((await c.request('/api/auth/logout', {method: 'POST'})).status, 204);
  assert.deepEqual((await client(app).request('/api/auth/me', {cookieOverride: oldCookie})).data, {user: null});
  assert.equal((await c.login('reader1', 'incorrect-password')).status, 401);
  const good = await c.login(); assert.equal(good.status, 200); assert.notEqual(c.cookie, oldCookie);
});

test('strict Origin and CSRF checks reject cross-site and forged mutations', async t => {
  const app = inMemory(t), c = client(app);
  assert.equal((await c.request('/api/auth/register', {method: 'POST', body: {username: 'reader1', password}, requestOrigin: 'https://other.example'})).status, 403);
  assert.equal((await c.register()).status, 201);
  assert.equal((await c.request('/api/analyze', {method: 'POST', body: {query: '问题'}, csrf: false})).status, 403);
  assert.equal((await c.request('/api/analyze', {method: 'POST', body: {query: '问题'}, requestOrigin: 'https://other.example'})).status, 403);
  assert.equal((await c.request('/api/auth/logout', {method: 'POST', csrf: false})).status, 403);
  assert.equal((await client(app).request('/api/analyze', {method: 'POST', body: {query: '问题'}})).status, 401);
});

test('analysis stores independent records, paginates, favorites and deletes with owner isolation', async t => {
  let time = Date.now(); const app = inMemory(t, {now: () => time}), a = client(app, 'alice'), b = client(app, 'bob');
  await a.register('alice'); await b.register('bob');
  const analyzed = await a.request('/api/analyze', {method: 'POST', body: {query: '如何选择学习方法', context: '每周八小时'}});
  assert.equal(analyzed.status, 200); const id = analyzed.data.record.id;
  assert.notEqual(id, fixture.id); assert.equal(analyzed.data.map.id, id); assert.equal(analyzed.data.map.analysisId, fixture.id);
  assert.equal(analyzed.data.map.sources[0].url, fixture.sources[0].url);
  time += 1;
  const second = await a.request('/api/analyze', {method: 'POST', body: {query: '同一缓存也需要新档案'}});
  assert.notEqual(second.data.record.id, id);
  for (const method of ['GET', 'PATCH', 'DELETE']) assert.equal((await b.request(`/api/maps/${id}`, {method, body: method === 'PATCH' ? {saved: true} : undefined})).status, 404);
  assert.equal((await a.request(`/api/maps/${id}`, {method: 'PATCH', body: {saved: true, userId: 'bob'}})).status, 400);
  const updated = await a.request(`/api/maps/${id}`, {method: 'PATCH', body: {saved: true}}); assert.equal(updated.data.record.saved, true);
  const saved = (await a.request('/api/maps?scope=saved')).data; assert.equal(saved.items.length, 1); assert.deepEqual(saved.stats, {total: 2, saved: 1});
  const page1 = (await a.request('/api/maps?limit=1')).data; assert.ok(page1.nextCursor);
  const page2 = (await a.request('/api/maps?limit=1&cursor=' + page1.nextCursor)).data; assert.equal(page2.items.length, 1); assert.notEqual(page1.items[0].id, page2.items[0].id);
  assert.equal((await a.request('/api/maps?cursor=broken')).status, 400);
  assert.equal((await a.request(`/api/maps/${id}`, {method: 'DELETE'})).status, 204);
  assert.equal((await a.request(`/api/maps/${id}`)).status, 404);
  assert.deepEqual((await b.request('/api/maps')).data.stats, {total: 0, saved: 0});
});

test('accounts, sessions, and favorites survive a real SQLite close and reopen', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'zhijian-db-test-')), dbPath = path.join(directory, 'data.sqlite');
  let app = createApplication({analysisService: mockService(), dbPath});
  try {
    const first = client(app); await first.register('persistent');
    const result = await first.request('/api/analyze', {method: 'POST', body: {query: '保存到明天'}}), id = result.data.record.id;
    await first.request(`/api/maps/${id}`, {method: 'PATCH', body: {saved: true}}); const cookie = first.cookie;
    app.close(); app = createApplication({analysisService: mockService(), dbPath});
    const next = client(app); const me = await next.request('/api/auth/me', {cookieOverride: cookie}); assert.equal(me.data.user.username, 'persistent');
    assert.equal((await next.login('persistent')).status, 200);
    const loaded = await next.request(`/api/maps/${id}`); assert.equal(loaded.data.record.saved, true); assert.equal(loaded.data.map.query, '保存到明天');
    const bytes = await readFile(dbPath); assert.ok(!bytes.includes(Buffer.from(password))); assert.ok(!bytes.includes(Buffer.from(cookie.split('=')[1])));
  } finally { app.close(); await rm(directory, {recursive: true, force: true}); }
});

test('expiration, rate limits, and upstream errors do not expose private details', async t => {
  let now = Date.now(); const app = inMemory(t, {now: () => now, sessionTtlMs: 1000, analysisService: mockService({analyze: async () => { throw new Error('PRIVATE_UPSTREAM_TOKEN'); }})}), c = client(app);
  await c.register(); const failed = await c.request('/api/analyze', {method: 'POST', body: {query: '问题'}});
  assert.equal(failed.status, 502); assert.ok(!failed.raw.includes('PRIVATE_UPSTREAM_TOKEN'));
  now += 1001; assert.deepEqual((await c.request('/api/auth/me')).data, {user: null});
  for (let i = 0; i < 5; i++) await c.request('/api/auth/register', {method: 'POST', body: {username: 'x', password}});
  assert.equal((await c.request('/api/auth/register', {method: 'POST', body: {username: 'different', password}})).status, 429);
});

test('HTTPS configuration sets host-only Secure cookies and rejects unsafe origins', async t => {
  const app = inMemory(t, {origin: 'https://knowledge.example'});
  const r = await app.fetch(new Request('https://knowledge.example/api/auth/register', {method: 'POST', headers: {Origin: 'https://knowledge.example', 'Content-Type': 'application/json'}, body: JSON.stringify({username: 'secureuser', password})}));
  assert.equal(r.status, 201); assert.match(r.headers.get('set-cookie'), /^__Host-zhijian_session=.*; Secure$/);
  assert.throws(() => createProductServer({host: '0.0.0.0', dbPath: ':memory:', analysisService: mockService()}), /APP_ORIGIN/);
});

test('container health check preserves the configured host without weakening host validation', async t => {
  const instance = createProductServer({analysisService: mockService(), dbPath: ':memory:', origin: 'https://knowledge.example', port: 0});
  await new Promise(resolve => instance.server.listen(0, '127.0.0.1', resolve));
  t.after(() => instance.close());
  const port = instance.server.address().port;
  assert.equal(await checkHealth({port, origin: 'https://knowledge.example'}), true);
  assert.equal(await checkHealth({port, origin: 'https://another.example'}), false);
  assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 403);
});

test('real HTTP adapter serves SPA routes and does not abort a completed request body', async t => {
  const instance = createProductServer({analysisService: mockService(), dbPath: ':memory:', port: 0});
  await new Promise(resolve => instance.server.listen(0, '127.0.0.1', resolve)); t.after(() => instance.close());
  const base = `http://127.0.0.1:${instance.server.address().port}`;
  for (const route of ['/login', '/home', '/explore', '/library']) assert.equal((await fetch(base + route)).status, 200);
  const registered = await fetch(base + '/api/auth/register', {method: 'POST', headers: {Origin: base, 'Content-Type': 'application/json'}, body: JSON.stringify({username: 'httpuser', password})});
  assert.equal(registered.status, 201); const {csrfToken} = await registered.json();
  const response = await fetch(base + '/api/analyze', {method: 'POST', headers: {Origin: base, 'Content-Type': 'application/json', Cookie: registered.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': csrfToken}, body: JSON.stringify({query: '真实 HTTP 分析路径'})});
  assert.equal(response.status, 200); assert.equal((await response.json()).map.query, '真实 HTTP 分析路径');
});
