// Measures built ESM output sizes (including imported local dist chunks) against gzip budgets, and
// against the sizes that the README and the site publish.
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

const ADAPTERS = ['vite own', 'next own', 'webpack own'];
const WITH_RAW = ['core gzip', 'core raw', 'index gzip', 'index raw'];
// Every size in the public texts, in the order that they appear. `raw` is before gzip, and `own`
// leaves out the files that an adapter shares with the browser library.
const PUBLISHED: Readonly<Record<string, readonly string[]>> = {
  'README.md': ['core gzip', 'index gzip', ...ADAPTERS, ...WITH_RAW, ...ADAPTERS],
  'site/index.html': ['core gzip', 'core gzip', 'index gzip', ...ADAPTERS],
  'site/examples.ts': [],
  'skills/miga/SKILL.md': [],
};
// Texts round to one decimal, and a few bytes more or less make nothing false.
const PUBLISHED_TOLERANCE_KB = 0.1;
const SIZE_RE = /((?:[\d.]+ \/ )*[\d.]+) ?kB\b/gi;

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
const measured = new Map<string, number>();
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
  const name = entry.replace(/^dist\/(?:adapters\/)?|(?:\/index)?\.js$/g, '');
  measured.set(`${name} raw`, totalRaw / 1024);
  measured.set(`${name} gzip`, totalGzip / 1024);
  measured.set(`${name} own`, ownGzip / 1024);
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

for (const [path, names] of Object.entries(PUBLISHED)) {
  const sizes = [...readFileSync(resolve(root, path), 'utf8').matchAll(SIZE_RE)].flatMap((found) =>
    (found[1] ?? '').split(' / '),
  );
  if (sizes.length !== names.length) {
    console.error(
      `size check: ${path} has ${sizes.length} sizes and PUBLISHED lists ${names.length}: ${sizes.join(', ')}`,
    );
    failed = true;
    continue;
  }
  for (const [index, name] of names.entries()) {
    const real = measured.get(name) ?? Number.NaN;
    if (!(Math.abs(Number(sizes[index]) - real) < PUBLISHED_TOLERANCE_KB)) {
      console.error(
        `size check: ${path} says ${sizes[index]} kB for "${name}", and it is ${real.toFixed(1)} kB`,
      );
      failed = true;
    }
  }
}

if (failed) process.exit(1);
