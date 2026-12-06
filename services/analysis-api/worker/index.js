import {createAnalysisService} from '../lib/analysis.mjs';
import {createApiHandler} from '../lib/http.mjs';
import {boundedInteger, createQuotaLimiter} from '../lib/limits.mjs';

let activeConfig, activeDatabase, activeHandler;
function handler(env) {
  const config = JSON.stringify([env.ZHIHU_ACCESS_SECRET, env.ALLOWED_ORIGINS,
    env.ANALYSIS_IP_PER_MINUTE, env.ANALYSIS_IP_PER_DAY, env.ANALYSIS_GLOBAL_PER_DAY,
    env.REQUESTS_IP_PER_MINUTE, env.ANALYSIS_MAX_CONCURRENT]);
  if (!activeHandler || activeConfig !== config || activeDatabase !== env.RATE_LIMIT_DB) {
    activeConfig = config;
    activeDatabase = env.RATE_LIMIT_DB;
    const quota = createQuotaLimiter({db: env.RATE_LIMIT_DB,
      perMinute: boundedInteger(env.ANALYSIS_IP_PER_MINUTE, 3, 1, 20),
      perDay: boundedInteger(env.ANALYSIS_IP_PER_DAY, 20, 1, 200),
      globalPerDay: boundedInteger(env.ANALYSIS_GLOBAL_PER_DAY, 100, 1, 2000)});
    activeHandler = createApiHandler(createAnalysisService({getSecret: () => env.ZHIHU_ACCESS_SECRET,
      maxConcurrent: boundedInteger(env.ANALYSIS_MAX_CONCURRENT, 2, 1, 8)}), {
      allowedOrigins: env.ALLOWED_ORIGINS, quota, getIdentitySecret: () => env.ZHIHU_ACCESS_SECRET,
      maxPerMinute: boundedInteger(env.REQUESTS_IP_PER_MINUTE, 12, 1, 60)});
  }
  return activeHandler;
}

export default {
  fetch(request, env = {}) {
    return handler(env)(request);
  }
};
