import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createStore} from './store.mjs';
import {createApiHandler} from './http.mjs';
import {AppError, registrationInput, passwordInput, hashPassword, verifyPassword, randomToken, tokenHash, readCookie, csrfMatches} from './auth.mjs';

const defaultDatabase = path.resolve(fileURLToPath(new URL('../.data/zhijian.sqlite', import.meta.url)));
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra}});

export function validateOrigin(value) {
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch { throw new Error('APP_ORIGIN must be an absolute HTTPS origin (or local HTTP origin).'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash || !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
    throw new Error('APP_ORIGIN must be an absolute HTTPS origin (or local HTTP origin), without paths or credentials.');
  return url.origin;
}

export function createApplication({analysisService, dbPath = defaultDatabase, origin = null, secureCookies = false, now = Date.now, sessionTtlMs = SESSION_MS} = {}) {
  if (!analysisService?.analyze || !analysisService?.health) throw new Error('An analysis service is required.');
  const appOrigin = validateOrigin(origin), secure = secureCookies || Boolean(appOrigin?.startsWith('https:'));
  const cookieName = secure ? '__Host-zhijian_session' : 'zhijian_session';
  const store = createStore({dbPath, now}), analysisApi = createApiHandler(analysisService, {now}), rates = new Map();
  const cookie = (token, maxAge) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  function consume(key, max, period = 60000) {
    const time = now(); for (const [id, b] of rates) if (b.until <= time) rates.delete(id);
    const b = rates.get(key) || {count: 0, until: time + period};
    if (b.count >= max || (rates.size >= 2000 && !rates.has(key))) throw new AppError('RATE_LIMITED', '请求较多，请稍后再试。', 429, true);
    b.count++; rates.set(key, b);
  }
  async function input(request) {
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new AppError('INVALID_CONTENT_TYPE', '请以 JSON 提交。', 415);
    if (Number(request.headers.get('content-length')) > 12288) throw new AppError('BODY_TOO_LARGE', '请求内容过长。', 413);
    let bytes = 0; const chunks = [];
    if (!request.body) throw new AppError('INVALID_JSON', '请求内容为空。');
    const reader = request.body.getReader();
    while (true) { const {value, done} = await reader.read(); if (done) break; bytes += value.byteLength; if (bytes > 12288) { await reader.cancel(); throw new AppError('BODY_TOO_LARGE', '请求内容过长。', 413); } chunks.push(Buffer.from(value)); }
    try { const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error(); return body; }
    catch { throw new AppError('INVALID_JSON', '请求不是有效的 JSON。'); }
  }
  function requireWriteOrigin(request) {
    if (request.headers.get('origin') !== (appOrigin || new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') throw new AppError('ORIGIN_DENIED', '请从本站提交操作。', 403);
  }
  function sessionFor(request) { const token = readCookie(request, cookieName); return token ? store.getSession(tokenHash(token)) : null; }
  function requireSession(session) { if (!session) throw new AppError('AUTH_REQUIRED', '请先登录，再继续探索。', 401); return session; }
  function requireCsrf(request, session) { if (!csrfMatches(session.csrfToken, request.headers.get('x-csrf-token'))) throw new AppError('CSRF_INVALID', '登录验证已更新，请刷新页面后重试。', 403); }
  function createSession(user, request) {
    const existing = readCookie(request, cookieName); if (existing) store.deleteSession(tokenHash(existing));
    const token = randomToken(), csrfToken = randomToken();
    store.putSession({tokenHash: tokenHash(token), userId: user.id, csrfToken, expiresAt: now() + sessionTtlMs});
    return {body: {user, csrfToken}, headers: {'Set-Cookie': cookie(token, Math.floor(sessionTtlMs / 1000))}};
  }
  return {
    async fetch(request, {ip = 'local'} = {}) {
      const requestId = randomUUID();
      try {
        const url = new URL(request.url), pathname = url.pathname;
        if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) requireWriteOrigin(request);
        if (pathname === '/api/health') {
          if (request.method !== 'GET') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405);
          return json({...await analysisService.health(), provider: 'zhihu', mode: 'live', authProvider: 'local', oauthConfigured: false, requestId});
        }
        const session = sessionFor(request);
        if (pathname === '/api/auth/me') {
          if (request.method !== 'GET') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405);
          return json(session ? {user: session.user, csrfToken: session.csrfToken} : {user: null});
        }
        if (pathname === '/api/auth/register') {
          if (request.method !== 'POST') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 POST。', 405);
          consume(`register:${ip}`, 5); const data = registrationInput(await input(request));
          if (store.getUserByUsername(data.username)) throw new AppError('USERNAME_TAKEN', '这个用户名已被使用，请换一个。', 409);
          const user = store.createUser({...data, passwordRecord: await hashPassword(data.password)}), created = createSession(user, request);
          return json(created.body, 201, created.headers);
        }
        if (pathname === '/api/auth/login') {
          if (request.method !== 'POST') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 POST。', 405);
          consume(`login:${ip}`, 10); const body = await input(request), username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
          if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username) || typeof body.password !== 'string') throw new AppError('AUTH_INVALID', '用户名或密码不正确。', 401);
          try { passwordInput(body.password); } catch { throw new AppError('AUTH_INVALID', '用户名或密码不正确。', 401); }
          consume(`login-user:${username}`, 10, 15 * 60000); const row = store.getUserByUsername(username);
          if (!(await verifyPassword(body.password, row?.password_record))) throw new AppError('AUTH_INVALID', '用户名或密码不正确。', 401);
          const created = createSession(store.publicUser(row), request); return json(created.body, 200, created.headers);
        }
        if (pathname === '/api/auth/logout') {
          if (request.method !== 'POST') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 POST。', 405);
          if (session) requireCsrf(request, session);
          const token = readCookie(request, cookieName); if (token) store.deleteSession(tokenHash(token));
          return new Response(null, {status: 204, headers: {'Set-Cookie': cookie('', 0), 'Cache-Control': 'no-store'}});
        }
        if (pathname === '/api/auth/profile') {
          requireSession(session);
          if (request.method !== 'PATCH') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 PATCH。', 405);
          requireCsrf(request, session);
          const body = await input(request), name = typeof body.displayName === 'string' ? body.displayName.trim() : '';
          if (!name || Array.from(name).length > 40 || /[\u0000-\u001f\u007f]/.test(name) || Object.keys(body).some(key => key !== 'displayName')) throw new AppError('INVALID_DISPLAY_NAME', '称呼需为 1–40 个字符。');
          return json({user: store.updateProfile(session.user.id, name)});
        }
        if (pathname === '/api/auth/password' || pathname === '/api/auth/account') {
          requireSession(session);
          const deleting = pathname.endsWith('/account');
          if (request.method !== (deleting ? 'DELETE' : 'POST')) throw new AppError('METHOD_NOT_ALLOWED', '此接口不支持该操作。', 405);
          requireCsrf(request, session); consume(`sensitive:${session.user.id}`, 5, 15 * 60000);
          const body = await input(request), currentPassword = deleting ? body.password : body.currentPassword;
          passwordInput(currentPassword);
          if (deleting && body.confirm !== 'DELETE') throw new AppError('DELETE_CONFIRMATION_REQUIRED', '请先确认删除账号及全部档案。');
          if (!deleting) passwordInput(body.newPassword);
          const row = store.getUserByUsername(session.user.username);
          if (!(await verifyPassword(currentPassword, row?.password_record))) throw new AppError('PASSWORD_INCORRECT', '当前密码不正确。');
          const nextRecord = deleting ? null : await hashPassword(body.newPassword);
          requireSession(sessionFor(request));
          if (deleting) {
            store.deleteUser(session.user.id);
            return new Response(null, {status: 204, headers: {'Set-Cookie': cookie('', 0), 'Cache-Control': 'no-store'}});
          }
          store.changePassword(session.user.id, nextRecord);
          const created = createSession(session.user, request);
          return json(created.body, 200, created.headers);
        }
        if (pathname === '/api/account/export') {
          requireSession(session);
          if (request.method !== 'GET') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405);
          consume(`export:${session.user.id}`, 3);
          return json(store.exportAccount(session.user.id));
        }
        if (pathname === '/api/analyze') {
          requireSession(session); if (request.method !== 'POST') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 POST。', 405);
          requireCsrf(request, session);
          if (store.stats(session.user.id).total >= 1000) throw new AppError('MAP_STORAGE_LIMIT', '已保存 1000 份档案，请先删除不再需要的记录。', 409);
          const headers = new Headers(request.headers); headers.set('oai-authenticated-user-id', session.user.id); headers.delete('CF-Connecting-IP');
          const response = await analysisApi(new Request(request, {headers})); if (!response.ok) return response;
          const result = await response.json();
          if (request.signal.aborted) throw new AppError('CANCELLED', '本次分析已取消。', 499);
          if (!result.map || result.map.sample === true) throw new AppError('INVALID_ANALYSIS', '分析服务没有返回可保存的真实地图。', 502);
          return json({...result, ...store.saveAnalysis(session.user.id, result.map)});
        }
        if (pathname === '/api/maps') {
          requireSession(session); if (request.method !== 'GET') throw new AppError('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405);
          const scope = url.searchParams.get('scope') || 'all', limitValue = url.searchParams.get('limit') || '20', limit = Number(limitValue);
          const query = (url.searchParams.get('q') || '').trim();
          if (Array.from(query).length > 100 || /[\u0000-\u001f]/.test(query)) throw new AppError('INVALID_SEARCH', '搜索词最多 100 个字符。');
          if (!['all', 'saved'].includes(scope) || !/^\d{1,3}$/.test(limitValue) || limit < 1 || limit > 50) throw new AppError('INVALID_PAGINATION', '档案筛选或分页参数不正确。');
          let cursor = null; const value = url.searchParams.get('cursor');
          if (value) { try { if (value.length > 256 || !/^[\w-]+$/.test(value)) throw new Error(); cursor = JSON.parse(Buffer.from(value, 'base64url').toString()); if (!cursor || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(cursor.createdAt) || !/^[\da-f-]{36}$/.test(cursor.id)) throw new Error(); } catch { throw new AppError('INVALID_CURSOR', '档案分页已失效，请重新打开列表。'); } }
          return json(store.listMaps(session.user.id, {scope, limit, cursor, query}));
        }
        const match = pathname.match(/^\/api\/maps\/([a-f\d-]{36})$/);
        if (match) {
          requireSession(session); const id = match[1];
          if (request.method === 'GET') { const result = store.getMap(session.user.id, id); if (!result) throw new AppError('NOT_FOUND', '没有找到这份档案。', 404); return json(result); }
          if (request.method === 'PATCH') { requireCsrf(request, session); const body = await input(request); if (typeof body.saved !== 'boolean' || Object.keys(body).some(k => k !== 'saved')) throw new AppError('INVALID_MAP_UPDATE', '请提交有效的收藏状态。'); const result = store.updateMap(session.user.id, id, body.saved); if (!result) throw new AppError('NOT_FOUND', '没有找到这份档案。', 404); return json(result); }
          if (request.method === 'DELETE') { requireCsrf(request, session); if (!store.deleteMap(session.user.id, id)) throw new AppError('NOT_FOUND', '没有找到这份档案。', 404); return new Response(null, {status: 204, headers: {'Cache-Control': 'no-store'}}); }
          throw new AppError('METHOD_NOT_ALLOWED', '此接口不支持该操作。', 405);
        }
        throw new AppError('NOT_FOUND', '没有这个接口。', 404);
      } catch (error) {
        const known = error instanceof AppError;
        return json({error: {code: known ? error.code : 'SERVICE_UNAVAILABLE', message: known ? error.message : '服务暂时不可用，请稍后重试。', retryable: known ? error.retryable : true}, requestId}, known ? error.status : 503, error?.status === 429 ? {'Retry-After': '60'} : {});
      }
    },
    close: () => store.close()
  };
}
