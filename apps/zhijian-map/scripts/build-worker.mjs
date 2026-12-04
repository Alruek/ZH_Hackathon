import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const publicRoot = path.join(root, 'dist');
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const assets = {};
async function collect(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'server') continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await collect(file);
    else {
      const bytes = await readFile(file);
      if (bytes.length > 5 * 1024 * 1024) throw new Error(`Asset exceeds 5 MB: ${entry.name}`);
      assets['/' + path.relative(publicRoot, file).replaceAll('\\', '/')] = { type: mime[path.extname(file)] || 'application/octet-stream', base64: bytes.toString('base64') };
    }
  }
}
await collect(publicRoot);
await mkdir(path.join(root, '.build'), { recursive: true });
await writeFile(path.join(root, '.build/assets.mjs'), `export const assets = ${JSON.stringify(assets)};\n`);
await mkdir(path.join(publicRoot, 'server'), { recursive: true });
await build({ entryPoints: [path.join(root, 'worker/index.js')], outfile: path.join(publicRoot, 'server/index.js'), bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, legalComments: 'eof' });
// Ordinary builds do not require a private hosting identity.
let hostingBytes;
try { hostingBytes = await readFile(path.join(root, '.openai/hosting.json')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
if (hostingBytes !== undefined) {
  await mkdir(path.join(publicRoot, '.openai'), { recursive: true });
  await writeFile(path.join(publicRoot, '.openai/hosting.json'), hostingBytes);
}
console.log(`Worker built with ${Object.keys(assets).length} local assets. No runtime secret is bundled.`);
