import {AnalysisError} from './analysis.mjs';

const QUOTA_MINUTE = 60000, QUOTA_DAY = 86400000;
const quotaError = (code, message, status, retryAfter) => Object.assign(
  new AnalysisError(code, message, status, true), {retryAfter});

export function boundedInteger(value, fallback, min, max) {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

// HMAC hides the small, enumerable IP address space. The raw address never leaves
// this request, and neither it nor question text is written to D1 or logs.
export async function hashClientAddress(address, secret = '') {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret || 'unconfigured'),
    {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, bytes.encode(`zhijian-quota-v1:${address || 'unidentified'}`));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createQuotaLimiter({db, now = Date.now, perMinute = 3, perDay = 20,
  globalPerDay = 100, maxBuckets = 5000, databaseTimeoutMs = 4000} = {}) {
  const buckets = new Map();
  let lastCleanup = -Infinity;
  async function databaseTask(task) {
    let timer;
    try {
      return await Promise.race([Promise.resolve().then(task), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Quota database timeout')), databaseTimeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
  async function reserve(identity, signal) {
    if (signal?.aborted) throw new AnalysisError('CANCELLED', '本次分析已取消。', 499);
    const time = now(), minute = Math.floor(time / QUOTA_MINUTE) * QUOTA_MINUTE,
      day = Math.floor(time / QUOTA_DAY) * QUOTA_DAY;
    const windows = [
      {key: `ip-minute:${identity}`, start: minute, end: minute + QUOTA_MINUTE, limit: perMinute},
      {key: `ip-day:${identity}`, start: day, end: day + QUOTA_DAY, limit: perDay},
      {key: 'global-day', start: day, end: day + QUOTA_DAY, limit: globalPerDay}
    ];
    if (db) {
      try {
        // D1 serializes this single statement. The SELECT gate tests every budget
        // before the atomic UPSERT, so one failed window cannot partially reserve.
        const sql = `WITH requested(bucket_key, window_start, expires_at, max_count) AS (VALUES
          (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?)), permission AS MATERIALIZED (
          SELECT NOT EXISTS (SELECT 1 FROM requested AS candidate
            JOIN rate_limit_buckets AS existing
            ON existing.bucket_key = candidate.bucket_key AND existing.window_start = candidate.window_start
            WHERE existing.request_count >= candidate.max_count) AS allowed)
          INSERT INTO rate_limit_buckets (bucket_key, window_start, expires_at, request_count)
          SELECT r.bucket_key, r.window_start, r.expires_at, 1 FROM requested AS r
          WHERE (SELECT allowed FROM permission) = 1
          ON CONFLICT(bucket_key, window_start) DO UPDATE SET
            request_count = rate_limit_buckets.request_count + 1,
            expires_at = excluded.expires_at
          RETURNING bucket_key, request_count`;
        const result = await databaseTask(() => db.prepare(sql).bind(...windows.flatMap(
          window => [window.key, window.start, window.end, window.limit])).all());
        if (result?.success === false || !Array.isArray(result?.results)) throw new Error('Invalid quota result');
        if (result.results.length === 0) throw quotaError('ANALYSIS_QUOTA', '分析额度已达到保护上限，请稍后或明天再试。', 429, 60);
        if (result.results.length !== windows.length) throw new Error('Incomplete quota reservation');
        if (time - lastCleanup >= QUOTA_MINUTE) {
          lastCleanup = time;
          // Bounded retention; a cleanup failure also fails closed. The already
          // reserved budget is deliberately not refunded after any failure.
          const cleanup = await databaseTask(() => db.prepare('DELETE FROM rate_limit_buckets WHERE expires_at <= ?').bind(time).run());
          if (cleanup?.success === false) throw new Error('Quota cleanup failed');
        }
        return;
      } catch (error) {
        if (error instanceof AnalysisError) throw error;
        throw quotaError('QUOTA_UNAVAILABLE', '分析额度保护暂不可用，请稍后重试。', 503, 60);
      }
    }
    // Conservative per-isolate fallback. Never evict a live bucket to admit a
    // rotating client; a full map denies new work until windows expire.
    for (const [key, value] of buckets) if (value.end <= time) buckets.delete(key);
    const keys = windows.map(window => `${window.key}:${window.start}`);
    const blocked = windows.find((window, index) => (buckets.get(keys[index])?.count || 0) >= window.limit);
    if (blocked) throw quotaError('ANALYSIS_QUOTA', '分析额度已达到保护上限，请稍后或明天再试。', 429,
      Math.max(1, Math.ceil((blocked.end - time) / 1000)));
    if (buckets.size + keys.filter(key => !buckets.has(key)).length > maxBuckets)
      throw quotaError('SERVICE_BUSY', '分析服务正忙，请稍后重试。', 503, 60);
    windows.forEach((window, index) => buckets.set(keys[index], {count: (buckets.get(keys[index])?.count || 0) + 1, end: window.end}));
  }
  return {reserve, mode: db ? 'durable' : 'isolate'};
}
