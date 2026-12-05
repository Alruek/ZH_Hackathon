import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {createAnalysisService} from './lib/analysis.mjs';
import {createApplication, validateOrigin} from './lib/application.mjs';
import {staticHeaders} from './lib/http.mjs';

const root = path.resolve(fileURLToPath(new URL('./dist/', import.meta.url)));
const types = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8'};
const spaPaths = new Set(['/', '/login', '/home', '/explore', '/library']);

export function createProductServer({analysisService, dbPath, origin, port = 4173, host = '127.0.0.1', secureCookies = false, now, sessionTtlMs} = {}) {
  const configuredOrigin = validateOrigin(origin);
  if (!configuredOrigin && !['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('APP_ORIGIN is required when listening outside loopback.');
  const app = createApplication({analysisService: analysisService || createAnalysisService({getSecret: () => process.env.ZHIHU_ACCESS_SECRET}), dbPath, origin: configuredOrigin, secureCookies, now, sessionTtlMs});
  const server = createServer(async (req, res) => {
    const requestHost = req.headers.host, actualPort = server.address()?.port || port;
    const allowed = configuredOrigin ? [new URL(configuredOrigin).host] : [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`, `[::1]:${actualPort}`];
    if (!allowed.includes(requestHost)) { res.writeHead(403); res.end('Forbidden host'); return; }
    const controller = new AbortController();
    req.on('aborted', () => controller.abort()); res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const base = configuredOrigin || `http://${requestHost}`, url = new URL(req.url, base);
      if (url.origin !== base) { res.writeHead(403); res.end('Forbidden origin'); return; }
      if (url.pathname === '/healthz' && req.method === 'GET') {
        res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
        res.end(JSON.stringify({ok: true})); return;
      }
      if (url.pathname.startsWith('/api/')) {
        let size = 0; const chunks = [];
        for await (const chunk of req) { size += chunk.length; if (size > 12288) { res.writeHead(413, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}); res.end(JSON.stringify({error: {code: 'BODY_TOO_LARGE', message: '请求内容过长。', retryable: false}})); return; } chunks.push(chunk); }
        const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
        const request = new Request(url, {method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, signal: controller.signal});
        const response = await app.fetch(request, {ip: req.socket.remoteAddress || 'unknown'});
        res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())); return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, {Allow: 'GET, HEAD'}); res.end(); return; }
      let name = decodeURIComponent(url.pathname); if (spaPaths.has(name)) name = '/index.html';
      const file = path.resolve(root, '.' + name);
      if (!file.startsWith(root + path.sep) || name.startsWith('/server/') || name.includes('/.')) { res.writeHead(403); res.end('Forbidden'); return; }
      const data = await readFile(file); res.writeHead(200, staticHeaders(types[path.extname(file)] || 'application/octet-stream', 'no-cache')); res.end(req.method === 'HEAD' ? undefined : data);
    } catch { if (!res.headersSent) { res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'}); res.end('Not found'); } else res.end(); }
  });
  server.requestTimeout = 120000;
  let closed = false;
  return {server, app, close: async () => { if (closed) return; closed = true; if (server.listening) { server.closeIdleConnections(); await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } app.close(); }};
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT || 4173), host = process.env.HOST || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
  if (process.env.NODE_ENV === 'production' && !process.env.APP_ORIGIN?.startsWith('https://')) throw new Error('Production requires APP_ORIGIN=https://your-host.');
  const product = createProductServer({port, host, dbPath: process.env.DATABASE_PATH, origin: process.env.APP_ORIGIN, secureCookies: process.env.NODE_ENV === 'production'});
  product.server.listen(port, host, () => console.log(`Local: http://${host}:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { product.close().finally(() => process.exit(0)); });
}
