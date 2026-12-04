const API_PATHS = new Set(['/api/analyze', '/api/health', '/healthz']);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Expose-Headers': 'Retry-After',
  'Cross-Origin-Resource-Policy': 'cross-origin'
};
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...CORS, ...extra }
});

export function createApiHandler(service, {now = Date.now, maxPerMinute = 8, maxBuckets = 300} = {}) {
  const buckets = new Map();
  return async function handleApi(request) {
    const {pathname} = new URL(request.url);
    const requestId = crypto.randomUUID();
    const error = (code, message, status, retryable = false, extra = {}) =>
      json({error: {code, message, retryable}, requestId}, status, extra);
    if (!API_PATHS.has(pathname)) return error('NOT_FOUND', '没有这个接口。', 404);
    // This is a public, noncredentialed API. Origin is not authentication.
    if (request.method === 'OPTIONS') return new Response(null, {status: 204,
      headers: {...CORS, 'Access-Control-Max-Age': '600', 'Cache-Control': 'no-store'}});
    if (pathname === '/healthz') {
      if (request.method !== 'GET') return error('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405, false, {Allow: 'GET, OPTIONS'});
      return json({ok: true, service: 'zhijian-analysis-api', requestId});
    }
    if (pathname === '/api/health') {
      if (request.method !== 'GET') return error('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405, false, {Allow: 'GET, OPTIONS'});
      try { return json({...await service.health(), provider: 'zhihu', mode: 'live', requestId}); }
      catch { return error('SERVICE_UNAVAILABLE', '分析服务暂时不可用。', 503, true); }
    }
    if (request.method !== 'POST') return error('METHOD_NOT_ALLOWED', '分析接口只接受 POST。', 405, false, {Allow: 'POST, OPTIONS'});
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || ''))
      return error('INVALID_CONTENT_TYPE', '请以 JSON 提交问题。', 415);
    if (Number(request.headers.get('Content-Length') || 0) > 12288)
      return error('BODY_TOO_LARGE', '问题材料过长，请缩短后重试。', 413);
    let input;
    try {
      if (!request.body) return error('INVALID_JSON', '请求内容为空。', 400);
      const reader = request.body.getReader(), chunks = [];
      let size = 0;
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 12288) { await reader.cancel(); return error('BODY_TOO_LARGE', '问题材料过长，请缩短后重试。', 413); }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      input = JSON.parse(new TextDecoder().decode(bytes));
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error();
    } catch { return error('INVALID_JSON', '请求不是有效的 JSON，请检查后重试。', 400); }
    // Cloudflare supplies this header. Do not use arbitrary user-id or forwarded-for headers.
    const identity = request.headers.get('CF-Connecting-IP') || 'unidentified';
    const time = now();
    for (const [key, item] of buckets) if (time - item.start >= 60000) buckets.delete(key);
    const bucket = buckets.get(identity) || {start: time, count: 0};
    if (bucket.count >= maxPerMinute) return error('LOCAL_RATE_LIMIT', '分析请求较多，请一分钟后重试。', 429, true, {'Retry-After': '60'});
    bucket.count++; buckets.set(identity, bucket);
    if (buckets.size > maxBuckets) buckets.delete(buckets.keys().next().value);
    try {
      const map = await service.analyze({query: input.query, context: input.context ?? '', signal: request.signal});
      return json({map, cacheHit: Boolean(map.cacheHit), requestId});
    } catch (e) {
      if (request.signal.aborted || e?.name === 'AbortError') return error('CANCELLED', '本次分析已取消。', 499);
      if (typeof e?.publicMessage === 'string' && typeof e?.code === 'string')
        return error(e.code, e.publicMessage, e.status || 502, Boolean(e.retryable));
      return error('ANALYSIS_FAILED', '分析暂时失败，请稍后重试。', 502, true);
    }
  };
}
