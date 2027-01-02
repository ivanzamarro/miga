// The public examples, word for word, for the specs that run them.
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { USE_CASE_RECIPES, type UseCaseRecipe } from '../../site/examples';

export const REPO_ROOT = resolve(import.meta.dirname, '../..');
/** Names that only Miga's own code contains. */
export const MIGA_CODE = /__MIGA__|data-miga/;

/** The one code block of the README with this text in it. `public-examples.test.ts` looks for these calls. */
export function readExample(marker: string): string {
  const readme = readFileSync(resolve(REPO_ROOT, 'README.md'), 'utf8');
  const blocks = [...readme.matchAll(/```\w+\n([\s\S]*?)```/g)].map((block) => block[1] ?? '');
  const found = blocks.filter((block) => block.includes(marker));
  if (found[0] === undefined || found.length !== 1) {
    throw new Error(`README.md has ${found.length} examples with "${marker}", expected one`);
  }
  return found[0];
}

/** A recipe of the site. `public-examples.test.ts` looks for these calls too. */
export function findRecipe(id: string): UseCaseRecipe {
  const recipe = USE_CASE_RECIPES.find((item) => item.id === id);
  if (recipe === undefined) {
    throw new Error(`The site has no recipe "${id}"`);
  }
  return recipe;
}

export function writeFiles(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content, 'utf8');
  }
}

export function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((file) => join(dir, file))
    .filter((file) => statSync(file).isFile());
}

/** What npm would put in node_modules. */
export function installMiga(dir: string): void {
  for (const part of ['package.json', 'dist']) {
    cpSync(resolve(REPO_ROOT, part), join(dir, 'node_modules/miga-ui', part), { recursive: true });
  }
}

export function requireFreshBuild(): void {
  const newest = Math.max(
    ...listFiles(resolve(REPO_ROOT, 'src')).map((file) => statSync(file).mtimeMs),
  );
  if (statSync(resolve(REPO_ROOT, 'dist/index.js')).mtimeMs < newest) {
    throw new Error('Stale dist/ (older than src/): run "pnpm run build" first.');
  }
}
