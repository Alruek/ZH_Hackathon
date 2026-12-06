import {AnalysisError} from './analysis.mjs';
import {hashClientAddress} from './limits.mjs';

const API_PATHS = new Set(['/api/analyze', '/api/health', '/healthz']);
const HTTP_BODY_LIMIT = 12288;

export function parseAllowedOrigins(value) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const origins = new Set();
  for (const candidate of values) {
    const origin = String(candidate).trim();
    if (!origin) continue;
    try {
      const url = new URL(origin);
      if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password) return new Set();
      origins.add(origin);
    } catch { return new Set(); }
  }
  return origins;
}

async function readApiBody(request, signal, timeoutMs) {
  if (!request.body) throw new AnalysisError('INVALID_JSON', '请求内容为空。', 400);
  const reader = request.body.getReader(), chunks = [];
  let size = 0, timer, abortListener;
  const interrupted = new Promise((_, reject) => {
    abortListener = () => reject(new AnalysisError('CANCELLED', '本次分析已取消。', 499));
    signal.addEventListener('abort', abortListener, {once: true});
    timer = setTimeout(() => reject(new AnalysisError('BODY_TIMEOUT', '提交问题超时，请重新发送。', 408, true)), timeoutMs);
  });
  try {
    if (signal.aborted) throw new AnalysisError('CANCELLED', '本次分析已取消。', 499);
    const read = async () => {
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > HTTP_BODY_LIMIT) throw new AnalysisError('BODY_TOO_LARGE', '问题材料过长，请缩短后重试。', 413);
        chunks.push(value);
      }
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      let input;
      try { input = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
      catch { throw new AnalysisError('INVALID_JSON', '请求不是有效的 JSON，请检查后重试。', 400); }
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['query', 'context'].includes(key)))
        throw new AnalysisError('INVALID_INPUT', '请仅提交问题和个人处境。', 400);
      if (typeof input.query !== 'string' || Array.from(input.query.replace(/\s+/g, ' ').trim()).length < 2 || Array.from(input.query).length > 160)
        throw new AnalysisError('INVALID_QUERY', '请输入 2—160 字的问题。', 400);
      if (input.context !== undefined && (typeof input.context !== 'string' || Array.from(input.context).length > 800))
        throw new AnalysisError('INVALID_CONTEXT', '个人处境须为文本，最多填写 800 字。', 400);
      return input;
    };
    return await Promise.race([read(), interrupted]);
  } catch (error) {
    // A hostile stream's cancellation promise can itself hang; do not await it.
    reader.cancel().catch(() => {});
    if (error instanceof AnalysisError) throw error;
    throw new AnalysisError('INVALID_JSON', '请求不是有效的 JSON，请检查后重试。', 400);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abortListener);
  }
}

