// Real Webpack 5 + webpack-dev-server HMR E2E tests in Chromium.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import webpack from 'webpack';
import WebpackDevServer from 'webpack-dev-server';
import { migaWebpackPlugin } from '@/adapters/webpack';
import type { ExportReport, MigaDevHook } from '@/index';
import { readAsAgent } from './agent-read';
import { openWithLateFont } from './late-font';

declare global {
  interface Window {
    __MIGA__?: Readonly<MigaDevHook>;
  }
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');

function latestMtimeMs(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const mtime = entry.isDirectory() ? latestMtimeMs(full) : statSync(full).mtimeMs;
    if (mtime > newest) {
      newest = mtime;
    }
  }
  return newest;
}

test.beforeAll(() => {
  const srcMtime = latestMtimeMs(resolve(REPO_ROOT, 'src'));
  for (const rel of ['dist/index.js', 'dist/adapters/webpack.js']) {
    const target = resolve(REPO_ROOT, rel);
    if (!existsSync(target) || statSync(target).mtimeMs < srcMtime) {
      throw new Error(`Stale ${rel} (older than src/): run "pnpm run build" first.`);
    }
  }
});

interface WebpackWorkspace {
  readonly dir: string;
  readonly url: string;
  close(): Promise<void>;
}

function writeFixtureFiles(dir: string): void {
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'public'), { recursive: true });
  writeFileSync(
    join(dir, 'public/index.html'),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Miga — Webpack HMR Test</title>
  </head>
  <body>
    <main id="app"></main>
    <script defer src="/main.js"></script>
  </body>
</html>
`,
    'utf8',
  );
  writeFileSync(
    join(dir, 'src/style.css'),
    `:root {
  --ink: #141413;
}
body {
  margin: 0;
  padding: 24px;
  font-family: system-ui, sans-serif;
}
#app {
  display: grid;
  gap: 14px;
  max-width: 480px;
}
.wp-banner {
  padding: 10px 14px;
  background: #f3f1ea;
  border-radius: 8px;
}
.wp-card {
  padding: 8px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #d4d0c5;
}
.wp-cta {
  padding: 8px 14px;
  border-radius: 8px;
  border: 0;
  color: #ffffff;
  background: var(--ink);
}
`,
    'utf8',
  );
  writeFileSync(
    join(dir, 'src/unaccepted.js'),
    `export const appTitle = 'Miga — Webpack HMR Test';\n`,
    'utf8',
  );
  writeFileSync(
    join(dir, 'src/view.js'),
    `export function renderView(root) {
  const banner = document.createElement('div');
  banner.className = 'wp-banner';
  banner.dataset.migaKey = 'wp-banner';
  banner.textContent = 'Webpack live banner';

  const card = document.createElement('article');
  card.className = 'wp-card';
  card.dataset.migaKey = 'wp-card';

  const secret = document.createElement('input');
  secret.type = 'text';
  secret.value = 'demo-webpack-token-9941';

  const cta = document.createElement('button');
  cta.className = 'wp-cta';
  cta.type = 'button';
  cta.dataset.migaKey = 'wp-cta';
  cta.textContent = 'Publish';

  card.append(secret, cta);
  root.replaceChildren(banner, card);
}
`,
    'utf8',
  );
  writeFileSync(
    join(dir, 'src/main.js'),
    `import './style.css';
import { appTitle } from './unaccepted.js';
import { renderView } from './view.js';

