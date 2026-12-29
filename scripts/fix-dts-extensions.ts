// Appends explicit .js extensions to relative specifiers in emitted dist/**/*.d.ts for NodeNext.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const distDir = resolve(import.meta.dirname, '..', 'dist');
const RELATIVE_SPECIFIER_RE = /((?:from|import)\s*\(?\s*['"])(\.\.?\/[^'"]+)(['"])/g;

function walkDts(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDts(full));
    } else if (entry.name.endsWith('.d.ts')) {
      results.push(full);
    }
  }
  return results;
}

let updated = 0;
for (const file of walkDts(distDir)) {
  const before = readFileSync(file, 'utf8');
  const after = before.replace(
    RELATIVE_SPECIFIER_RE,
    (full, prefix: string, specifier: string, quote: string) => {
      if (/\.(?:js|mjs|cjs|json)$/.test(specifier)) {
        return full;
      }
      return `${prefix}${specifier}.js${quote}`;
    },
  );
  if (after !== before) {
    writeFileSync(file, after, 'utf8');
    updated += 1;
  }
}

console.log(`dts check: normalized relative .js specifiers in ${updated} declaration files`);
