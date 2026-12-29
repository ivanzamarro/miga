// Browser E2E test proving Miga diffs a real React 19 tree without depending on React.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createServer as createViteServer, type ViteDevServer } from 'vite';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

const REACT_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Miga React 19 Compatibility Fixture</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; font-family: system-ui, sans-serif; }
      #root { padding: 16px; }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/main.ts"></script>
  </body>
</html>`;

const REACT_MAIN_TS = `import { createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createMiga } from 'miga-ui';

function DemoApp() {
  const [updated, setUpdated] = useState(false);

  return createElement(
    'main',
    { id: 'react-app', style: { position: 'relative', minHeight: '320px' } },
    createElement(
      'button',
      {
        id: 'trigger-react-update',
        type: 'button',
        onClick: () => setUpdated(true),
        style: { position: 'absolute', left: '16px', top: '16px', width: '160px', height: '36px' },
      },
      'Apply React update',
    ),
    createElement(
      'article',
      {
        'data-miga-key': 'react-card',
        style: {
          position: 'absolute',
          left: '16px',
          top: '72px',
          width: '240px',
          height: '80px',
          padding: updated ? '16px' : '8px',
          backgroundColor: '#f8fafc',
        },
      },
      'Pricing card',
    ),
    !updated
      ? createElement(
          'div',
          {
            'data-miga-key': 'react-banner',
            style: { position: 'absolute', left: '16px', top: '172px', width: '240px', height: '40px' },
          },
          'Legacy banner',
        )
      : null,
    updated
      ? createElement(
          'div',
          {
            'data-miga-key': 'react-added-item',
            style: { position: 'absolute', left: '16px', top: '228px', width: '240px', height: '40px' },
          },
          'New React item',
        )
      : null,
  );
}

const mountNode = document.getElementById('root');
if (mountNode === null) {
  throw new Error('Missing #root element');
}
createRoot(mountNode).render(createElement(DemoApp));
(window as unknown as { __createMiga?: typeof createMiga }).__createMiga = createMiga;
`;

let tempDir = '';
let viteServer: ViteDevServer | null = null;
let serverUrl = '';

test.beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'miga-react-compat-'));
  writeFileSync(join(tempDir, 'index.html'), REACT_INDEX_HTML, 'utf8');
  writeFileSync(join(tempDir, 'main.ts'), REACT_MAIN_TS, 'utf8');
  viteServer = await createViteServer({
    configFile: false,
    root: tempDir,
    logLevel: 'silent',
    resolve: {
      alias: {
        '@': resolve(REPO_ROOT, 'src'),
        'miga-ui': resolve(REPO_ROOT, 'src/index.ts'),
        'react-dom/client': resolve(REPO_ROOT, 'node_modules/react-dom/client.js'),
        'react-dom': resolve(REPO_ROOT, 'node_modules/react-dom/index.js'),
        react: resolve(REPO_ROOT, 'node_modules/react/index.js'),
      },
    },
    optimizeDeps: {
      include: ['react', 'react-dom/client'],
    },
    server: {
      host: '127.0.0.1',
      port: 0,
      fs: {
        allow: [tempDir, REPO_ROOT],
      },
    },
  });
  await viteServer.listen();
  const address = viteServer.httpServer?.address() as AddressInfo | null;
  if (address === null || address === undefined) {
    throw new Error('Vite server failed to bind an ephemeral port');
  }
  serverUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  if (viteServer !== null) {
    await viteServer.close();
    viteServer = null;
  }
  if (tempDir.length > 0) {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('captures added item, removed banner, and inline padding delta across a React 19 state update', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  await page.goto(serverUrl);
  await expect(page.locator('#trigger-react-update')).toBeVisible();
  await expect(page.locator('[data-miga-key="react-banner"]')).toBeVisible();
  await page.evaluate(() => {
    const factory = (
      window as unknown as {
        __createMiga: (options?: { root?: Element | null }) => {
          capture(): unknown;
          compare(before: unknown, after: unknown): unknown;
          show(diff: unknown): void;
          dispose(): void;
        };
      }
    ).__createMiga;
    const root = document.getElementById('react-app');
    const miga = factory({ root });
    const before = miga.capture();
    (window as unknown as { __reactMiga?: unknown }).__reactMiga = { miga, before };
  });

  await page.click('#trigger-react-update');
  await expect(page.locator('[data-miga-key="react-added-item"]')).toBeVisible();
  await expect(page.locator('[data-miga-key="react-banner"]')).toHaveCount(0);
  const result = await page.evaluate(() => {
    const state = (
      window as unknown as {
        __reactMiga: {
          miga: {
            capture(): unknown;
            compare(
              before: unknown,
              after: unknown,
            ): {
              summary: {
                added: number;
                removed: number;
                moved: number;
                resized: number;
                styleChanged: number;
              };
              changes: ReadonlyArray<{
                kind: string;
                selector: string;
                styleDeltas: ReadonlyArray<{ property: string; before: string; after: string }>;
              }>;
            };
            show(diff: unknown): void;
            dispose(): void;
          };
          before: unknown;
        };
      }
    ).__reactMiga;
    const after = state.miga.capture();
    const diff = state.miga.compare(state.before, after);
    state.miga.show(diff);
    const hostsWhileMounted = document.querySelectorAll('[data-miga-overlay="true"]').length;
    state.miga.dispose();
    const hostsAfterDispose = document.querySelectorAll('[data-miga-overlay="true"]').length;
    return {
      summary: diff.summary,
      changes: diff.changes.map((change) => ({
        kind: change.kind,
        selector: change.selector,
        styleDeltas: change.styleDeltas,
      })),
      hostsWhileMounted,
      hostsAfterDispose,
    };
  });

  expect(result.summary).toMatchObject({
    added: 1,
    removed: 1,
    moved: 0,
    resized: 0,
    styleChanged: 1,
  });
  expect(result.changes).toContainEqual(
    expect.objectContaining({
      kind: 'added',
      selector: 'div[data-miga-key="react-added-item"]',
    }),
  );
  expect(result.changes).toContainEqual(
    expect.objectContaining({
      kind: 'removed',
      selector: 'div[data-miga-key="react-banner"]',
    }),
  );
  expect(result.changes).toContainEqual(
    expect.objectContaining({
      kind: 'style-changed',
      selector: 'article[data-miga-key="react-card"]',
      styleDeltas: expect.arrayContaining([
        { property: 'paddingTop', before: '8px', after: '16px' },
        { property: 'paddingRight', before: '8px', after: '16px' },
        { property: 'paddingBottom', before: '8px', after: '16px' },
        { property: 'paddingLeft', before: '8px', after: '16px' },
      ]),
    }),
  );
  expect(result.hostsWhileMounted).toBe(1);
  expect(result.hostsAfterDispose).toBe(0);
  expect(errors).toEqual([]);
});