export function createApiHandler(service, {now = Date.now, allowedOrigins, quota,
  getIdentitySecret = () => '', maxPerMinute = 12, maxBuckets = 1000, maxRequests = 16,
  bodyTimeoutMs = 5000, requestTimeoutMs = 85000} = {}) {
  const origins = parseAllowedOrigins(allowedOrigins), buckets = new Map();
  let activeRequests = 0;
  return async function handleApi(request) {
    const {pathname} = new URL(request.url), id = crypto.randomUUID();
    const origin = request.headers.get('Origin'), originAllowed = origin && origins.has(origin);
    const cors = originAllowed ? {'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Expose-Headers': 'Retry-After', 'Access-Control-Max-Age': '600'} : {};
    const respond = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
      status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', Vary: 'Origin', ...cors, ...extra}
    });
    const error = (code, message, status, retryable = false, extra = {}) =>
      respond({error: {code, message, retryable}, requestId: id}, status, extra);
    if (!API_PATHS.has(pathname)) return error('NOT_FOUND', '没有这个接口。', 404);
    if (origin && !originAllowed) return error('ORIGIN_NOT_ALLOWED', '此页面尚未获准使用分析接口。', 403);
    if (request.method === 'OPTIONS') {
      if (!originAllowed) return error('ORIGIN_NOT_ALLOWED', '请从项目页面发起请求。', 403);
      const expected = pathname === '/api/analyze' ? 'POST' : 'GET';
      const headers = (request.headers.get('Access-Control-Request-Headers') || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
      if (request.headers.get('Access-Control-Request-Method') !== expected || headers.some(value => value !== 'content-type'))
        return error('PREFLIGHT_NOT_ALLOWED', '此跨域请求方式不受支持。', 403);
      return new Response(null, {status: 204, headers: {...cors, Vary: 'Origin', 'Cache-Control': 'no-store'}});
    }
    if (pathname === '/healthz') {
      if (request.method !== 'GET') return error('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405, false, {Allow: 'GET, OPTIONS'});
      return respond({ok: true, service: 'zhijian-analysis-api', requestId: id});
    }
    if (pathname === '/api/health') {
      if (request.method !== 'GET') return error('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405, false, {Allow: 'GET, OPTIONS'});
      try {
        const health = await service.health();
        return respond({...health, configured: Boolean(health.configured && origins.size), provider: 'zhihu', mode: 'live',
          quotaMode: quota?.mode || 'unavailable', requestId: id});
      } catch { return error('SERVICE_UNAVAILABLE', '分析服务暂时不可用。', 503, true); }
    }
    if (request.method !== 'POST') return error('METHOD_NOT_ALLOWED', '分析接口只接受 POST。', 405, false, {Allow: 'POST, OPTIONS'});
    if (!origins.size) return error('ORIGIN_NOT_CONFIGURED', '服务端尚未配置项目访问地址。', 503);
    if (!originAllowed) return error('ORIGIN_NOT_ALLOWED', '请从项目页面发起请求。', 403);
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || ''))
      return error('INVALID_CONTENT_TYPE', '请以 JSON 提交问题。', 415);
    const declaredLength = request.headers.get('Content-Length');
    if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > HTTP_BODY_LIMIT))
      return error('BODY_TOO_LARGE', '问题材料过长，请缩短后重试。', 413);
    if (request.signal.aborted) return error('CANCELLED', '本次分析已取消。', 499);
    if (activeRequests >= maxRequests) return error('SERVICE_BUSY', '当前请求较多，请稍后重试。', 503, true, {'Retry-After': '5'});
    activeRequests++;
    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort();
    request.signal.addEventListener('abort', abort, {once: true});
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, requestTimeoutMs);
    try {
      // Only Worker-supplied CF-Connecting-IP is used. Origin and client user-id
      // headers are not authentication. Missing platform IPs share one bucket.
      const identity = await hashClientAddress(request.headers.get('CF-Connecting-IP') || 'unidentified', await getIdentitySecret());
      const time = now(), minute = Math.floor(time / 60000) * 60000;
      for (const [key, item] of buckets) if (item.start !== minute) buckets.delete(key);
      const bucket = buckets.get(identity);
      if ((bucket?.count || 0) >= maxPerMinute)
        return error('LOCAL_RATE_LIMIT', '提交请求较多，请一分钟后重试。', 429, true, {'Retry-After': String(Math.max(1, Math.ceil((minute + 60000 - time) / 1000)))});
      if (!bucket && buckets.size >= maxBuckets) return error('SERVICE_BUSY', '当前请求较多，请稍后重试。', 503, true, {'Retry-After': '60'});
      buckets.set(identity, {start: minute, count: (bucket?.count || 0) + 1});
      const input = await readApiBody(request, controller.signal, bodyTimeoutMs);
      const reserve = async signal => {
        if (!quota) throw new AnalysisError('QUOTA_UNAVAILABLE', '分析额度保护暂不可用，请稍后重试。', 503, true);
        await quota.reserve(identity, signal);
      };
      const map = await service.analyze({query: input.query, context: input.context ?? '', signal: controller.signal, reserve});
      if (controller.signal.aborted) throw new AnalysisError('CANCELLED', '本次分析已取消。', 499);
      return respond({map, cacheHit: Boolean(map.cacheHit), requestId: id});
    } catch (caught) {
      if (timedOut) return error('REQUEST_TIMEOUT', '本次分析超时，请稍后重试。', 504, true);
      if (request.signal.aborted || caught?.name === 'AbortError') return error('CANCELLED', '本次分析已取消。', 499);
      if (caught instanceof AnalysisError) return error(caught.code, caught.publicMessage, caught.status, caught.retryable,
        caught.retryAfter ? {'Retry-After': String(caught.retryAfter)} : {});
      return error('ANALYSIS_FAILED', '分析暂时失败，请稍后重试。', 502, true);
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener('abort', abort);
      activeRequests--;
    }
  };
}
