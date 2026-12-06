import {readFile, mkdir, writeFile, copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceFiles = ['lib/analysis.mjs', 'lib/limits.mjs', 'lib/http.mjs', 'worker/index.js'];
const sections = [];
for (const file of sourceFiles) {
  let source = await readFile(resolve(root, file), 'utf8');
  if (file === 'lib/limits.mjs' || file === 'lib/http.mjs') {
    source = source.replace(/^import \{AnalysisError\} from '\.\/analysis\.mjs';\r?\n/m, '')
      .replace(/^import \{hashClientAddress\} from '\.\/limits\.mjs';\r?\n/m, '');
  }
  if (file === 'worker/index.js') {
    source = source.replace(/^import \{createAnalysisService\} from '\.\.\/lib\/analysis\.mjs';\r?\n/m, '')
      .replace(/^import \{createApiHandler\} from '\.\.\/lib\/http\.mjs';\r?\n/m, '')
      .replace(/^import \{boundedInteger, createQuotaLimiter\} from '\.\.\/lib\/limits\.mjs';\r?\n/m, '');
  }
  if (/^import\s/m.test(source)) throw new Error(`Unexpected import in ${file}; update build explicitly.`);
  sections.push(`// ${file}\n${source}`);
}
await mkdir(resolve(root, 'dist/server'), {recursive: true});
await writeFile(resolve(root, 'dist/server/index.js'), sections.join('\n\n'), 'utf8');
// Platform identity is optional local configuration, never part of public source.
let hostingText;
try { hostingText = await readFile(resolve(root, '.openai/hosting.json'), 'utf8'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
if (hostingText !== undefined) {
  const hosting = JSON.parse(hostingText);
  if (!hosting.project_id || hosting.static) throw new Error('Expected a registered Worker Site without static.directory.');
  await mkdir(resolve(root, 'dist/.openai'), {recursive: true});
  await copyFile(resolve(root, '.openai/hosting.json'), resolve(root, 'dist/.openai/hosting.json'));
}
console.log('Built API-only Worker ESM; runtime credentials are not embedded.');
