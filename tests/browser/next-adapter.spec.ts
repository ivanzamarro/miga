// Real Chromium E2E tests for the Next.js adapter (startMigaNext: Fast Refresh, Turbopack CSS HMR, soft navigation, StrictMode lifecycle).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { attachNext } from '@/adapters/next';
import type { createMiga, MigaDevHook } from '@/index';
import { readAsAgent } from './agent-read';
import { holdLateFont, openWithLateFont } from './late-font';

declare global {
  interface Window {
    __MIGA__?: Readonly<MigaDevHook> | undefined;
    __STOP_MIGA__?: (() => void) | undefined;
    __START_MIGA__?: (() => () => void) | undefined;
    __MIGA_LIB__?: { attachNext: typeof attachNext; createMiga: typeof createMiga } | undefined;
    __ANIM__?: AnimationProbe | undefined;
    __ANIM_STOP__?: (() => void) | undefined;
    __TRANSITION__?: { diffs: { reason: string; widths: number[] }[] } | undefined;
    __TRANSITION_STOP__?: (() => void) | undefined;
  }
}

interface AnimationProbe {
  frames: number;
  observers: number;
  running: boolean;
  diffs: string[][];
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');

function latestMtimeMs(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const mtime = entry.isDirectory() ? latestMtimeMs(full) : statSync(full).mtimeMs;
    newest = Math.max(newest, mtime);
  }
  return newest;
}

test.beforeAll(() => {
  const srcMtime = latestMtimeMs(resolve(REPO_ROOT, 'src'));
  for (const rel of ['dist/index.js', 'dist/adapters/next.js']) {
    const target = resolve(REPO_ROOT, rel);
    if (!existsSync(target) || statSync(target).mtimeMs < srcMtime) {
      throw new Error(`Stale ${rel} (older than src/): run "pnpm run build" first.`);
    }
  }
});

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
      import { attachNext, startMigaNext } from '/dist/adapters/next.js';
      import { createMiga } from '/dist/index.js';
      window.__MIGA_LIB__ = { attachNext, createMiga };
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

test('the skill snippet tells an edit without effect from one that changed the page', async ({
  page,
}) => {
  const srv = await startStaticFixtureServer();
  const addRule = (rule: string): Promise<void> =>
    page.evaluate((text) => {
      const style = document.createElement('style');
      style.textContent = text;
      document.head.append(style);
    }, rule);
  try {
    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);

    await addRule('#app { padding: 33px !important; }');
    const visible = await readAsAgent(page, 0);
    await addRule('.matches-nothing { padding: 99px; }');
    const noEffect = await readAsAgent(page, visible.status.update.count);
    await page.evaluate(() => window.__STOP_MIGA__?.());

    expect(visible.status.update).toMatchObject({ pending: false, count: 1, latestFrom: 1 });
    expect(visible.latest).toContain('33px');
    expect(noEffect.status.update).toMatchObject({ pending: false, count: 2, latestFrom: 1 });
  } finally {
    await srv.close();
  }
});

test('reports a label edit that React applies by rewriting the text node', async ({ page }) => {
  const srv = await startStaticFixtureServer();
  try {
    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);

    await page.evaluate(() => {
      const text = document.getElementById('cta-btn')?.firstChild;
      if (text) {
        text.nodeValue = 'Continue to secure payment';
      }
    });
    const read = await readAsAgent(page, 0);
    await page.evaluate(() => window.__STOP_MIGA__?.());

    expect(read.status.update).toMatchObject({ pending: false, count: 1, latestFrom: 1 });
    expect(read.latest).toContain('cta-btn');
    expect(read.latest).not.toContain('secure payment');
  } finally {
    await srv.close();
  }
});

