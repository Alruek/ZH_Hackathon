import {createAnalysisService} from '../lib/analysis.mjs';
import {createApiHandler} from '../lib/http.mjs';

let activeSecret, activeHandler;
function handler(env) {
  if (!activeHandler || activeSecret !== env.ZHIHU_ACCESS_SECRET) {
    activeSecret = env.ZHIHU_ACCESS_SECRET;
    activeHandler = createApiHandler(createAnalysisService({getSecret: () => env.ZHIHU_ACCESS_SECRET}));
  }
  return activeHandler;
}

export default {
  fetch(request, env = {}) {
    return handler(env)(request);
  }
};
