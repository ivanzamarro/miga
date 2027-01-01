// Real Chromium E2E stress suite: offscreen badges, SVG/portals, 320px HUD, keyboard focus, and dist-site showcase.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, resolve, sep } from 'node:path';
import { expect, test } from '@playwright/test';
import type { createMiga, Diff, MigaInstance } from '@/index';

declare global {
  interface Window {
    __migaCreate?: typeof createMiga;
    __migaInstance?: MigaInstance;
    __migaLastDiff?: Diff;
  }
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const DIST_DIR = resolve(REPO_ROOT, 'dist');
const DIST_SITE_DIR = resolve(REPO_ROOT, 'dist-site');

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

async function serveDir(
  dir: string,
  extraRoutes?: Readonly<Record<string, string>>,
): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const pathname = (req.url ?? '/').split('?')[0] ?? '/';
    const customHtml = extraRoutes?.[pathname];
    if (customHtml !== undefined) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(customHtml);
      return;
    }
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const target = resolve(dir, rel);
    if (!target.startsWith(`${dir}${sep}`) && target !== dir) {
      res.writeHead(403);
      res.end();
      return;
    }
    void readFile(target).then(
      (body) => {
        const type = MIME[extname(target)] ?? 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        res.end(body);
      },
      () => {
        res.writeHead(404);
        res.end();
      },
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}

const EDGE_SHELL = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      body { margin: 0; font-family: system-ui, sans-serif; }
      #stage { position: relative; min-height: 2200px; }
      .fixed-bar { position: fixed; top: 0; left: 0; right: 0; height: 48px; background: #f8f3e6; }
      .below-fold { position: absolute; left: 32px; top: 1200px; width: 220px; height: 60px; padding: 8px; background: #dbeafe; }
      .visible-card { position: absolute; left: 24px; top: 80px; width: 240px; height: 48px; padding: 8px; background: #fef3c7; }
    </style>
  </head>
  <body>
    <main id="stage">
      <header class="fixed-bar" data-miga-key="fixed-bar">Top</header>
      <div class="visible-card" data-miga-key="visible-card">
        <svg class="icon-svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /></svg>
        <input type="password" value="top-secret-pw-123" />
      </div>
      <div class="below-fold" data-miga-key="below-fold">Below fold</div>
      <div class="hidden-modal" data-miga-key="hidden-modal" style="display:none;width:160px;height:40px;">Modal</div>
    </main>
    <script type="module">
      import { createMiga } from '/index.js';
      window.__migaCreate = createMiga;
    </script>
  </body>
</html>`;

test('suppresses offscreen clamped badges, handles SVG/hidden/ignored portals during settle, and retains keyboard focus at 320px', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  const server = await serveDir(DIST_DIR, { '/edge': EDGE_SHELL });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${server.url}/edge`);
    await page.waitForFunction(() => window.__migaCreate !== undefined);

    // 1. Offscreen element at y=1200 (400px below 800px fold) must NOT render a viewport-clamped badge at scrollY=0.
    const badgeCounts = await page.evaluate(async () => {
      const createMigaFn = window.__migaCreate;
      const stage = document.getElementById('stage');
      if (createMigaFn === undefined || stage === null) throw new Error('missing edge fixture');
      const miga = createMigaFn({ root: stage, initialOpen: true });
      const before = miga.capture();
      const below = stage.querySelector<HTMLElement>('[data-miga-key="below-fold"]');
      if (below !== null) below.style.padding = '20px';
      const after = miga.capture();
      const diff = miga.compare(before, after, { settleReason: 'settled' });
      miga.show(diff);
      window.__migaInstance = miga;

      const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot;
      const atTop = shadow?.querySelectorAll('.miga-badge').length ?? -1;

      // Scroll down so y=1200 enters the viewport and wait for scroll redraw
      window.scrollTo(0, 800);
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
      const afterScroll = shadow?.querySelectorAll('.miga-badge').length ?? -1;
      miga.dispose();
      window.scrollTo(0, 0);
      return { atTop, afterScroll };
    });
    expect(badgeCounts.atTop).toBe(0);
    expect(badgeCounts.afterScroll).toBeGreaterThanOrEqual(1);

    // 2. waitForSettle ignores data-miga-ignore portals appended to document.body every 35ms, and SVG/hidden/password work cleanly.
    const settleAndPrivacy = await page.evaluate(async () => {
      const createMigaFn = window.__migaCreate;
      if (createMigaFn === undefined) throw new Error('missing miga');
      const miga = createMigaFn({ root: document.body, initialOpen: true });
      const before = miga.capture();

      const interval = window.setInterval(() => {
        const toast = document.createElement('div');
        toast.setAttribute('data-miga-ignore', 'true');
        toast.textContent = 'Live toast';
        document.body.append(toast);
        toast.remove();
      }, 35);
      const settleResult = await miga.waitForSettle({ quietMs: 120, timeoutMs: 700 }).promise;
      window.clearInterval(interval);

      const modal = document.querySelector<HTMLElement>('[data-miga-key="hidden-modal"]');
      const card = document.querySelector<HTMLElement>('[data-miga-key="visible-card"]');
      if (modal !== null) modal.style.display = 'block';
      if (card !== null) card.style.padding = '16px';
      const after = miga.capture();
      const diff = miga.compare(before, after, {
        settleReason: settleResult === 'settled' ? 'settled' : 'timeout',
      });
      miga.show(diff);
      window.__migaInstance = miga;
      return {
        settleResult,
        exported: JSON.stringify(miga.export(diff)),
        prompt: miga.exportAgentPrompt(diff),
      };
    });
    expect(settleAndPrivacy.settleResult).toBe('settled');
    expect(settleAndPrivacy.exported).not.toContain('top-secret-pw-123');
    expect(settleAndPrivacy.prompt).toContain('hidden-modal');

    // 3. Narrow 320px mobile HUD fits cleanly with zero overflow, and keyboard Enter on a filter chip retains focus so Escape closes drawer.
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    const overlay = page.locator('[data-miga-overlay="true"]');
    const pillFits = await page.evaluate(() => {
      const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot;
      const pill = shadow?.querySelector<HTMLElement>('.miga-pill');
      const inspectBtn = shadow?.querySelector<HTMLElement>('.miga-pill .miga-btn-primary');
      if (!pill || !inspectBtn) return false;
      const pillRect = pill.getBoundingClientRect();
      const btnRect = inspectBtn.getBoundingClientRect();
      return pillRect.right <= 321 && btnRect.right <= 321;
    });
    expect(pillFits).toBe(true);

    const addedChip = overlay.locator('.miga-chip[data-kind="added"]');
    await addedChip.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(overlay.locator('.miga-drawer')).toBeHidden();
    await page.evaluate(() => window.__migaInstance?.dispose());
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});

