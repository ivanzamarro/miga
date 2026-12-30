// Real Chromium E2E tests for the Next.js adapter (startMigaNext: Fast Refresh, Turbopack CSS HMR, soft navigation, StrictMode lifecycle).

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { MigaDevHook } from '@/index';

declare global {
  interface Window {
    __MIGA__?: Readonly<MigaDevHook> | undefined;
    __STOP_MIGA__?: (() => void) | undefined;
    __START_MIGA__?: (() => () => void) | undefined;
  }
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

async function startStaticFixtureServer(): Promise<{ url: string; close(): Promise<void> }> {
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Next.js Adapter E2E</title>
    <style id="app-styles">
      body { margin: 0; padding: 24px; font-family: system-ui, sans-serif; }
      #cta-btn { padding: 10px 16px; border-radius: 6px; background: #252820; color: #fff; border: 0; }
      #hero-card { padding: 16px; border: 1px solid #d6d0c2; border-radius: 10px; }
    </style>
  </head>
  <body>
    <main id="app">
      <section id="hero-card" data-miga-key="hero-card">
        <h1>Storefront</h1>
        <button id="cta-btn" data-miga-key="cta-btn" type="button">Continue</button>
      </section>
    </main>
    <script type="module">
      import { startMigaNext } from '/dist/adapters/next.js';
      window.__START_MIGA__ = () => startMigaNext({ quietMs: 60, timeoutMs: 1000 });
      window.__STOP_MIGA__ = window.__START_MIGA__();
    </script>
  </body>
</html>`;

  const server = createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0] ?? '/';
    if (pathname === '/' || pathname === '/pricing') {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(html);
      return;
    }
    if (pathname.startsWith('/dist/')) {
      const target = join(REPO_ROOT, pathname);
      try {
        const content = readFileSync(target);
        res.writeHead(200, {
          'Content-Type': MIME[extname(target)] ?? 'application/octet-stream',
        });
        res.end(content);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const addr = server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

test('startMigaNext observes Fast Refresh DOM edits, Turbopack CSS HMR, soft navigation, and StrictMode cleanup', async ({
  page,
}) => {
  const srv = await startStaticFixtureServer();
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);

    // 1. Simulate React Fast Refresh DOM mutation
    await page.evaluate(() => {
      const badge = document.createElement('span');
      badge.id = 'shipping-pill';
      badge.setAttribute('data-miga-key', 'shipping-pill');
      badge.textContent = 'Free shipping';
      document.getElementById('hero-card')?.append(badge);
    });
    await page.waitForFunction(() => (window.__MIGA__?.getStatus().historyCount ?? 0) >= 1);
    const afterDom = await page.evaluate(() => window.__MIGA__?.getLastPrompt());
    expect(afterDom).toContain('shipping-pill');

    // 2. Simulate Turbopack CSS HMR mutation inside <head><style>
    await page.evaluate(() => {
      const style = document.getElementById('app-styles');
      if (style) {
        style.textContent = `${style.textContent ?? ''}\n#cta-btn { border-radius: 16px; }`;
      }
    });
    await page.waitForFunction(() => (window.__MIGA__?.getStatus().historyCount ?? 0) >= 2);
    const afterCss = await page.evaluate(() => ({
      latest: window.__MIGA__?.getLastPrompt(),
      cumulative: window.__MIGA__?.getCumulativePrompt(),
    }));
    expect(afterCss.latest).toContain('cta-btn');
    expect(afterCss.cumulative).toContain('shipping-pill');
    expect(afterCss.cumulative).toContain('cta-btn');

    // 3. Simulate Next.js soft route navigation (history.pushState + DOM swap) -> should NOT fire noisy diff
    const countBeforeNav = await page.evaluate(
      () => window.__MIGA__?.getStatus().historyCount ?? 0,
    );
    await page.evaluate(() => {
      history.pushState({}, '', '/pricing');
      const app = document.getElementById('app');
      if (app) {
        app.innerHTML =
          '<section id="pricing-card" data-miga-key="pricing-card"><h2>Pricing</h2></section>';
      }
    });
    await page.waitForTimeout(200);
    const countAfterNav = await page.evaluate(() => window.__MIGA__?.getStatus().historyCount ?? 0);
    expect(countAfterNav).toBe(countBeforeNav);

    // 4. Subsequent edit on the new /pricing route diffs cleanly against /pricing baseline
    await page.evaluate(() => {
      const el = document.getElementById('pricing-card');
      if (el) {
        el.style.padding = '32px';
      }
    });
    await page.waitForFunction(
      (prev) => (window.__MIGA__?.getStatus().historyCount ?? 0) > prev,
      countAfterNav,
    );
    const pricingPrompt = await page.evaluate(() => window.__MIGA__?.getLastPrompt());
    expect(pricingPrompt).toContain('pricing-card');

    // 5. Simulate React StrictMode unmount -> remount cleanup
    await page.evaluate(() => {
      window.__STOP_MIGA__?.();
    });
    const afterStop = await page.evaluate(() => ({
      hook: window.__MIGA__ ?? null,
      overlays: document.querySelectorAll('[data-miga-overlay]').length,
    }));
    expect(afterStop.hook).toBeNull();
    expect(afterStop.overlays).toBe(0);

    await page.evaluate(() => {
      window.__STOP_MIGA__ = window.__START_MIGA__?.();
    });
    await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);
    await page.evaluate(() => {
      window.__STOP_MIGA__?.();
    });
  } finally {
    await srv.close();
  }
});
