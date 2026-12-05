import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
await mkdir(new URL('dist/vendor/', root), { recursive: true });
for (const [from, to] of [
  ['node_modules/matter-js/build/matter.min.js', 'dist/vendor/matter.min.js'],
  ['node_modules/matter-js/LICENSE', 'dist/vendor/MATTER-LICENSE.txt'],
]) {
  await copyFile(new URL(from, root), new URL(to, root));
}
console.log(`Matter.js runtime and license copied to ${fileURLToPath(new URL('dist/vendor/', root))}`);