document.title = appTitle;
const app = document.getElementById('app');
if (app !== null) {
  renderView(app);
  if (import.meta.webpackHot) {
    import.meta.webpackHot.accept('./view.js', () => {
      renderView(app);
    });
  }
}
`,
    'utf8',
  );
}

async function startWebpackWorkspace(): Promise<WebpackWorkspace> {
  // The real path, so the `ignored` prefix below matches the resolved paths Webpack watches.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'miga-webpack-hmr-')));
  writeFixtureFiles(dir);
  const compiler = webpack({
    mode: 'development',
    context: dir,
    entry: './src/main.js',
    infrastructureLogging: { level: 'none' },
    stats: 'none',
    output: {
      path: join(dir, 'dist'),
      filename: 'main.js',
      publicPath: '/',
    },
    watchOptions: {
      poll: 40,
      aggregateTimeout: 20,
      // Poll only the fixture. Webpack also watches the parent of every package.json or
      // node_modules it looked for, up to `/`; rescanning the OS temp dir (~40k entries on a busy
      // machine) every 40 ms took 130% CPU and stalled this process for up to 1.6 s at a time.
      ignored: new RegExp(`^(?!${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/)`),
    },
    resolve: {
      modules: [resolve(REPO_ROOT, 'node_modules'), 'node_modules'],
      alias: {
        'miga-ui/webpack': resolve(REPO_ROOT, 'dist/adapters/webpack.js'),
        'miga-ui$': resolve(REPO_ROOT, 'dist/index.js'),
      },
    },
    resolveLoader: {
      modules: [resolve(REPO_ROOT, 'node_modules'), 'node_modules'],
    },
    module: {
      rules: [
        {
          test: /\.css$/,
          use: ['style-loader', 'css-loader'],
        },
      ],
    },
    plugins: [
      migaWebpackPlugin({
        rootSelector: '#app',
        ignore: ['[data-clock]'],
        quietMs: 80,
        timeoutMs: 800,
      }),
    ],
  });
  const server = new WebpackDevServer(
    {
      host: '127.0.0.1',
      port: 0,
      hot: true,
      liveReload: true,
      open: false,
      static: {
        directory: join(dir, 'public'),
        watch: false,
      },
      client: {
        logging: 'none',
        overlay: false,
      },
    },
    compiler,
  );
  await server.start();
  const address = server.server?.address();
  if (address === null || address === undefined || typeof address === 'string') {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
    throw new Error('Webpack dev server failed to bind an ephemeral port');
  }
  return {
    dir,
    url: `http://127.0.0.1:${address.port}`,
    async close(): Promise<void> {
      await server.stop();
      await new Promise<void>((done) => {
        compiler.close(() => done());
      });
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  return errors;
}

test('migaWebpackPlugin detects CSS-only and JS/DOM HMR edits, redacts inputs, and handles abort full-reload', async ({
  page,
}) => {
  const workspace = await startWebpackWorkspace();
  try {
    const errors = trackErrors(page);
    await page.goto(workspace.url);
    await expect(page.locator('[data-miga-key="wp-card"]')).toBeVisible();
    await page.waitForFunction(() => window.__MIGA__ !== undefined);

    const initialHook = await page.evaluate(() => ({
      frozen: Object.isFrozen(window.__MIGA__),
      keys: window.__MIGA__ !== undefined ? Object.keys(window.__MIGA__).sort() : [],
      report: window.__MIGA__ !== undefined ? window.__MIGA__.getLastReport() : 'missing',
      prompt: window.__MIGA__ !== undefined ? window.__MIGA__.getLastPrompt() : 'missing',
    }));

    const cssPath = join(workspace.dir, 'src/style.css');
    const cssBefore = readFileSync(cssPath, 'utf8');
    writeFileSync(
      cssPath,
      cssBefore
        .replace('--ink: #141413;', '--ink: #1d4ed8;')
        .replace('padding: 8px;', 'padding: 16px;')
        .replace('gap: 14px;', 'gap: 30px;'),
      'utf8',
    );
    await page.waitForFunction(() => window.__MIGA__?.getLastReport() !== null);
    const afterCssEdit = await page.evaluate(() => {
      const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
      return {
        report: window.__MIGA__?.getLastReport() ?? null,
        prompt: window.__MIGA__?.getLastPrompt() ?? null,
        styleMarkCount: shadow?.querySelectorAll('.miga-box-style-changed').length ?? 0,
      };
    });

    const viewPath = join(workspace.dir, 'src/view.js');
    const viewBefore = readFileSync(viewPath, 'utf8');
    const viewAfter = viewBefore
      .replace(
        'card.append(secret, cta);',
        `const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.dataset.migaKey = 'wp-save';
  saveBtn.textContent = 'Save';
  card.append(secret, cta, saveBtn);`,
      )
      .replace('root.replaceChildren(banner, card);', 'root.replaceChildren(card);');
    writeFileSync(viewPath, viewAfter, 'utf8');
    await page.waitForFunction(() => {
      const report = window.__MIGA__?.getLastReport();
      return (
        report?.changes.some((change) => change.selector === 'button[data-miga-key="wp-save"]') ??
        false
      );
    });
    const afterJsEdit = await page.evaluate(() => ({
      report: window.__MIGA__?.getLastReport() ?? null,
      cumulative: window.__MIGA__?.getCumulativeReport() ?? null,
      baseline: window.__MIGA__?.getBaselineReport() ?? null,
      status: window.__MIGA__?.getStatus() ?? null,
    }));

    await page.evaluate(() => {
      window.addEventListener('beforeunload', () => {
        sessionStorage.setItem(
          'miga-wp-full-reload',
          JSON.stringify({
            report: window.__MIGA__?.getLastReport() ?? null,
            prompt: window.__MIGA__?.getLastPrompt() ?? null,
          }),
        );
      });
    });
    const unacceptedPath = join(workspace.dir, 'src/unaccepted.js');
    const reloadPromise = page.waitForEvent('load');
    writeFileSync(
      unacceptedPath,
      "export const appTitle = 'Miga — Webpack HMR Reloaded';\n",
      'utf8',
    );
    await reloadPromise;
    await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);
    const afterReload = await page.evaluate(() => {
      const raw = sessionStorage.getItem('miga-wp-full-reload');
      return {
        frozenAfterReload: Object.isFrozen(window.__MIGA__),
        reportAfterReload:
          window.__MIGA__ !== undefined ? window.__MIGA__.getLastReport() : 'missing',
        statusAfterReload: window.__MIGA__?.getStatus() ?? null,
        beforeUnload:
          raw !== null
            ? (JSON.parse(raw) as { report: ExportReport | null; prompt: string | null })
            : null,
      };
    });

    expect(initialHook).toEqual({
      frozen: true,
      keys: [
        'getBaselinePrompt',
        'getBaselineReport',
        'getCumulativePrompt',
        'getCumulativeReport',
        'getLastPrompt',
        'getLastReport',
        'getStatus',
      ],
      report: null,
      prompt: null,
    });
    expect(afterCssEdit.styleMarkCount).toBeGreaterThanOrEqual(1);
    expect(afterCssEdit.report?.comparable).toBe(true);
    expect(afterCssEdit.report?.settleReason).toBe('settled');
    expect(afterCssEdit.report?.changes).toContainEqual(
      expect.objectContaining({
        kind: 'moved',
        selector: 'article[data-miga-key="wp-card"]',
        dy: 16,
      }),
    );
    expect(afterCssEdit.report?.changes).toContainEqual(
      expect.objectContaining({
        kind: 'style-changed',
        selector: 'button[data-miga-key="wp-cta"]',
        styleDeltas: expect.arrayContaining([
          { property: 'backgroundColor', before: 'rgb(20, 20, 19)', after: 'rgb(29, 78, 216)' },
        ]),
      }),
    );
    expect(afterCssEdit.prompt).toContain('## Observed UI changes');
    expect(JSON.stringify(afterCssEdit.report)).not.toContain('demo-webpack-token-9941');
    expect(afterCssEdit.prompt).not.toContain('demo-webpack-token-9941');
    expect(afterJsEdit.report?.changes).toContainEqual(
      expect.objectContaining({
        kind: 'removed',
        selector: 'div[data-miga-key="wp-banner"]',
      }),
    );
    expect(afterJsEdit.report?.changes).toContainEqual(
      expect.objectContaining({
        kind: 'added',
        selector: 'button[data-miga-key="wp-save"]',
      }),
    );
    expect(afterJsEdit.baseline).toBeNull();
    expect(afterJsEdit.status?.hasSessionBaseline).toBe(true);
    expect(afterJsEdit.status?.hasPinnedBaseline).toBe(false);
    expect(afterJsEdit.cumulative?.comparable).toBe(true);
    expect(afterJsEdit.cumulative?.changes).toContainEqual(
      expect.objectContaining({
        kind: 'style-changed',
        selector: 'button[data-miga-key="wp-cta"]',
      }),
    );
    expect(afterJsEdit.cumulative?.changes).toContainEqual(
      expect.objectContaining({
        kind: 'added',
        selector: 'button[data-miga-key="wp-save"]',
      }),
    );
    expect(afterReload.beforeUnload?.report?.comparable).toBe(false);
    expect(afterReload.beforeUnload?.report?.settleReason).toBe('full-reload');
    expect(afterReload.beforeUnload?.report?.incomparableReason).toBe('full-reload');
    expect(afterReload.beforeUnload?.prompt).toContain('## UI diff incomplete (full-reload)');
    expect(afterReload.frozenAfterReload).toBe(true);
    expect(afterReload.reportAfterReload).toBeNull();
    expect(afterJsEdit.status?.navigationType).toBe('navigate');
    expect(afterReload.statusAfterReload?.sessionId).not.toBe(afterJsEdit.status?.sessionId);
    expect(afterReload.statusAfterReload?.navigationType).toBe('reload');
    expect(errors).toEqual([]);
  } finally {
    await workspace.close();
  }
});