test('built dist-site showcase renders cleanly across 1440px, 390px, and 320px with working HUD toggle and zero overflow', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });

  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
  );
  const server = await serveDir(DIST_SITE_DIR);
  try {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto(server.url, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('h1')).toBeVisible();
      const layout = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        headerHeight: Math.round(
          document.querySelector('.site-header')?.getBoundingClientRect().height ?? 0,
        ),
        maxCodeChromeHeight: Math.max(
          0,
          ...[...document.querySelectorAll('.doc-code-chrome')].map((el) =>
            Math.round(el.getBoundingClientRect().height),
          ),
        ),
        maxWindowChromeHeight: Math.max(
          0,
          ...[...document.querySelectorAll('.window-chrome')].map((el) =>
            Math.round(el.getBoundingClientRect().height),
          ),
        ),
        setupScrollMargin: Number.parseFloat(
          getComputedStyle(document.getElementById('setup') ?? document.body).scrollMarginTop,
        ),
      }));
      expect(layout.overflow, `horizontal overflow at ${vp.width}px`).toBeLessThanOrEqual(1);
      expect(layout.headerHeight, `single-row site header at ${vp.width}px`).toBeLessThanOrEqual(
        64,
      );
      expect(
        layout.maxCodeChromeHeight,
        `single-row code headers at ${vp.width}px`,
      ).toBeLessThanOrEqual(44);
      expect(
        layout.maxWindowChromeHeight,
        `single-row window chrome at ${vp.width}px`,
      ).toBeLessThanOrEqual(52);
      expect(layout.setupScrollMargin).toBeGreaterThanOrEqual(60);
    }

    // Interactive checks at desktop width (also exercises reduced-motion crumb & HUD transitions cleanly)
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    await page.locator('#hero-btn-before').click();
    await expect(page.locator('#hero-proof .hero-callout-strip')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    await page.locator('#hero-btn-after').click();

    // Playground: position toolbar well below sticky header and above bottom-right HUD, toggle Shadow HUD on & off.
    await page.locator('#btn-shadow-hud').evaluate((el) => {
      window.scrollTo({
        top: el.getBoundingClientRect().top + window.scrollY - 140,
        behavior: 'instant',
      });
    });
    await page.locator('#btn-shadow-hud').click();
    const overlay = page.locator('[data-miga-overlay="true"]');
    await expect(overlay.locator('.miga-drawer')).toBeVisible();
    await page.locator('#btn-shadow-hud').click();
    await expect(overlay.locator('.miga-drawer')).toBeHidden();

    await page.locator('#btn-reset').click();
    await page.locator('#btn-noise').click();
    await expect(page.locator('#playground-status')).toContainText('0 changes detected');

    // Agents tabs
    await page.locator('#tab-agent-skill').click();
    await expect(page.locator('#agent-snippet-code')).toContainText('skills/miga/SKILL.md');
    await page.locator('#tab-agent-eval').click();
    await expect(page.locator('#agent-snippet-code')).toContainText('getCumulativePrompt');

    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});
