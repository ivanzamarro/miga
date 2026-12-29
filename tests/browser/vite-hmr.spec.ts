// Real Vite HMR E2E tests exercising CSS-only, JS/DOM, rapid edits, and full reloads in Chromium.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { migaVitePlugin } from '@/adapters/vite';
import type { Diff, ExportReport, MigaInstance } from '@/index';

interface MigaDevHook {
  getLastReport(): ExportReport | null;
  getLastPrompt(): string | null;
}

declare global {
  interface Window {
    __MIGA_INSTANCE__?: MigaInstance;
    __MIGA_LAST_DIFF__?: Diff;
    __MIGA__?: Readonly<MigaDevHook>;
  }
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const EXAMPLE_VITE_DIR = resolve(REPO_ROOT, 'examples/vite');

interface HmrWorkspace {
  readonly dir: string;
  readonly url: string;
  close(): Promise<void>;
}

interface HmrWorkspaceOptions {
  readonly usePlugin?: boolean;
}

async function startHmrWorkspace(options?: HmrWorkspaceOptions): Promise<HmrWorkspace> {
  const dir = mkdtempSync(join(tmpdir(), 'miga-vite-hmr-'));
  cpSync(EXAMPLE_VITE_DIR, dir, { recursive: true });
  if (options?.usePlugin === true) {
    writeFileSync(
      join(dir, 'src/main.ts'),
      `/// <reference types="vite/client" />
import './style.css';
import { renderView } from './view.ts';

const app = document.getElementById('app');
if (app !== null) {
  renderView(app);
  if (import.meta.hot !== undefined) {
    import.meta.hot.accept('./view.ts', (nextModule) => {
      if (
        nextModule !== undefined &&
        'renderView' in nextModule &&
        typeof nextModule.renderView === 'function'
      ) {
        (nextModule.renderView as (root: HTMLElement) => void)(app);
      }
    });
  }
}
`,
      'utf8',
    );
  }
  const server: ViteDevServer = await createViteServer({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    plugins:
      options?.usePlugin === true
        ? [
            migaVitePlugin({
              rootSelector: '#app',
              ignore: ['[data-clock]'],
              quietMs: 80,
              timeoutMs: 800,
            }),
          ]
        : [],
    optimizeDeps: {
      noDiscovery: true,
    },
    resolve: {
      alias: [
        {
          find: 'miga-ui/vite',
          replacement: resolve(REPO_ROOT, 'src/adapters/vite.ts'),
        },
        {
          find: 'miga-ui',
          replacement: resolve(REPO_ROOT, 'src/index.ts'),
        },
        {
          find: '@',
          replacement: resolve(REPO_ROOT, 'src'),
        },
      ],
    },
    server: {
      host: '127.0.0.1',
      port: 0,
      watch: {
        usePolling: true,
        interval: 40,
      },
      fs: {
        allow: [dir, REPO_ROOT],
      },
    },
  });
  await server.listen();
  const address = server.httpServer?.address() as AddressInfo | null;
  if (address === null || address === undefined) {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
    throw new Error('Vite HMR server failed to bind an ephemeral port');
  }
  return {
    dir,
    url: `http://127.0.0.1:${address.port}`,
    async close(): Promise<void> {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function trackErrorsAndHmrReady(page: Page): {
  readonly errors: string[];
  readonly waitForConnected: Promise<void>;
} {
  const errors: string[] = [];
  let resolveConnected: (() => void) | null = null;
  const waitForConnected = new Promise<void>((resolvePromise) => {
    resolveConnected = resolvePromise;
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
    if (message.text().includes('[vite] connected.')) {
      resolveConnected?.();
      resolveConnected = null;
    }
  });
  return { errors, waitForConnected };
}

async function openHmrApp(page: Page, url: string): Promise<string[]> {
  const { errors, waitForConnected } = trackErrorsAndHmrReady(page);
  await page.goto(url);
  await expect(page.locator('#app')).toBeVisible();
  await page.waitForFunction(() => window.__MIGA_INSTANCE__ !== undefined);
  await waitForConnected;
  return errors;
}

test('detects CSS-only HMR edit on src/style.css and renders style-changed overlay mark', async ({
  page,
}) => {
  const workspace = await startHmrWorkspace();
  try {
    const errors = await openHmrApp(page, workspace.url);
    await page.evaluate(() => {
      delete window.__MIGA_LAST_DIFF__;
    });

    const cssPath = join(workspace.dir, 'src/style.css');
    const cssBefore = readFileSync(cssPath, 'utf8');
    writeFileSync(cssPath, cssBefore.replace('padding: 8px;', 'padding: 16px;'), 'utf8');
    await page.waitForFunction(() => window.__MIGA_LAST_DIFF__ !== undefined);
    const result = await page.evaluate(() => {
      const diff = window.__MIGA_LAST_DIFF__;
      const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
      const styleMarkCount = shadow?.querySelectorAll('.miga-box-style-changed').length ?? 0;
      window.__MIGA_INSTANCE__?.dispose();
      return {
        settleReason: diff?.settleReason ?? null,
        comparable: diff?.comparable ?? false,
        styleMarkCount,
        changes:
          diff?.changes.map((change) => ({
            kind: change.kind,
            selector: change.selector,
            styleDeltas: change.styleDeltas,
          })) ?? [],
      };
    });

    expect(result.settleReason).toBe('settled');
    expect(result.comparable).toBe(true);
    expect(result.styleMarkCount).toBeGreaterThanOrEqual(1);
    expect(result.changes).toContainEqual(
      expect.objectContaining({
        kind: 'style-changed',
        selector: 'article[data-miga-key="hmr-card"]',
        styleDeltas: expect.arrayContaining([
          { property: 'paddingTop', before: '8px', after: '16px' },
        ]),
      }),
    );
    expect(errors).toEqual([]);
  } finally {
    await workspace.close();
  }
});

test('detects JS/DOM HMR edit on src/view.ts removing banner and adding a new button', async ({
  page,
}) => {
  const workspace = await startHmrWorkspace();
  try {
    const errors = await openHmrApp(page, workspace.url);
    await page.evaluate(() => {
      delete window.__MIGA_LAST_DIFF__;
    });

    const viewPath = join(workspace.dir, 'src/view.ts');
    const viewBefore = readFileSync(viewPath, 'utf8');
    const viewAfter = viewBefore
      .replace(
        'actions.append(cta);',
        `const saveBtn = createNode('button', 'hmr-cta', 'Save for later');
  saveBtn.type = 'button';
  saveBtn.dataset.migaKey = 'hmr-save';
  actions.append(cta, saveBtn);`,
      )
      .replace('root.replaceChildren(banner, card);', 'root.replaceChildren(card);');
    writeFileSync(viewPath, viewAfter, 'utf8');
    await page.waitForFunction(() => window.__MIGA_LAST_DIFF__ !== undefined);
    const result = await page.evaluate(() => {
      const diff = window.__MIGA_LAST_DIFF__;
      window.__MIGA_INSTANCE__?.dispose();
      return {
        settleReason: diff?.settleReason ?? null,
        changes:
          diff?.changes.map((change) => ({
            kind: change.kind,
            selector: change.selector,
          })) ?? [],
      };
    });

    expect(result.settleReason).toBe('settled');
    expect(result.changes).toContainEqual({
      kind: 'removed',
      selector: 'div[data-miga-key="hmr-banner"]',
    });
    expect(result.changes).toContainEqual({
      kind: 'added',
      selector: 'button[data-miga-key="hmr-save"]',
    });
    expect(errors).toEqual([]);
  } finally {
    await workspace.close();
  }
});

test('handles rapid back-to-back CSS HMR edits cleanly without crash or console errors', async ({
  page,
}) => {
  const workspace = await startHmrWorkspace();
  try {
    const errors = await openHmrApp(page, workspace.url);
    await page.evaluate(() => {
      delete window.__MIGA_LAST_DIFF__;
    });

    const cssPath = join(workspace.dir, 'src/style.css');
    const baseCss = readFileSync(cssPath, 'utf8');
    writeFileSync(cssPath, baseCss.replace('padding: 8px;', 'padding: 12px;'), 'utf8');
    writeFileSync(cssPath, baseCss.replace('padding: 8px;', 'padding: 18px;'), 'utf8');
    writeFileSync(cssPath, baseCss.replace('padding: 8px;', 'padding: 24px;'), 'utf8');
    await page.waitForFunction(() => {
      const diff = window.__MIGA_LAST_DIFF__;
      if (diff === undefined) return false;
      return diff.changes.some((change) =>
        change.styleDeltas.some(
          (delta) => delta.property === 'paddingTop' && delta.after === '24px',
        ),
      );
    });
    const result = await page.evaluate(() => {
      const diff = window.__MIGA_LAST_DIFF__;
      const card = document.querySelector<HTMLElement>('[data-miga-key="hmr-card"]');
      const finalPaddingTop = card !== null ? getComputedStyle(card).paddingTop : '';
      window.__MIGA_INSTANCE__?.dispose();
      return {
        settleReason: diff?.settleReason ?? null,
        comparable: diff?.comparable ?? false,
        finalPaddingTop,
      };
    });

    expect(result).toEqual({
      settleReason: 'settled',
      comparable: true,
      finalPaddingTop: '24px',
    });
    expect(errors).toEqual([]);
  } finally {
    await workspace.close();
  }
});

test('handles full reload on index.html edit cleanly with full-reload settle metadata and zero errors', async ({
  page,
}) => {
  const workspace = await startHmrWorkspace();
  try {
    const errors = await openHmrApp(page, workspace.url);
    await page.evaluate(() => {
      let currentDiff: Diff | undefined;
      Object.defineProperty(window, '__MIGA_LAST_DIFF__', {
        configurable: true,
        get: () => currentDiff,
        set: (value: Diff | undefined) => {
          currentDiff = value;
          if (value !== undefined) {
            sessionStorage.setItem(
              'miga-last-diff-meta',
              JSON.stringify({
                settleReason: value.settleReason,
                comparable: value.comparable,
                incomparableReason: value.incomparableReason,
              }),
            );
          }
        },
      });
    });

    const htmlPath = join(workspace.dir, 'index.html');
    const htmlBefore = readFileSync(htmlPath, 'utf8');
    const reloadPromise = page.waitForEvent('load');
    writeFileSync(
      htmlPath,
      htmlBefore.replace('Miga — Vite HMR Example', 'Miga — Vite HMR Reloaded'),
      'utf8',
    );
    await reloadPromise;
    await page.waitForFunction(() => window.__MIGA_INSTANCE__ !== undefined);
    const result = await page.evaluate(() => {
      const raw = sessionStorage.getItem('miga-last-diff-meta');
      const parsed = raw !== null ? (JSON.parse(raw) as Record<string, unknown>) : null;
      window.__MIGA_INSTANCE__?.dispose();
      return {
        title: document.title,
        fullReloadMeta: parsed,
      };
    });

    expect(result.title).toBe('Miga — Vite HMR Reloaded');
    expect(result.fullReloadMeta).toEqual({
      settleReason: 'full-reload',
      comparable: false,
      incomparableReason: 'full-reload',
    });
    expect(errors).toEqual([]);
  } finally {
    await workspace.close();
  }
});

test('migaVitePlugin exposes frozen read-only globalThis.__MIGA__ hook across shared-CSS edits and full reload', async ({
  page,
}) => {
  const workspace = await startHmrWorkspace({ usePlugin: true });
  try {
    const { errors, waitForConnected } = trackErrorsAndHmrReady(page);
    await page.goto(workspace.url);
    await expect(page.locator('#app')).toBeVisible();
    await page.waitForFunction(() => window.__MIGA__ !== undefined);
    await waitForConnected;

    const initialHook = await page.evaluate(() => ({
      frozen: Object.isFrozen(window.__MIGA__),
      keys: window.__MIGA__ !== undefined ? Object.keys(window.__MIGA__).sort() : [],
      report: window.__MIGA__ !== undefined ? window.__MIGA__.getLastReport() : 'missing',
      prompt: window.__MIGA__ !== undefined ? window.__MIGA__.getLastPrompt() : 'missing',
    }));
    const cssPath = join(workspace.dir, 'src/style.css');
    const cssBefore = readFileSync(cssPath, 'utf8');
    const cssAfter = cssBefore
      .replace('--ink: #141413;', '--ink: #1d4ed8;')
      .replace('gap: 14px;', 'gap: 32px;');
    writeFileSync(cssPath, cssAfter, 'utf8');
    await page.waitForFunction(() => window.__MIGA__?.getLastReport() !== null);
    const afterCssEdit = await page.evaluate(() => ({
      report: window.__MIGA__?.getLastReport() ?? null,
      prompt: window.__MIGA__?.getLastPrompt() ?? null,
    }));
    await page.evaluate(() => {
      window.addEventListener('beforeunload', () => {
        sessionStorage.setItem(
          'miga-plugin-full-reload',
          JSON.stringify({
            report: window.__MIGA__?.getLastReport() ?? null,
            prompt: window.__MIGA__?.getLastPrompt() ?? null,
          }),
        );
      });
    });
    const htmlPath = join(workspace.dir, 'index.html');
    const htmlBefore = readFileSync(htmlPath, 'utf8');
    const reloadPromise = page.waitForEvent('load');
    writeFileSync(
      htmlPath,
      htmlBefore.replace('Miga — Vite HMR Example', 'Miga — Vite Plugin Reloaded'),
      'utf8',
    );
    await reloadPromise;
    await page.waitForFunction(() => window.__MIGA__ !== undefined);
    const afterReload = await page.evaluate(() => {
      const raw = sessionStorage.getItem('miga-plugin-full-reload');
      const parsed =
        raw !== null
          ? (JSON.parse(raw) as { report: ExportReport | null; prompt: string | null })
          : null;
      return {
        frozenAfterReload: Object.isFrozen(window.__MIGA__),
        reportAfterReload:
          window.__MIGA__ !== undefined ? window.__MIGA__.getLastReport() : 'missing',
        beforeUnload: parsed,
      };
    });

    expect(initialHook).toEqual({
      frozen: true,
      keys: ['getLastPrompt', 'getLastReport'],
      report: null,
      prompt: null,
    });
    expect(afterCssEdit.report?.comparable).toBe(true);
    expect(afterCssEdit.report?.settleReason).toBe('settled');
    expect(afterCssEdit.report?.changes).toContainEqual(
      expect.objectContaining({
        kind: 'moved',
        selector: 'article[data-miga-key="hmr-card"]',
        dy: 18,
      }),
    );
    expect(afterCssEdit.report?.changes).toContainEqual(
      expect.objectContaining({
        kind: 'style-changed',
        selector: 'button[data-miga-key="hmr-cta"]',
        styleDeltas: expect.arrayContaining([
          { property: 'backgroundColor', before: 'rgb(20, 20, 19)', after: 'rgb(29, 78, 216)' },
        ]),
      }),
    );
    expect(afterCssEdit.prompt).toContain('## Observed UI changes');
    expect(afterCssEdit.prompt).toContain('hmr-card');
    expect(afterCssEdit.prompt).toContain('hmr-cta');
    expect(JSON.stringify(afterCssEdit.report)).not.toContain('demo-hmr-token-8821');
    expect(afterCssEdit.prompt).not.toContain('demo-hmr-token-8821');
    expect(afterReload.beforeUnload?.report?.comparable).toBe(false);
    expect(afterReload.beforeUnload?.report?.settleReason).toBe('full-reload');
    expect(afterReload.beforeUnload?.report?.incomparableReason).toBe('full-reload');
    expect(afterReload.beforeUnload?.prompt).toContain('## UI diff incomplete (full-reload)');
    expect(afterReload.frozenAfterReload).toBe(true);
    expect(afterReload.reportAfterReload).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    await workspace.close();
  }
});
