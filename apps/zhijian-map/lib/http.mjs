const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra }
});
export function createApiHandler(service, { now = Date.now, maxPerMinute = 8, maxBuckets = 300 } = {}) {
  const buckets = new Map();
  return async function handleApi(request) {
    const url = new URL(request.url);
    const requestId = crypto.randomUUID();
    const error = (code, message, status, retryable = false, extra = {}) => json({ error: { code, message, retryable }, requestId }, status, extra);
    if (url.pathname === '/api/health') {
      if (request.method !== 'GET') return error('METHOD_NOT_ALLOWED', '此接口只接受 GET。', 405, false, { Allow: 'GET' });
      try { return json({ ...(await service.health()), provider: 'zhihu', mode: 'live', requestId }); }
      catch { return error('SERVICE_UNAVAILABLE', '分析服务暂时不可用。', 503, true); }
    }
    if (url.pathname !== '/api/analyze') return error('NOT_FOUND', '没有这个接口。', 404);
    if (request.method !== 'POST') return error('METHOD_NOT_ALLOWED', '分析接口只接受 POST。', 405, false, { Allow: 'POST' });
    // The production Site remains owner-private. This adds a same-origin browser boundary.
    if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return error('ORIGIN_DENIED', '请从本站发起分析。', 403);
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) return error('INVALID_CONTENT_TYPE', '请以 JSON 提交问题。', 415);
    const declaredLength = Number(request.headers.get('Content-Length') || 0);
    if (declaredLength > 12288) return error('BODY_TOO_LARGE', '问题材料过长，请缩短后重试。', 413);
    let input;
    try {
      if (!request.body) return error('INVALID_JSON', '请求内容为空。', 400);
      const reader = request.body.getReader();
      const chunks = []; let size = 0;
      while (true) {
        const { value, done } = await reader.read();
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
    const identity = request.headers.get('oai-authenticated-user-id') || request.headers.get('CF-Connecting-IP') || 'local';
    const time = now();
    for (const [key, item] of buckets) if (time - item.start > 60000) buckets.delete(key);
    const bucket = buckets.get(identity) || { start: time, count: 0 };
    if (bucket.count >= maxPerMinute) return error('LOCAL_RATE_LIMIT', '分析请求较多，请一分钟后重试。', 429, true, { 'Retry-After': '60' });
    bucket.count++; buckets.set(identity, bucket);
    if (buckets.size > maxBuckets) buckets.delete(buckets.keys().next().value);
    try {
      const map = await service.analyze({ query: input.query, context: input.context || '', signal: request.signal });
      return json({ map, cacheHit: Boolean(map.cacheHit), requestId });
    } catch (e) {
      if (request.signal.aborted || e?.name === 'AbortError') return error('CANCELLED', '本次分析已取消。', 499);
      // Never return raw upstream payloads, stack traces, credentials or model reasoning.
      if (typeof e?.publicMessage === 'string' && typeof e?.code === 'string') return error(e.code, e.publicMessage, e.status || 502, Boolean(e.retryable));
      return error('ANALYSIS_FAILED', '分析暂时失败，请稍后重试。', 502, true);
    }
  };
}

export function staticHeaders(type, cache = 'public, max-age=3600') {
  return {
    'Content-Type': type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.zhimg.com; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
  };
}