for (const arrival of ['an update', 'a soft navigation']) {
  test(`notices an edit inside a shadow root that arrived with ${arrival}`, async ({ page }) => {
    const srv = await startStaticFixtureServer();
    try {
      await page.goto(srv.url, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);

      await page.evaluate(
        async ([route]) => {
          if (route) {
            history.pushState({}, '', route);
          }
          const host = document.createElement('my-card');
          host.id = 'late';
          host.attachShadow({ mode: 'open' }).innerHTML =
            '<style>i { display: block; width: 40px; height: 9px }</style><i></i>';
          document.getElementById('app')?.append(host);
          // Long enough for the adapter to settle, whether it counts an update or not.
          await new Promise((done) => setTimeout(done, 400));
        },
        [arrival === 'a soft navigation' ? '/?next' : ''] as const,
      );
      const seen = await page.evaluate(() => window.__MIGA__?.getStatus().update.count ?? 0);
      await page.evaluate(() => {
        const style = document.getElementById('late')?.shadowRoot?.querySelector('style');
        if (style) {
          style.textContent = 'i { display: block; width: 90px; height: 9px }';
        }
      });
      const edited = await readAsAgent(page, seen);
      await page.evaluate(() => window.__STOP_MIGA__?.());

      expect(edited.status.update).toMatchObject({ pending: false, count: seen + 1 });
      expect(edited.latest).toContain('::shadow > i');
      expect(edited.latest).toContain('Width +50px');
    } finally {
      await srv.close();
    }
  });
}

test('an HMR script or a stylesheet that is still loading is not taken for a finished update', async ({
  page,
}) => {
  const srv = await startStaticFixtureServer();
  await page.route('**/slow.css', async (route) => {
    await new Promise((done) => setTimeout(done, 400));
    const body = '#cta-btn { background: rgb(200, 0, 0) !important; }';
    await route.fulfill({ contentType: 'text/css', body });
  });
  try {
    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);

    await page.evaluate(async () => {
      const script = document.createElement('script');
      document.head.append(script);
      await new Promise((done) => setTimeout(done, 200));
      script.remove();
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/slow.css';
      document.head.append(link);
    });
    const read = await readAsAgent(page, 0);
    await page.evaluate(() => window.__STOP_MIGA__?.());

    expect(read.status.update).toMatchObject({ pending: false, count: 1, latestFrom: 1 });
    expect(read.latest).toContain('rgb(200, 0, 0)');
  } finally {
    await srv.close();
  }
});

for (const [name, everyFrame] of [
  ['an element never stops moving', 'spinner'],
  ['a library rewrites its styles on every frame', 'styles'],
] as const) {
  test(`an agent gets a settled report although ${name}`, async ({ page }) => {
    const srv = await startStaticFixtureServer();
    try {
      await page.goto(srv.url, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__STOP_MIGA__ !== undefined);
      await page.evaluate(async (kind) => {
        window.__STOP_MIGA__?.();
        const spinner = document.createElement('div');
        spinner.id = 'endless';
        spinner.textContent = 'loading';
        document.getElementById('app')?.append(spinner);
        const sheet = document.createElement('style');
        document.head.append(sheet);
        let frame = 0;
        const tick = (): void => {
          frame += 1;
          if (kind === 'spinner') {
            spinner.style.transform = `translateX(${frame % 50}px)`;
          } else {
            sheet.textContent = `.unused-${frame} { color: red; }`;
          }
          requestAnimationFrame(tick);
        };
        tick();
        const entry = '/dist/adapters/next.js';
        const lib = (await import(entry)) as {
          startMigaNext: (options: object) => () => void;
        };
        window.__STOP_MIGA__ = lib.startMigaNext({ quietMs: 120, timeoutMs: 500 });
      }, everyFrame);
      await page.waitForFunction(() => {
        const update = window.__MIGA__?.getStatus().update;
        return update !== undefined && !update.pending && update.count > 0;
      });
      const before = await page.evaluate(() => window.__MIGA__?.getStatus().update.count ?? 0);

      await page.evaluate(() => {
        const style = document.createElement('style');
        style.textContent = '#cta-btn { background: rgb(200, 0, 0) !important; }';
        document.head.append(style);
      });
      const read = await readAsAgent(page, before);
      await page.evaluate(() => window.__STOP_MIGA__?.());

      expect(read.status.update).toMatchObject({ pending: false, latestFrom: before + 1 });
      expect(read.status.latest.settleReason).toBe('settled');
      expect(read.latest).toContain('rgb(200, 0, 0)');
      expect(read.latest).not.toContain('endless');
    } finally {
      await srv.close();
    }
  });
}

