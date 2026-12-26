import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'site', 'demo.js');

const result = await build({
  entryPoints: [path.join(root, 'src', 'demo.ts')],
  outfile,
  bundle: true,
  format: 'iife',
  globalName: 'ctxscaleDemo',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
});

const bytes = Object.values(result.metafile?.outputs ?? {}).reduce((sum, output) => sum + output.bytes, 0);
console.log(`Built ${path.relative(root, outfile)} (${(bytes / 1024).toFixed(1)} kB).`);
