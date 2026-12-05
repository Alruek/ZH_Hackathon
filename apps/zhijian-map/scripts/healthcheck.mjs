import {get} from 'node:http';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export function checkHealth({port = Number(process.env.PORT || 4173), origin = process.env.APP_ORIGIN} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid health check port.');
  const host = origin ? new URL(origin).host : `127.0.0.1:${port}`;
  return new Promise(resolve => {
    // Native HTTP preserves Host; Node's fetch replaces it with the URL host.
    const request = get({hostname: '127.0.0.1', port, path: '/healthz', headers: {Host: host}, agent: false}, response => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.setTimeout(3000, () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { process.exitCode = await checkHealth() ? 0 : 1; }
  catch { process.exitCode = 1; }
}
