// The README's Vite, webpack and browser examples, word for word, in a project of their own, and the
// vanilla example. Others run in next-app, site-examples, site-recipe and vite-hmr.
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { build, createServer, preview } from 'vite';
import webpack, { type Configuration } from 'webpack';
import {
  installMiga,
  listFiles,
  MIGA_CODE,
  REPO_ROOT,
  readExample,
  requireFreshBuild,
  writeFiles,
} from './public-example';

const PAGE = `<!doctype html>
<meta charset="utf-8">
<div id="app"><p class="card">Checkout</p></div>
<script type="module" src="/main.ts"></script>
`;

let dir = '';

test.beforeAll(requireFreshBuild);

test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'miga-readme-')));
  installMiga(dir);
  symlinkSync(resolve(REPO_ROOT, 'node_modules/vite'), join(dir, 'node_modules/vite'));
});

test.afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const findMigaCode = (built: string): string[] =>
  listFiles(join(dir, built)).filter((file) => MIGA_CODE.test(readFileSync(file, 'utf8')));

test('the Vite example reports an edit, and adds nothing to a production build', async ({
  page,
}) => {
  writeFiles(dir, {
    'vite.config.ts': readExample('migaVitePlugin'),
    'index.html': PAGE,
    'main.ts': "import './app.css';\n",
    'app.css': '.card { padding: 8px; }\n',
  });
  const server = await createServer({
    root: dir,
    logLevel: 'silent',
    server: { port: 0, watch: { usePolling: true, interval: 40 } },
  });
  try {
    await server.listen();
    await page.goto(server.resolvedUrls?.local[0] ?? '');
    await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline);

    writeFileSync(join(dir, 'app.css'), '.card { padding: 24px; }\n', 'utf8');

    await expect
      .poll(() => page.evaluate(() => window.__MIGA__?.getLastPrompt()))
      .toContain('Padding 8px → 24px');
  } finally {
    await server.close();
  }

  await build({ root: dir, logLevel: 'silent' });

  expect(listFiles(join(dir, 'dist')).length).toBeGreaterThan(1);
  expect(findMigaCode('dist')).toEqual([]);
});

test('the webpack example adds Miga in development and nothing in production', async () => {
  writeFiles(dir, {
    'webpack.config.mjs': readExample('migaWebpackPlugin'),
    'src/index.js': "document.body.append('Checkout');\n",
  });
  const { default: config } = (await import(
    pathToFileURL(join(dir, 'webpack.config.mjs')).href
  )) as { default: Configuration };
  const run = async (mode: 'development' | 'production'): Promise<string[]> => {
    const compiler = webpack({
      ...config,
      mode,
      context: dir,
      output: { path: join(dir, mode) },
    });
    const stats = await promisify(compiler.run.bind(compiler))();
    expect(stats?.hasErrors(), stats?.toString('errors-only')).toBe(false);
    return findMigaCode(mode);
  };

  expect(config.mode).toBe('development');
  expect(await run('development')).toHaveLength(1);
  expect(await run('production')).toEqual([]);
});

test('the browser example describes a change, flags it, and leaves nothing behind', async ({
  page,
}) => {
  const example = readExample('createMiga');
  const edit = '// After DOM or CSS changes:\n';
  expect(example).toContain(edit);
  writeFiles(dir, {
    'index.html': PAGE,
    'main.ts': `${example.replace(
      edit,
      `${edit}document.querySelector('.card')?.setAttribute('style', 'padding: 24px');\n`,
    )}document.title = brief;\n`,
  });
  await build({ root: dir, logLevel: 'silent' });
  const server = await preview({ root: dir, logLevel: 'silent', preview: { port: 0 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(server.resolvedUrls?.local[0] ?? '');

    await expect(page).toHaveTitle(/^## Flagged UI changes .*p\.card.*Padding 0px → 24px/);
    await expect(page.locator('[data-miga-overlay]')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});

test('the vanilla example shows an edit, and stays quiet on noise', async ({ page }) => {
  const server = await createServer({
    root: resolve(REPO_ROOT, 'examples/vanilla'),
    cacheDir: join(dir, '.vite'),
    logLevel: 'silent',
    server: { port: 0 },
  });
  try {
    await server.listen();
    await page.goto(server.resolvedUrls?.local[0] ?? '');
    await page.getByRole('button', { name: 'Trigger noise' }).click();
    await expect(page.locator('#diff-status')).toHaveText('0 changes detected · noise ignored');

    await page.getByRole('button', { name: 'Apply change' }).click();
    await expect(page.locator('#diff-status')).toHaveText(/^\d+ changes detected · \+1 −1 /);
    await page.locator('.miga-pill .miga-btn-primary').click();
    await expect(page.locator('.miga-row', { hasText: 'quick-buy' })).toBeVisible();
  } finally {
    await server.close();
  }
});