test('attachNext reports a CSS edit under a JS animation without a stream of animation diffs', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  const srv = await startStaticFixtureServer();
  const timeoutMs = 600;
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__MIGA_LIB__ !== undefined);
    await page.evaluate((settleTimeoutMs) => {
      window.__STOP_MIGA__?.();
      const lib = window.__MIGA_LIB__;
      if (lib === undefined) {
        throw new Error('fixture did not expose the Miga library');
      }
      const spinner = document.createElement('div');
      spinner.id = 'anim-spinner';
      spinner.textContent = 'loading';
      const target = document.createElement('div');
      target.id = 'anim-target';
      target.style.cssText = 'width: 100px; height: 40px; padding: 4px;';
      document.getElementById('app')?.append(spinner, target);
      const Native = window.MutationObserver;
      const state: AnimationProbe = { frames: 0, observers: 0, running: true, diffs: [] };
      window.MutationObserver = class extends Native {
        constructor(callback: MutationCallback) {
          super(callback);
          state.observers += 1;
        }
      };
      const tick = (): void => {
        if (!state.running) {
          return;
        }
        state.frames += 1;
        spinner.style.transform = `translateX(${state.frames % 50}px)`;
        requestAnimationFrame(tick);
      };
      tick();
      const miga = lib.createMiga();
      const detach = lib.attachNext(miga, {
        // The product default: a loaded machine can leave more than 60 ms between two frames.
        quietMs: 120,
        timeoutMs: settleTimeoutMs,
        onDiff: (diff) => state.diffs.push(diff.changes.map((change) => change.selector)),
      });
      window.__ANIM__ = state;
      window.__ANIM_STOP__ = () => {
        state.running = false;
        detach();
        miga.dispose();
        window.MutationObserver = Native;
      };
    }, timeoutMs);
    const readState = () =>
      page.evaluate(() => ({
        frames: window.__ANIM__?.frames ?? 0,
        observers: window.__ANIM__?.observers ?? 0,
        diffs: [...(window.__ANIM__?.diffs ?? [])],
      }));

    await page.waitForTimeout(timeoutMs * 3);
    const animationOnly = await readState();
    const editedAt = Date.now();
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = '#anim-target { padding: 40px !important; }';
      document.head.append(style);
    });
    await page.waitForFunction(() => (window.__ANIM__?.diffs.length ?? 0) > 0, undefined, {
      timeout: timeoutMs + 500,
    });
    const reportedAfterMs = Date.now() - editedAt;
    const afterEdit = await readState();
    await page.evaluate(() => window.__ANIM_STOP__?.());
    const overlays = await page.evaluate(
      () => document.querySelectorAll('[data-miga-overlay]').length,
    );

    expect(animationOnly.frames).toBeGreaterThan(20);
    expect(animationOnly.diffs).toEqual([]);
    expect(reportedAfterMs).toBeLessThan(timeoutMs + 500);
    expect(afterEdit.diffs).toHaveLength(1);
    expect(afterEdit.diffs[0]?.some((selector) => selector.includes('anim-target'))).toBe(true);
    expect(afterEdit.diffs[0]?.some((selector) => selector.includes('anim-spinner'))).toBe(false);
    // About two per settle cycle (~2.5 s here); restarting per mutation created one per frame.
    expect(afterEdit.observers).toBeLessThan(20);
    expect(overlays).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await srv.close();
  }
});