test('migaWebpackPlugin injects zero bytes in Webpack production mode', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'miga-webpack-prod-'));
  try {
    writeFixtureFiles(dir);
    const compiler = webpack({
      mode: 'production',
      context: dir,
      entry: './src/main.js',
      output: {
        path: join(dir, 'dist'),
        filename: 'main.js',
      },
      resolve: {
        modules: [resolve(REPO_ROOT, 'node_modules'), 'node_modules'],
        alias: {
          'miga-ui/webpack': resolve(REPO_ROOT, 'dist/adapters/webpack.js'),
          'miga-ui$': resolve(REPO_ROOT, 'dist/index.js'),
        },
      },
      resolveLoader: {
        modules: [resolve(REPO_ROOT, 'node_modules'), 'node_modules'],
      },
      module: {
        rules: [
          {
            test: /\.css$/,
            use: ['style-loader', 'css-loader'],
          },
        ],
      },
      plugins: [migaWebpackPlugin({ rootSelector: '#app' })],
    });
    const stats = await new Promise<webpack.Stats | undefined>((resolveRun, rejectRun) => {
      compiler.run((err, runStats) => {
        if (err !== null && err !== undefined) {
          rejectRun(err);
          return;
        }
        resolveRun(runStats);
      });
    });
    await new Promise<void>((done) => {
      compiler.close(() => done());
    });
    const bundle = readFileSync(join(dir, 'dist/main.js'), 'utf8');

    expect(stats?.hasErrors()).toBe(false);
    expect(bundle).not.toContain('__MIGA__');
    expect(bundle).not.toContain('data-miga-overlay');
    expect(bundle).not.toContain('createMiga');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a web font that arrives after the page opens is not reported as a session change', async ({
  page,
}) => {
  const workspace = await startWebpackWorkspace();
  try {
    const errors = trackErrors(page);
    const letFontIn = await openWithLateFont(page, workspace.url, '#app');
    await letFontIn();

    const cssPath = join(workspace.dir, 'src/style.css');
    const css = readFileSync(cssPath, 'utf8');
    writeFileSync(cssPath, css.replace('padding: 8px;', 'padding: 16px;'), 'utf8');
    const { latest } = await readAsAgent(page, 0);

    expect(latest).toContain('Padding 8px → 16px');
    expect(await page.evaluate(() => window.__MIGA__?.getCumulativePrompt())).toBe(latest);
    expect(errors).toEqual([]);
  } finally {
    await workspace.close();
  }
});
