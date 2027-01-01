// Measures built ESM output sizes (including imported local dist chunks) against gzip budgets.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const LOCAL_IMPORT_RE = /(?:import|export)\s*(?:[^;'"]*?from\s*)?["'](\.[^"']+\.js)["']/g;

const BUDGETS = [
  { entry: 'dist/core/index.js', maxGzipBytes: 15 * 1024, label: '15.00 kB core total budget' },
  {
    entry: 'dist/index.js',
    maxGzipBytes: 36 * 1024,
    label: '36.00 kB full browser total budget',
  },
  { entry: 'dist/adapters/vite.js', maxGzipBytes: 2 * 1024, label: '2.00 kB Vite adapter budget' },
  {
    entry: 'dist/adapters/webpack.js',
    maxGzipBytes: 2 * 1024,
    label: '2.00 kB Webpack adapter budget',
  },
  {
    entry: 'dist/adapters/next.js',
    maxGzipBytes: 40 * 1024,
    maxOwnGzipBytes: 3 * 1024,
    label: '40.00 kB Next.js adapter total budget (<= 3.00 kB own adapter)',
  },
] as const;

function collectReachableFiles(entryFullPath: string): string[] {
  const visited = new Set<string>();
  const queue = [entryFullPath];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || visited.has(current) || !existsSync(current)) {
      continue;
    }
    visited.add(current);
    const source = readFileSync(current, 'utf8');
    for (const match of source.matchAll(LOCAL_IMPORT_RE)) {
      const specifier = match[1];
      if (specifier !== undefined) {
        queue.push(resolve(dirname(current), specifier));
      }
    }
  }
  return [...visited];
}

let failed = false;
for (const budget of BUDGETS) {
  const { entry, maxGzipBytes, label } = budget;
  const maxOwnGzipBytes = 'maxOwnGzipBytes' in budget ? budget.maxOwnGzipBytes : undefined;
  const fullPath = resolve(root, entry);
  if (!existsSync(fullPath)) {
    console.error(`size check: missing build artifact ${entry} (run pnpm run build first)`);
    failed = true;
    continue;
  }
  const files = collectReachableFiles(fullPath);
  let totalRaw = 0;
  let totalGzip = 0;
  let ownGzip = 0;
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    if (file === undefined) {
      continue;
    }
    const raw = readFileSync(file);
    const gz = gzipSync(raw, { level: 9 }).length;
    if (index === 0) {
      ownGzip = gz;
    }
    totalRaw += raw.length;
    totalGzip += gz;
  }
  const rawKb = (totalRaw / 1024).toFixed(2);
  const gzipKb = (totalGzip / 1024).toFixed(2);
  const ownKb = (ownGzip / 1024).toFixed(2);
  const chunkNote =
    files.length > 1
      ? ` (own ${ownKb} kB; includes ${files
          .slice(1)
          .map((file) => relative(root, file))
          .join(', ')})`
      : '';
  console.log(`size check: ${entry} -> ${rawKb} kB raw, ${gzipKb} kB gzip${chunkNote}`);
  if (totalGzip > maxGzipBytes) {
    console.error(`size check: ${entry} gzip (${gzipKb} kB) exceeds ${label}`);
    failed = true;
  }
  if (maxOwnGzipBytes !== undefined && ownGzip > maxOwnGzipBytes) {
    console.error(
      `size check: ${entry} own gzip (${ownKb} kB) exceeds ${(maxOwnGzipBytes / 1024).toFixed(2)} kB`,
    );
    failed = true;
  }
}

if (failed) process.exit(1);