test('attachNext reports the final value of a CSS transition that outlasts timeoutMs', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  const srv = await startStaticFixtureServer();
  try {
    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__MIGA_LIB__ !== undefined);
    await page.evaluate(() => {
      window.__STOP_MIGA__?.();
      const lib = window.__MIGA_LIB__;
      if (lib === undefined) {
        throw new Error('fixture did not expose the Miga library');
      }
      const target = document.createElement('div');
      target.id = 'slow-target';
      target.style.cssText = 'width: 100px; height: 40px; transition: width 700ms linear;';
      document.getElementById('app')?.append(target);
      target.getBoundingClientRect();
      const state: { diffs: { reason: string; widths: number[] }[] } = { diffs: [] };
      const miga = lib.createMiga();
      const detach = lib.attachNext(miga, {
        quietMs: 60,
        timeoutMs: 300,
        onDiff: (diff) =>
          state.diffs.push({
            reason: diff.settleReason,
            widths: diff.changes
              .filter((change) => change.selector.includes('slow-target'))
              .map((change) => Math.round(change.after?.docRect.width ?? 0)),
          }),
      });
      window.__TRANSITION__ = state;
      window.__TRANSITION_STOP__ = () => {
        detach();
        miga.dispose();
      };
    });

    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = '#slow-target { width: 300px !important; }';
      document.head.append(style);
    });
    await page.waitForFunction(
      () => window.__TRANSITION__?.diffs.some((diff) => diff.widths.includes(300)) === true,
      undefined,
      { timeout: 3000 },
    );
    const diffs = await page.evaluate(() => window.__TRANSITION__?.diffs ?? []);
    await page.evaluate(() => window.__TRANSITION_STOP__?.());
    const overlays = await page.evaluate(
      () => document.querySelectorAll('[data-miga-overlay]').length,
    );

    // The node is pinned while it transitions, so no partial width is ever reported.
    expect(diffs).toEqual([{ reason: 'settled', widths: [300] }]);
    expect(overlays).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await srv.close();
  }
});

test('a web font that arrives after the page opens is not reported with the first edit', async ({
  page,
}) => {
  const srv = await startStaticFixtureServer();
  try {
    const letFontIn = await openWithLateFont(page, srv.url, '#app, #cta-btn');
    await letFontIn();

    await page.evaluate(() => {
      const style = document.getElementById('app-styles') as HTMLStyleElement;
      style.textContent += '#cta-btn { border-radius: 16px; }';
    });
    const { latest } = await readAsAgent(page, 0);

    expect(latest).toContain('(1 element)');
    expect(latest).toContain('Radius 6px → 16px');
    expect(await page.evaluate(() => window.__MIGA__?.getCumulativePrompt())).toBe(latest);
  } finally {
    await srv.close();
  }
});

test('a web font that an edit brings in is reported, even when it arrives after that edit settled', async ({
  page,
}) => {
  const srv = await startStaticFixtureServer();
  const edit = (css: string) =>
    page.evaluate((rule) => {
      // Its own sheet: rewriting one that holds the font would load the font again.
      const style = document.createElement('style');
      style.textContent = rule;
      document.head.append(style);
    }, css);
  try {
    const letFontIn = await holdLateFont(page);
    await page.goto(srv.url);
    await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);
    await edit('#cta-btn { font-family: Late, monospace; }');
    const first = await readAsAgent(page, 0);
    await edit("@font-face { font-family: Late; src: url('/late.ttf'); }");
    const second = await readAsAgent(page, first.status.update.count);
    await letFontIn();

    await edit('#cta-btn { border-radius: 16px; }');
    const third = await readAsAgent(page, second.status.update.count);

    expect(second.status.update.latestFrom).toBe(first.status.update.latestFrom);
    expect(third.latest).toMatch(/cta-btn.*Radius 6px → 16px, Size \+/);
  } finally {
    await srv.close();
  }
});
