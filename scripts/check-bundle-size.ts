// Measures built ESM output sizes and checks the core gzip budget hypothesis (15 kB).
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const BUDGETS = [
  { entry: 'dist/core/index.js', maxGzipBytes: 15 * 1024, label: '15.00 kB core budget' },
  { entry: 'dist/index.js', maxGzipBytes: 20 * 1024, label: '20.00 kB full overlay budget' },
  { entry: 'dist/adapters/vite.js', maxGzipBytes: 2 * 1024, label: '2.00 kB Vite adapter budget' },
  {
    entry: 'dist/adapters/webpack.js',
    maxGzipBytes: 2 * 1024,
    label: '2.00 kB Webpack adapter budget',
  },
] as const;

let failed = false;
for (const { entry, maxGzipBytes, label } of BUDGETS) {
  const fullPath = resolve(root, entry);
  if (!existsSync(fullPath)) {
    console.error(`size check: missing build artifact ${entry} (run pnpm run build first)`);
    failed = true;
    continue;
  }
  const raw = readFileSync(fullPath);
  const gzip = gzipSync(raw, { level: 9 });
  const rawKb = (raw.length / 1024).toFixed(2);
  const gzipKb = (gzip.length / 1024).toFixed(2);
  console.log(`size check: ${entry} -> ${rawKb} kB raw, ${gzipKb} kB gzip`);
  if (gzip.length > maxGzipBytes) {
    console.error(`size check: ${entry} gzip (${gzipKb} kB) exceeds ${label}`);
    failed = true;
  }
}

if (failed) process.exit(1);
