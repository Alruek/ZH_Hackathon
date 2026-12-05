import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const files = ['server.mjs'];
async function collect(relative) {
  for (const entry of await readdir(new URL(relative, root), { withFileTypes: true })) {
    if (['vendor', 'server', '.openai'].includes(entry.name)) continue;
    const path = `${relative}${entry.name}`;
    if (entry.isDirectory()) await collect(`${path}/`);
    else if (/\.(m?js)$/.test(entry.name)) files.push(path);
  }
}
await collect('dist/');
await collect('lib/');
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', fileURLToPath(new URL(file, root))], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || `Syntax check failed: ${file}\n`);
    process.exit(result.status || 1);
  }
}
console.log(`Syntax checks passed (${files.length} files).`);
