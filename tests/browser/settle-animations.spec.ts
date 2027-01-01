// Real Chromium settle tests: CSS transitions finish before "settled", never-ending animations never delay it.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { createMiga } from '@/index';

declare global {
  interface Window {
    __migaCreate?: typeof createMiga;
  }
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const DIST_DIR = resolve(REPO_ROOT, 'dist');

const SHELL_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      body { margin: 0; font-family: system-ui, sans-serif; }
      @keyframes spin { to { transform: rotate(360deg); } }
      @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
      @keyframes grow { from { width: 10px; } to { width: 100px; } }
      #card { width: 200px; height: 40px; padding: 10px; background: rgb(0, 0, 0); }
      .spinner { animation: spin 1s linear infinite; }
      .paused { animation: fade 5s linear paused; }
      .scroll-driven { animation: grow linear; animation-timeline: scroll(root); }
      .slow-fade { animation: fade 5s linear; }
      .tall { height: 3000px; }
    </style>
  </head>
  <body>
    <main id="stage"><div id="card" data-miga-key="card">Card</div></main>
    <script type="module">
      import { createMiga } from '/dist/index.js';
      window.__migaCreate = createMiga;
    </script>
  </body>
</html>`;

function latestMtimeMs(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? latestMtimeMs(full) : statSync(full).mtimeMs);
  }
  return newest;
}

let server: Server;
let baseUrl: string;

test.beforeAll(async () => {
  const distIndex = resolve(DIST_DIR, 'index.js');
  if (
    !existsSync(distIndex) ||
    statSync(distIndex).mtimeMs < latestMtimeMs(resolve(REPO_ROOT, 'src'))
  ) {
    throw new Error('Stale dist/index.js (older than src/): run "pnpm run build" first.');
  }
  server = createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
    if (urlPath === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(SHELL_HTML);
      return;
    }
    const target = resolve(DIST_DIR, urlPath.replace(/^\/dist\//, ''));
    if (!urlPath.startsWith('/dist/') || !target.startsWith(`${DIST_DIR}${sep}`)) {
      res.writeHead(404);
      res.end();
      return;
    }
    void readFile(target).then(
      (body) => {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(body);
      },
      () => {
        res.writeHead(404);
        res.end();
      },
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

test.afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

async function openFixture(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  await page.goto(baseUrl);
  await page.waitForFunction(() => typeof window.__migaCreate === 'function');
  return errors;
}

async function settleAfterCssEdit(
  page: Page,
  transition: string,
  timeoutMs?: number,
): Promise<{ settleReason: string; after: string[] }> {
  return page.evaluate(
    async ({ transition, timeoutMs }) => {
      const createMigaFn = window.__migaCreate;
      const stage = document.getElementById('stage');
      const card = document.getElementById('card');
      if (createMigaFn === undefined || stage === null || card === null) {
        throw new Error('missing fixture');
      }
      card.style.transition = transition;
      card.getBoundingClientRect();
      const miga = createMigaFn({ root: stage });
      const before = miga.capture();
      const edit = document.createElement('style');
      edit.textContent = '#card { padding: 30px; background: rgb(255, 255, 255); }';
      document.head.append(edit);
      const settleReason = await miga.waitForSettle(
        timeoutMs === undefined ? undefined : { timeoutMs },
      ).promise;
      const diff = miga.compare(before, miga.capture());
      const change = diff.changes.find((candidate) => candidate.kind === 'style-changed');
      miga.dispose();
      return {
        settleReason,
        after: (change?.styleDeltas ?? [])
          .filter(
            (delta) => delta.property === 'paddingTop' || delta.property === 'backgroundColor',
          )
          .map((delta) => delta.after),
      };
    },
    { transition, timeoutMs },
  );
}

test('waits for a running CSS transition and reports its final values as settled', async ({
  page,
}) => {
  const errors = await openFixture(page);

  const result = await settleAfterCssEdit(page, 'all 300ms linear');

  expect(result).toEqual({ settleReason: 'settled', after: ['30px', 'rgb(255, 255, 255)'] });
  expect(errors).toEqual([]);
});

test('still resolves timeout when a finite transition outlasts timeoutMs', async ({ page }) => {
  const errors = await openFixture(page);

  const result = await settleAfterCssEdit(page, 'all 5s linear', 400);

  expect(result.settleReason).toBe('timeout');
  expect(errors).toEqual([]);
});

test('never waits for infinite, paused, frozen, scroll-driven, or ignored animations', async ({
  page,
}) => {
  const errors = await openFixture(page);

  const result = await page.evaluate(async () => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    const classes = ['spinner', 'paused', 'scroll-driven tall', 'slow-fade ticker', 'slow-fade'];
    for (const className of classes) {
      const node = document.createElement('div');
      node.className = className;
      if (className === 'slow-fade') node.dataset.migaIgnore = '';
      stage.append(node);
    }
    const frozen = stage.appendChild(document.createElement('div'));
    frozen.animate([{ opacity: 0 }, { opacity: 1 }], 5000).playbackRate = 0;
    const miga = createMigaFn({ root: stage });
    const running = stage.getAnimations({ subtree: true }).length;
    const settleReason = await miga.waitForSettle({ timeoutMs: 500, ignore: ['.ticker'] }).promise;
    miga.dispose();
    return { running, settleReason };
  });

  expect(result).toEqual({ running: 6, settleReason: 'settled' });
  expect(errors).toEqual([]);
});
