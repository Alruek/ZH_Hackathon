import { createAnalysisService } from '../lib/analysis.mjs';
import { createApiHandler, staticHeaders } from '../lib/http.mjs';
import { assets } from '../.build/assets.mjs';

let activeSecret, activeService, activeHandler;
function handler(env) {
  if (!activeHandler || activeSecret !== env.ZHIHU_ACCESS_SECRET) {
    activeSecret = env.ZHIHU_ACCESS_SECRET;
    activeService = createAnalysisService({ getSecret: () => env.ZHIHU_ACCESS_SECRET });
    activeHandler = createApiHandler(activeService);
  }
  return activeHandler;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return handler(env)(request);
    if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { return new Response('Bad path', { status: 400 }); }
    if (pathname === '/') pathname = '/index.html';
    const asset = assets[pathname];
    if (!asset) return new Response('Not found', { status: 404 });
    const bytes = Uint8Array.from(atob(asset.base64), c => c.charCodeAt(0));
    return new Response(request.method === 'HEAD' ? null : bytes, { headers: staticHeaders(asset.type, pathname === '/index.html' ? 'no-cache' : 'public, max-age=3600') });
  }
};
