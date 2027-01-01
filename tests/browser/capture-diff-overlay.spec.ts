// End-to-end Playwright Chromium tests for Miga capture, diff, Shadow DOM overlay, and privacy.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, resolve, sep } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { createMiga, Diff, MigaInstance, Snapshot } from '@/index';

declare global {
  interface Window {
    __migaCreate?: typeof createMiga;
    __migaTestCtx?: {
      readonly miga: MigaInstance;
      readonly before: Snapshot;
      readonly stage: HTMLElement;
    };
    __migaInstance?: MigaInstance;
    __migaLastDiff?: Diff;
  }
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const DIST_DIR = resolve(REPO_ROOT, 'dist');

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

const SHELL_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Miga E2E Fixture</title>
    <style id="base-style">
      * { box-sizing: border-box; }
      body { margin: 0; font-family: system-ui, sans-serif; background: #ffffff; color: #111827; }
      #stage { position: relative; min-height: 480px; }
    </style>
  </head>
  <body>
    <main id="stage"></main>
    <script type="module">
      import { createMiga } from '/dist/index.js';
      window.__migaCreate = createMiga;
    </script>
  </body>
</html>`;

interface DistServer {
  readonly baseUrl: string;
  close(): Promise<void>;
}

function sendText(res: ServerResponse, status: number, contentType: string, body: string): void {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  res.end(body);
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
  if (urlPath === '/' || urlPath === '/index.html') {
    sendText(res, 200, 'text/html; charset=utf-8', SHELL_HTML);
    return;
  }
  if (!urlPath.startsWith('/dist/')) {
    sendText(res, 404, 'text/plain; charset=utf-8', 'Not found');
    return;
  }
  const relativePath = urlPath.slice('/dist/'.length);
  const resolvedPath = resolve(DIST_DIR, relativePath);
  if (!resolvedPath.startsWith(`${DIST_DIR}${sep}`)) {
    sendText(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    return;
  }
  try {
    const content = await readFile(resolvedPath, 'utf8');
    const contentType = MIME_TYPES[extname(resolvedPath)] ?? 'application/octet-stream';
    sendText(res, 200, contentType, content);
  } catch {
    sendText(res, 404, 'text/plain; charset=utf-8', 'Not found');
  }
}

async function startDistServer(): Promise<DistServer> {
  const server: Server = createServer((req, res) => {
    void handleRequest(req, res);
  });
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(0, '127.0.0.1', () => resolveReady());
  });
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close(): Promise<void> {
      return new Promise((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error !== undefined && error !== null) {
            rejectClose(error);
            return;
          }
          resolveClose();
        });
      });
    },
  };
}

function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  return errors;
}

async function gotoFixture(page: Page): Promise<void> {
  await page.goto(distServer.baseUrl);
  await page.waitForFunction(() => typeof window.__migaCreate === 'function');
}

let distServer: DistServer;

test.beforeAll(async () => {
  distServer = await startDistServer();
});

test.afterAll(async () => {
  await distServer.close();
});

test('detects added, removed, moved, resized, and padding style deltas with shadow overlay marks', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await gotoFixture(page);
  await page.evaluate(() => {
    const stage = document.getElementById('stage');
    if (stage === null) throw new Error('missing stage');
    stage.innerHTML = `
      <div data-miga-key="removed-banner" style="position:absolute;left:20px;top:20px;width:140px;height:40px;background:#fee2e2;">Banner</div>
      <div data-miga-key="moved-box" style="position:absolute;left:20px;top:90px;width:100px;height:40px;background:#dbeafe;">Move me</div>
      <div data-miga-key="resized-box" style="position:absolute;left:20px;top:170px;width:100px;height:40px;background:#fef3c7;">Resize me</div>
      <div data-miga-key="padded-card" style="position:absolute;left:240px;top:170px;width:140px;height:64px;padding:8px;background:#f3f4f6;">Card</div>
    `;
  });

  const result = await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    const miga = createMigaFn({ root: stage });
    const before = miga.capture();
    stage.querySelector('[data-miga-key="removed-banner"]')?.remove();
    const moved = stage.querySelector<HTMLElement>('[data-miga-key="moved-box"]');
    if (moved !== null) {
      moved.style.left = '180px';
      moved.style.top = '140px';
    }
    const resized = stage.querySelector<HTMLElement>('[data-miga-key="resized-box"]');
    if (resized !== null) {
      resized.style.width = '180px';
      resized.style.height = '72px';
    }
    const padded = stage.querySelector<HTMLElement>('[data-miga-key="padded-card"]');
    if (padded !== null) {
      padded.style.padding = '16px';
    }
    const added = document.createElement('div');
    added.dataset.migaKey = 'added-chip';
    added.style.cssText =
      'position:absolute;left:240px;top:20px;width:110px;height:36px;background:#dcfce7;';
    added.textContent = 'Added';
    stage.append(added);
    const after = miga.capture();
    const diff: Diff = miga.compare(before, after);
    miga.show(diff);
    const host = document.querySelector('[data-miga-overlay="true"]');
    const shadow = host?.shadowRoot ?? null;
    const overlaySnapshot = {
      hasRemovedGhost: shadow?.querySelector('.miga-box-removed') !== null,
      hasAddedBox: shadow?.querySelector('.miga-box-added') !== null,
      hasMovedBox: shadow?.querySelector('.miga-box-moved') !== null,
      hasMovedOrigin: shadow?.querySelector('.miga-box-origin') !== null,
      hasMoveArrow:
        shadow?.querySelector('svg.miga-arrows g.miga-arrow path.miga-arrow-line') !== null,
      hasResizedBox: shadow?.querySelector('.miga-box-resized') !== null,
      hasStyleBox: shadow?.querySelector('.miga-box-style-changed') !== null,
    };
    const changes = diff.changes.map((change) => ({
      kind: change.kind,
      selector: change.selector,
      dx: change.dx,
      dy: change.dy,
      dw: change.dw,
      dh: change.dh,
      styleDeltas: change.styleDeltas,
    }));
    miga.dispose();
    return { summary: diff.summary, changes, overlaySnapshot };
  });

  expect(result.summary).toMatchObject({
    added: 1,
    removed: 1,
    moved: 1,
    resized: 1,
    styleChanged: 1,
  });
  expect(result.changes).toContainEqual(
    expect.objectContaining({ kind: 'added', selector: 'div[data-miga-key="added-chip"]' }),
  );
  expect(result.changes).toContainEqual(
    expect.objectContaining({ kind: 'removed', selector: 'div[data-miga-key="removed-banner"]' }),
  );
  expect(result.changes).toContainEqual(
    expect.objectContaining({
      kind: 'moved',
      selector: 'div[data-miga-key="moved-box"]',
      dx: 160,
      dy: 50,
    }),
  );
  expect(result.changes).toContainEqual(
    expect.objectContaining({
      kind: 'resized',
      selector: 'div[data-miga-key="resized-box"]',
      dw: 80,
      dh: 32,
    }),
  );
  expect(result.changes).toContainEqual(
    expect.objectContaining({
      kind: 'style-changed',
      selector: 'div[data-miga-key="padded-card"]',
      styleDeltas: expect.arrayContaining([
        { property: 'paddingTop', before: '8px', after: '16px' },
        { property: 'paddingLeft', before: '8px', after: '16px' },
      ]),
    }),
  );
  expect(result.overlaySnapshot).toEqual({
    hasRemovedGhost: true,
    hasAddedBox: true,
    hasMovedBox: true,
    hasMovedOrigin: true,
    hasMoveArrow: true,
    hasResizedBox: true,
    hasStyleBox: true,
  });
  expect(errors).toEqual([]);
});

test('detects CSS-only stylesheet rule updates with zero DOM element mutations', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await gotoFixture(page);
  await page.evaluate(() => {
    const sheet = document.createElement('style');
    sheet.id = 'dynamic-theme';
    sheet.textContent =
      '.theme-card { width: 200px; height: 80px; padding: 8px; background-color: rgb(255, 255, 255); border-radius: 4px; }';
    document.head.append(sheet);
    const stage = document.getElementById('stage');
    if (stage === null) throw new Error('missing stage');
    stage.innerHTML = '<section data-miga-key="theme-card" class="theme-card">Styled</section>';
  });

  const result = await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    const sheet = document.getElementById('dynamic-theme');
    if (createMigaFn === undefined || stage === null || sheet === null) {
      throw new Error('missing fixture');
    }
    const miga = createMigaFn({ root: stage });
    const before = miga.capture();
    sheet.textContent =
      '.theme-card { width: 200px; height: 80px; padding: 16px; background-color: rgb(238, 242, 255); border-radius: 12px; }';
    const after = miga.capture();
    const diff = miga.compare(before, after);
    miga.dispose();
    return {
      summary: diff.summary,
      styleDeltas: diff.changes[0]?.styleDeltas ?? [],
    };
  });

  expect(result.summary).toMatchObject({
    added: 0,
    removed: 0,
    moved: 0,
    resized: 0,
    styleChanged: 1,
    total: 1,
  });
  expect(result.styleDeltas).toEqual(
    expect.arrayContaining([
      { property: 'paddingTop', before: '8px', after: '16px' },
      { property: 'backgroundColor', before: 'rgb(255, 255, 255)', after: 'rgb(238, 242, 255)' },
      { property: 'borderRadius', before: '4px', after: '12px' },
    ]),
  );
  expect(errors).toEqual([]);
});

test('self-excludes Shadow DOM overlay, open inspector drawer, filters, and selection from capture', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await gotoFixture(page);
  await page.evaluate(() => {
    const stage = document.getElementById('stage');
    if (stage === null) throw new Error('missing stage');
    stage.innerHTML =
      '<div data-miga-key="card" style="width:160px;height:60px;padding:8px;">Card</div>';
  });

  const selfDiffCount = await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    if (createMigaFn === undefined) throw new Error('missing miga');
    const miga = createMigaFn();
    const baseline = miga.capture();
    const card = document.querySelector<HTMLElement>('[data-miga-key="card"]');
    if (card !== null) {
      card.style.padding = '16px';
    }
    const mutated = miga.capture();
    const initialDiff = miga.compare(baseline, mutated);
    const beforeOverlay = miga.capture();
    miga.show(initialDiff);
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    shadow?.querySelector<HTMLButtonElement>('.miga-btn-primary')?.click();
    shadow?.querySelector<HTMLButtonElement>('.miga-chip[data-kind="added"]')?.click();
    shadow?.querySelector<HTMLButtonElement>('[role="option"]')?.click();
    const afterOverlay = miga.capture();
    const selfDiff = miga.compare(beforeOverlay, afterOverlay);
    miga.dispose();
    return selfDiff.changes.length;
  });

  expect(selfDiffCount).toBe(0);
  expect(errors).toEqual([]);
});

test('produces zero diff when mutating data-miga-ignore subtrees and custom ignore selectors', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await gotoFixture(page);
  await page.evaluate(() => {
    const stage = document.getElementById('stage');
    if (stage === null) throw new Error('missing stage');
    stage.innerHTML = `
      <div data-miga-key="stable" style="width:160px;height:40px;">Stable</div>
      <div data-miga-ignore style="width:160px;height:40px;padding:4px;"><span>Ignored</span></div>
      <div data-clock style="width:160px;height:40px;padding:4px;">12:00:00</div>
    `;
  });

  const diffCount = await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    const miga = createMigaFn({ root: stage, ignore: ['[data-clock]'] });
    const before = miga.capture();
    const ignored = stage.querySelector<HTMLElement>('[data-miga-ignore]');
    if (ignored !== null) {
      ignored.style.padding = '20px';
      ignored.style.width = '280px';
      const extra = document.createElement('span');
      extra.textContent = 'Added inside ignored';
      ignored.append(extra);
    }
    const clock = stage.querySelector<HTMLElement>('[data-clock]');
    if (clock !== null) {
      clock.style.padding = '18px';
      clock.style.backgroundColor = 'rgb(224, 242, 254)';
      clock.textContent = '12:00:05';
    }
    const after = miga.capture();
    const diff = miga.compare(before, after);
    miga.dispose();
    return diff.changes.length;
  });

  expect(diffCount).toBe(0);
  expect(errors).toEqual([]);
});

test('updates overlay highlight coordinates on scroll without reporting false scroll diffs', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1024, height: 600 });
  await gotoFixture(page);
  await page.evaluate(() => {
    const stage = document.getElementById('stage');
    if (stage === null) throw new Error('missing stage');
    stage.style.minHeight = '2200px';
    stage.innerHTML =
      '<div data-miga-key="scroll-card" style="position:absolute;left:40px;top:420px;width:180px;height:60px;padding:8px;">Scroll card</div>';
  });

  const result = await page.evaluate(async () => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    const miga = createMigaFn({ root: stage });
    const beforeScroll = miga.capture();
    window.scrollTo(0, 200);
    const afterScrollOnly = miga.capture();
    const scrollOnlyDiff = miga.compare(beforeScroll, afterScrollOnly);
    window.scrollTo(0, 0);
    const beforeStyle = miga.capture();
    const card = stage.querySelector<HTMLElement>('[data-miga-key="scroll-card"]');
    if (card !== null) {
      card.style.padding = '16px';
    }
    const afterStyle = miga.capture();
    const styleDiff = miga.compare(beforeStyle, afterStyle);
    miga.show(styleDiff);
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const boxBefore = shadow?.querySelector<HTMLElement>('.miga-box-style-changed') ?? null;
    const readBoxTop = (): number => {
      const box = shadow?.querySelector<HTMLElement>('.miga-box-style-changed');
      return box !== null && box !== undefined ? box.getBoundingClientRect().top : Number.NaN;
    };
    const topBeforeScroll = readBoxTop();
    window.scrollTo(0, 240);
    await new Promise<void>((resolveFrame) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()));
    });
    const boxAfter = shadow?.querySelector<HTMLElement>('.miga-box-style-changed') ?? null;
    const topAfterScroll = readBoxTop();
    miga.dispose();
    return {
      scrollOnlyChanges: scrollOnlyDiff.changes.length,
      topBeforeScroll,
      topAfterScroll,
      preservedDomNodeOnScroll: boxBefore !== null && boxBefore === boxAfter,
    };
  });

  expect(result.scrollOnlyChanges).toBe(0);
  expect(result.topBeforeScroll).toBeCloseTo(420, 0);
  expect(result.topAfterScroll).toBeCloseTo(180, 0);
  expect(result.preservedDomNodeOnScroll).toBe(true);
  expect(errors).toEqual([]);
});

test('marks viewport resize as incomparable and suppresses removed-node ghost boxes', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await gotoFixture(page);
  await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = `
      <div data-miga-key="stay" style="width:200px;height:48px;">Stay</div>
      <div data-miga-key="vanish" style="width:200px;height:48px;">Vanish</div>
    `;
    const miga = createMigaFn({ root: stage });
    const before = miga.capture();
    window.__migaTestCtx = { miga, before, stage };
  });

  await page.setViewportSize({ width: 760, height: 540 });
  const result = await page.evaluate(() => {
    const ctx = window.__migaTestCtx;
    if (ctx === undefined) throw new Error('missing test context');
    ctx.stage.querySelector('[data-miga-key="vanish"]')?.remove();
    const after = ctx.miga.capture();
    const diff = ctx.miga.compare(ctx.before, after);
    ctx.miga.show(diff);
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const removedBoxes = shadow?.querySelectorAll('.miga-box-removed').length ?? -1;
    const noticeText = shadow?.querySelector('.miga-notices')?.textContent ?? '';
    ctx.miga.dispose();
    return {
      comparable: diff.comparable,
      incomparableReason: diff.incomparableReason,
      removedSummary: diff.summary.removed,
      removedBoxes,
      noticeText,
    };
  });

  expect(result.comparable).toBe(false);
  expect(result.incomparableReason).toBe('viewport-changed');
  expect(result.removedSummary).toBe(1);
  expect(result.removedBoxes).toBe(0);
  expect(result.noticeText).toContain('viewport-changed');
  expect(errors).toEqual([]);
});

test('supports keyboard navigation across inspector toggle, ArrowDown selection, and Escape collapse', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await gotoFixture(page);
  await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = `
      <div data-miga-key="first" style="width:140px;height:44px;padding:8px;">First</div>
      <div data-miga-key="second" style="width:140px;height:44px;padding:8px;">Second</div>
    `;
    const miga = createMigaFn({ root: stage });
    const before = miga.capture();
    for (const key of ['first', 'second']) {
      const el = stage.querySelector<HTMLElement>(`[data-miga-key="${key}"]`);
      if (el !== null) {
        el.style.padding = '16px';
      }
    }
    const after = miga.capture();
    miga.show(miga.compare(before, after));
    window.__migaInstance = miga;
  });

  let reachedInspect = false;
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press('Tab');
    reachedInspect = await page.evaluate(() => {
      const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
      return shadow?.activeElement?.classList.contains('miga-btn-primary') === true;
    });
    if (reachedInspect) {
      break;
    }
  }
  await page.keyboard.press('Enter');
  const drawerOpenAfterEnter = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const drawer = shadow?.querySelector<HTMLElement>('.miga-drawer');
    return drawer !== null && drawer !== undefined && !drawer.hidden;
  });
  const firstSelected = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const selected = shadow?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    return selected?.textContent ?? '';
  });
  await page.keyboard.press('ArrowDown');
  const secondSelected = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const selected = shadow?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    return selected?.textContent ?? '';
  });
  await page.keyboard.press('Escape');
  const afterEscape = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const drawer = shadow?.querySelector<HTMLElement>('.miga-drawer');
    const focusedInspect = shadow?.activeElement?.classList.contains('miga-btn-primary') === true;
    window.__migaInstance?.dispose();
    return {
      drawerHidden: drawer?.hidden === true,
      focusedInspect,
    };
  });

  expect(reachedInspect).toBe(true);
  expect(drawerOpenAfterEnter).toBe(true);
  expect(firstSelected).toContain('first');
  expect(secondSelected).toContain('second');
  expect(afterEscape).toEqual({ drawerHidden: true, focusedInspect: true });
  expect(errors).toEqual([]);
});

test('keeps exactly one overlay host across double show, dispose, and remount', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await gotoFixture(page);
  await page.evaluate(() => {
    const stage = document.getElementById('stage');
    if (stage === null) throw new Error('missing stage');
    stage.innerHTML = '<div data-miga-key="item" style="width:120px;height:40px;">Item</div>';
  });

  const counts = await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    const countHosts = (): number => document.querySelectorAll('[data-miga-overlay="true"]').length;
    const first = createMigaFn({ root: stage });
    const before = first.capture();
    const item = stage.querySelector<HTMLElement>('[data-miga-key="item"]');
    if (item !== null) {
      item.style.width = '180px';
    }
    const diff = first.compare(before, first.capture());
    first.show(diff);
    first.show(diff);
    const afterDoubleShow = countHosts();
    first.dispose();
    first.show(diff);
    const afterFirstDispose = countHosts();
    const second = createMigaFn({ root: stage });
    second.show(diff);
    const afterRemount = countHosts();
    second.dispose();
    const afterFinalDispose = countHosts();
    return { afterDoubleShow, afterFirstDispose, afterRemount, afterFinalDispose };
  });

  expect(counts).toEqual({
    afterDoubleShow: 1,
    afterFirstDispose: 0,
    afterRemount: 1,
    afterFinalDispose: 0,
  });
  expect(errors).toEqual([]);
});

test('redacts input values, cookies, free text, arbitrary attributes, and sensitive IDs in exported JSON', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  const secrets = {
    cardValue: ['secret', 'card', '4242'].join('-'),
    cookieValue: ['super', 'secret'].join(''),
    freeText: ['Private', 'customer', 'note'].join(' '),
    attrValue: ['top', 'secret'].join(''),
    emailId: ['alice', 'example.com'].join('@'),
  };
  await page.context().addCookies([
    {
      name: 'session',
      value: secrets.cookieValue,
      url: distServer.baseUrl,
    },
  ]);
  await gotoFixture(page);

  const result = await page.evaluate((payload) => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = `
      <input data-miga-key="card-input" value="${payload.cardValue}" style="width:180px;height:32px;padding:4px;" />
      <p id="${payload.emailId}" data-secret="${payload.attrValue}" style="width:240px;height:40px;padding:4px;">${payload.freeText}</p>
    `;
    const miga = createMigaFn({ root: stage });
    const before = miga.capture();
    const input = stage.querySelector<HTMLInputElement>('[data-miga-key="card-input"]');
    if (input !== null) {
      input.style.padding = '12px';
    }
    const note = stage.querySelector<HTMLElement>('p');
    if (note !== null) {
      note.style.padding = '12px';
    }
    const diff = miga.compare(before, miga.capture());
    const report = miga.export(diff);
    miga.dispose();
    return {
      hasCookie: document.cookie.includes(payload.cookieValue),
      schemaVersion: report.schemaVersion,
      changeCount: report.changes.length,
      serialized: JSON.stringify(report),
    };
  }, secrets);

  expect(result.hasCookie).toBe(true);
  expect(result.schemaVersion).toBe(1);
  expect(result.changeCount).toBeGreaterThanOrEqual(2);
  expect(result.serialized).not.toContain(secrets.cardValue);
  expect(result.serialized).not.toContain(secrets.cookieValue);
  expect(result.serialized).not.toContain(secrets.freeText);
  expect(result.serialized).not.toContain(secrets.attrValue);
  expect(result.serialized).not.toContain(secrets.emailId);
  expect(result.serialized).toContain('[redacted]');
  expect(errors).toEqual([]);
});

test('settles cleanly across rapid successive DOM mutations and captures the final DOM state', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await gotoFixture(page);
  await page.evaluate(() => {
    const stage = document.getElementById('stage');
    if (stage === null) throw new Error('missing stage');
    stage.innerHTML =
      '<div data-miga-key="burst-card" style="width:100px;height:40px;">Burst</div>';
  });

  const result = await page.evaluate(async () => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    const miga = createMigaFn({ root: stage });
    const before = miga.capture();
    const settleHandle = miga.waitForSettle({ quietMs: 60, timeoutMs: 600 });
    const card = stage.querySelector<HTMLElement>('[data-miga-key="burst-card"]');
    const widths = [125, 150, 175, 220];
    widths.forEach((width, index) => {
      window.setTimeout(
        () => {
          if (card !== null) {
            card.style.width = `${width}px`;
          }
          if (index === widths.length - 1) {
            const finalChip = document.createElement('span');
            finalChip.dataset.migaKey = 'final-chip';
            finalChip.style.cssText = 'display:inline-block;width:60px;height:24px;';
            finalChip.textContent = 'Done';
            stage.append(finalChip);
          }
        },
        (index + 1) * 15,
      );
    });
    const settleReason = await settleHandle.promise;
    const after = miga.capture();
    const diff = miga.compare(before, after, {
      settleReason: settleReason === 'cancelled' ? 'manual' : settleReason,
    });
    const resized = diff.changes.find((change) => change.kind === 'resized');
    const added = diff.changes.find((change) => change.kind === 'added');
    miga.dispose();
    return {
      settleReason,
      dw: resized?.dw ?? null,
      addedSelector: added?.selector ?? null,
    };
  });

  expect(result).toEqual({
    settleReason: 'settled',
    dw: 120,
    addedSelector: 'span[data-miga-key="final-chip"]',
  });
  expect(errors).toEqual([]);
});

test('keeps focus inside drawer after Enter on a row and suppresses removed ghosts on live viewport resize', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await gotoFixture(page);
  await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = `
      <div data-miga-key="row-a" style="width:140px;height:40px;padding:8px;">Row A</div>
      <div data-miga-key="row-b" style="width:140px;height:40px;padding:8px;">Row B</div>
      <div data-miga-key="removed-ghost" style="width:140px;height:40px;">Ghost</div>
    `;
    const miga = createMigaFn({ root: stage });
    const before = miga.capture();
    const rowA = stage.querySelector<HTMLElement>('[data-miga-key="row-a"]');
    if (rowA !== null) rowA.style.padding = '16px';
    const rowB = stage.querySelector<HTMLElement>('[data-miga-key="row-b"]');
    if (rowB !== null) rowB.style.padding = '16px';
    stage.querySelector('[data-miga-key="removed-ghost"]')?.remove();
    const diff = miga.compare(before, miga.capture());
    miga.show(diff);
    window.__migaInstance = miga;
  });

  // (a) Open drawer, activate a .miga-row via Enter, verify focus stays inside drawer, then Escape closes it.
  await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    shadow?.querySelector<HTMLButtonElement>('.miga-btn-primary')?.click();
  });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const focusAfterEnter = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const drawer = shadow?.querySelector<HTMLElement>('.miga-drawer') ?? null;
    const active = shadow?.activeElement ?? null;
    return {
      insideDrawer: drawer !== null && active !== null && drawer.contains(active),
      isRow: active?.classList.contains('miga-row') === true,
    };
  });
  await page.keyboard.press('Escape');
  const drawerHiddenAfterEscape = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    return shadow?.querySelector<HTMLElement>('.miga-drawer')?.hidden === true;
  });

  // (b) Live viewport resize after show(diff) suppresses .miga-box-removed ghosts immediately.
  const removedBeforeResize = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    return shadow?.querySelectorAll('.miga-box-removed').length ?? -1;
  });
  await page.setViewportSize({ width: 720, height: 540 });
  await page.evaluate(
    () =>
      new Promise<void>((resolveFrame) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()));
      }),
  );
  const removedAfterResize = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const count = shadow?.querySelectorAll('.miga-box-removed').length ?? -1;
    window.__migaInstance?.dispose();
    return count;
  });

  expect(focusAfterEnter).toEqual({ insideDrawer: true, isRow: true });
  expect(drawerHiddenAfterEscape).toBe(true);
  expect(removedBeforeResize).toBe(1);
  expect(removedAfterResize).toBe(0);
  expect(errors).toEqual([]);
});

test('groups multi-kind mutations into one element row with zero 0px noise and collapsible technical details', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoFixture(page);
  const rawChangeCount = await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML =
      '<div data-miga-key="hero-cta" style="position:absolute;left:40px;top:40px;width:160px;height:48px;padding:8px;background-color:rgb(241, 245, 249);">CTA</div>';
    const miga = createMigaFn({ root: stage, initialOpen: true });
    const before = miga.capture();
    const cta = stage.querySelector<HTMLElement>('[data-miga-key="hero-cta"]');
    if (cta !== null) {
      cta.style.left = '80px';
      cta.style.width = '220px';
      cta.style.padding = '16px';
      cta.style.backgroundColor = 'rgb(219, 234, 254)';
    }
    const diff = miga.compare(before, miga.capture());
    miga.show(diff);
    window.__migaInstance = miga;
    return diff.changes.length;
  });

  const overlay = page.locator('[data-miga-overlay="true"]');
  await expect(overlay.locator('.miga-list .miga-row')).toHaveCount(1);
  await expect(overlay.locator('.miga-detail .miga-swatch-fill')).toHaveCount(2);
  const detailState = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const deltaNames = Array.from(
      shadow?.querySelectorAll('.miga-detail .miga-delta-name') ?? [],
    ).map((el) => el.textContent?.trim() ?? '');
    const deltaText = shadow?.querySelector('.miga-detail .miga-delta-list')?.textContent ?? '';
    const techOpenBefore =
      shadow?.querySelector<HTMLDetailsElement>('details.miga-tech')?.open ?? null;
    return { deltaNames, deltaText, techOpenBefore };
  });
  await overlay.locator('details.miga-tech summary').click();
  const techState = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const details = shadow?.querySelector<HTMLDetailsElement>('details.miga-tech') ?? null;
    const bodyText = details?.querySelector('.miga-tech-body')?.textContent ?? '';
    window.__migaInstance?.dispose();
    return { open: details?.open === true, bodyText };
  });

  expect(rawChangeCount).toBe(3);
  expect(detailState.deltaNames).toEqual(['Padding', 'Background', 'Width', 'Position']);
  expect(detailState.deltaText).toContain('8px');
  expect(detailState.deltaText).toContain('16px');
  expect(detailState.deltaText).toContain('160px');
  expect(detailState.deltaText).toContain('220px');
  expect(detailState.deltaText).toContain('+60px');
  expect(detailState.deltaText).toContain('→ 40px');
  expect(detailState.deltaText).not.toMatch(/\b0px\b/);
  expect(detailState.techOpenBefore).toBe(false);
  expect(techState.open).toBe(true);
  expect(techState.bodyText).toContain('div[data-miga-key="hero-cta"]');
  expect(techState.bodyText).toContain('match: explicit-key');
  expect(errors).toEqual([]);
});

test('folds uniformly shifted sibling cards into a collapsible disclosure while keeping primary changes visible', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoFixture(page);
  await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = `
      <div data-miga-key="promo-banner" style="width:240px;height:24px;background:#fee2e2;">Promo</div>
      <div data-miga-key="card-1" style="width:240px;height:40px;">Card 1</div>
      <div data-miga-key="card-2" style="width:240px;height:40px;">Card 2</div>
      <div data-miga-key="card-3" style="width:240px;height:40px;">Card 3</div>
      <div data-miga-key="card-4" style="width:240px;height:40px;">Card 4</div>
      <aside data-miga-key="status-badge" style="position:absolute;left:300px;top:20px;width:120px;height:36px;padding:4px;background:#f3f4f6;">Status</aside>
    `;
    const miga = createMigaFn({ root: stage, initialOpen: true });
    const before = miga.capture();
    stage.querySelector('[data-miga-key="promo-banner"]')?.remove();
    const heroBanner = document.createElement('section');
    heroBanner.dataset.migaKey = 'hero-banner';
    heroBanner.style.cssText = 'width:240px;height:48px;background:#dcfce7;';
    heroBanner.textContent = 'Hero';
    stage.prepend(heroBanner);
    const badge = stage.querySelector<HTMLElement>('[data-miga-key="status-badge"]');
    if (badge !== null) {
      badge.style.padding = '12px';
    }
    const diff = miga.compare(before, miga.capture());
    miga.show(diff);
    window.__migaInstance = miga;
  });

  const overlay = page.locator('[data-miga-overlay="true"]');
  const primaryRows = overlay.locator('.miga-list > .miga-row-wrap .miga-row');
  const shiftToggle = overlay.locator('.miga-shift-toggle');
  await expect(primaryRows).toHaveCount(3);
  await expect(shiftToggle).toHaveCount(1);
  await expect(shiftToggle).toContainText('4 elements shifted');
  await expect(shiftToggle).toContainText('24px');
  await expect(shiftToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(overlay.locator('.miga-shift-items .miga-row')).toHaveCount(0);
  await shiftToggle.click();
  await expect(shiftToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(overlay.locator('.miga-shift-items .miga-row')).toHaveCount(4);
  const primaryLabels = await primaryRows.allTextContents();
  await page.evaluate(() => window.__migaInstance?.dispose());

  expect(primaryLabels.join(' ')).toContain('promo-banner');
  expect(primaryLabels.join(' ')).toContain('hero-banner');
  expect(primaryLabels.join(' ')).toContain('status-badge');
  expect(errors).toEqual([]);
});

test('flags a single element for agent prompt export while omitting unflagged items and sensitive input values', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  const secretInput = ['vault', 'secret', '9876'].join('-');
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoFixture(page);
  await page.evaluate((inputSecret) => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = `
      <div data-miga-key="primary-cta" style="width:160px;height:44px;padding:8px;">Save</div>
      <input data-miga-key="secret-field" value="${inputSecret}" style="width:180px;height:36px;padding:4px;" />
    `;
    const miga = createMigaFn({ root: stage, initialOpen: true });
    const before = miga.capture();
    const cta = stage.querySelector<HTMLElement>('[data-miga-key="primary-cta"]');
    if (cta !== null) cta.style.padding = '16px';
    const input = stage.querySelector<HTMLInputElement>('[data-miga-key="secret-field"]');
    if (input !== null) input.style.padding = '12px';
    const diff = miga.compare(before, miga.capture());
    miga.show(diff);
    window.__migaInstance = miga;
    window.__migaLastDiff = diff;
  }, secretInput);

  const overlay = page.locator('[data-miga-overlay="true"]');
  const ctaBtn = overlay.locator('.miga-cta-agent');
  const flagBtn = overlay.locator('.miga-row-wrap .miga-flag-btn[data-group-id="key:primary-cta"]');
  await expect(ctaBtn).toHaveText('Copy for Agent');
  await expect(flagBtn).toHaveAttribute('aria-pressed', 'false');
  await flagBtn.click();
  await expect(flagBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(ctaBtn).toHaveText('Copy for Agent (1 flagged)');
  const prompt = await page.evaluate(() => {
    const miga = window.__migaInstance;
    const diff = window.__migaLastDiff;
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const pressed = shadow?.querySelector<HTMLButtonElement>(
      '.miga-row-wrap .miga-flag-btn[aria-pressed="true"]',
    );
    const groupId = pressed?.dataset.groupId;
    if (miga === undefined || diff === undefined || groupId === undefined) {
      throw new Error('missing flagged export context');
    }
    const output = miga.exportAgentPrompt(diff, { flaggedGroupIds: [groupId] });
    miga.dispose();
    return output;
  });

  expect(prompt).toContain('## Flagged UI changes to review / revert');
  expect(prompt).toContain('**primary-cta**');
  expect(prompt).toContain('Padding 8px → 16px');
  expect(prompt).toContain('Unflagged: 1 other changed element omitted.');
  expect(prompt).not.toContain('secret-field');
  expect(prompt).not.toContain(secretInput);
  expect(errors).toEqual([]);
});

test('steps through bounded edit history without historical ghost marks and toggles pinned baseline comparison', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoFixture(page);
  await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = `
      <div data-miga-key="step-card-a" style="position:absolute;left:20px;top:20px;width:120px;height:44px;background:#dbeafe;">Card A</div>
      <div data-miga-key="step-card-b" style="position:absolute;left:20px;top:90px;width:120px;height:44px;background:#fef3c7;">Card B</div>
    `;
    const miga = createMigaFn({ root: stage, initialOpen: true });
    const snap0 = miga.capture();
    const cardA = stage.querySelector<HTMLElement>('[data-miga-key="step-card-a"]');
    if (cardA !== null) cardA.style.width = '180px';
    const snap1 = miga.capture();
    const cardB = stage.querySelector<HTMLElement>('[data-miga-key="step-card-b"]');
    if (cardB !== null) cardB.style.width = '200px';
    // Capture before the first show(): the overlay's first layout (42 ms idle, 443 ms at 8x CPU
    // throttling) would otherwise count against the capture's 100 ms budget and truncate snap2.
    const snap2 = miga.capture();
    miga.show(miga.compare(snap0, snap1));
    miga.show(miga.compare(snap1, snap2));
    window.__migaInstance = miga;
  });

  const overlay = page.locator('[data-miga-overlay="true"]');
  const stepLabel = overlay.locator('.miga-history-step');
  const historyBanner = overlay.locator('.miga-history-banner');
  const prevBtn = overlay.locator('button[aria-label="Previous edit"]');
  const latestBtn = historyBanner.locator('button', { hasText: 'Latest' });
  const baselineBtn = overlay.locator('.miga-baseline-btn');

  await expect(stepLabel).toHaveText('Edit 2 / 2');
  await expect(historyBanner).toBeHidden();
  await expect(overlay.locator('.miga-box')).toHaveCount(1);
  await expect(overlay.locator('.miga-list .miga-row')).toHaveCount(1);
  await expect(overlay.locator('.miga-list .miga-row')).toContainText('step-card-b');

  await prevBtn.click();
  await expect(stepLabel).toHaveText('Edit 1 / 2');
  await expect(historyBanner).toBeVisible();
  await expect(historyBanner).toContainText('Viewing historical Edit 1/2');
  await expect(overlay.locator('.miga-box')).toHaveCount(0);
  await expect(overlay.locator('.miga-list .miga-row')).toContainText('step-card-a');

  await latestBtn.click();
  await expect(stepLabel).toHaveText('Edit 2 / 2');
  await expect(historyBanner).toBeHidden();
  await expect(overlay.locator('.miga-box')).toHaveCount(1);

  await prevBtn.click();
  await expect(baselineBtn).toHaveText('Pin baseline');
  await expect(baselineBtn).toHaveAttribute('aria-pressed', 'false');
  await baselineBtn.click();
  await expect(baselineBtn).toHaveText('Since baseline');
  await expect(baselineBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(stepLabel).toHaveText('Since baseline (2)');
  await expect(historyBanner).toBeHidden();
  await expect(overlay.locator('.miga-box')).toHaveCount(2);
  await expect(overlay.locator('.miga-list .miga-row')).toHaveCount(2);
  const cumulativeLabels = await overlay.locator('.miga-list .miga-row').allTextContents();
  await page.evaluate(() => {
    const miga = window.__migaInstance;
    const stage = document.getElementById('stage');
    const cardB = stage?.querySelector<HTMLElement>('[data-miga-key="step-card-b"]') ?? null;
    if (miga === undefined || cardB === null) throw new Error('missing baseline timeout context');
    const beforeTimeout = miga.capture();
    cardB.style.width = '220px';
    const afterTimeout = miga.capture();
    miga.show(miga.compare(beforeTimeout, afterTimeout, { settleReason: 'timeout' }));
  });
  await expect(overlay.locator('.miga-notices')).toBeVisible();
  await expect(overlay.locator('.miga-notices')).toContainText('timed out');
  await baselineBtn.click();
  await expect(baselineBtn).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => window.__migaInstance?.dispose());

  expect(cumulativeLabels.join(' ')).toContain('step-card-a');
  expect(cumulativeLabels.join(' ')).toContain('step-card-b');
  expect(errors).toEqual([]);
});

test('supports 4K text zoom and left-handle drag-to-resize with clean disposal', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoFixture(page);
  await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML =
      '<div data-miga-key="zoom-card" style="width:160px;height:48px;padding:8px;">Zoom</div>';
    const miga = createMigaFn({ root: stage, initialOpen: true });
    const before = miga.capture();
    const card = stage.querySelector<HTMLElement>('[data-miga-key="zoom-card"]');
    if (card !== null) card.style.padding = '16px';
    miga.show(miga.compare(before, miga.capture()));
    window.__migaInstance = miga;
  });

  const overlay = page.locator('[data-miga-overlay="true"]');
  const scaleBefore = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const dock = shadow?.querySelector<HTMLElement>('.miga-dock') ?? null;
    return Number.parseFloat(dock?.style.getPropertyValue('--miga-scale') ?? '0');
  });
  await overlay.locator('button[aria-label="Increase text size"]').click();
  const scaleAfter = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot ?? null;
    const dock = shadow?.querySelector<HTMLElement>('.miga-dock') ?? null;
    return Number.parseFloat(dock?.style.getPropertyValue('--miga-scale') ?? '0');
  });
  const drawer = overlay.locator('.miga-drawer');
  const initialBox = await drawer.boundingBox();
  const handleBox = await overlay.locator('.miga-resize-left').boundingBox();
  if (initialBox === null || handleBox === null) {
    throw new Error('missing drawer or left resize handle bounding box');
  }
  const startX = handleBox.x + handleBox.width / 2;
  const startY = handleBox.y + handleBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX - 120, startY, { steps: 4 });
  await page.mouse.up();
  const resizedBox = await drawer.boundingBox();
  const hostsAfterDispose = await page.evaluate(() => {
    window.__migaInstance?.dispose();
    return document.querySelectorAll('[data-miga-overlay="true"]').length;
  });

  expect(scaleBefore).toBe(1);
  expect(scaleAfter).toBeGreaterThan(1);
  expect(resizedBox?.width ?? 0).toBeGreaterThan(initialBox.width + 80);
  expect(hostsAfterDispose).toBe(0);
  expect(errors).toEqual([]);
});

test('drags detail splitter upward to expand details pane and double-clicks to reset', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoFixture(page);
  await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = Array.from(
      { length: 8 },
      (_, i) =>
        `<div data-miga-key="item-${i}" style="width:180px;height:40px;padding:8px;margin-bottom:6px;">Item ${i}</div>`,
    ).join('');
    const miga = createMigaFn({ root: stage, initialOpen: true });
    const before = miga.capture();
    for (const el of stage.querySelectorAll<HTMLElement>('[data-miga-key]')) {
      el.style.padding = '16px';
    }
    miga.show(miga.compare(before, miga.capture()));
    window.__migaInstance = miga;
  });

  const overlay = page.locator('[data-miga-overlay="true"]');
  const detail = overlay.locator('.miga-detail');
  const splitter = overlay.locator('.miga-detail-splitter');
  const beforeDetail = await detail.boundingBox();
  const splitBox = await splitter.boundingBox();
  if (beforeDetail === null || splitBox === null) {
    throw new Error('missing detail pane or splitter bounding box');
  }

  const sx = splitBox.x + splitBox.width / 2;
  const sy = splitBox.y + splitBox.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx, sy - 110, { steps: 5 });
  await page.mouse.up();
  const expandedDetail = await detail.boundingBox();

  await splitter.dblclick();
  const resetDetail = await detail.boundingBox();

  await page.evaluate(() => window.__migaInstance?.dispose());

  expect(expandedDetail?.height ?? 0).toBeGreaterThan(beforeDetail.height + 70);
  expect(resetDetail?.height ?? 0).toBeLessThan(expandedDetail?.height ?? 0);
  expect(errors).toEqual([]);
});

test('declutters cascade wrapper/sibling marks at rest while preserving full export and spotlighting on hover', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoFixture(page);
  const exportedTotal = await page.evaluate(() => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) throw new Error('missing fixture');
    stage.innerHTML = `
      <div id="layout" style="display:flex;gap:16px;padding:12px;">
        <div id="items" style="width:260px;display:flex;flex-direction:column;gap:8px;">
          <div data-miga-key="shirt" style="padding:12px;border:1px solid #ccc;">
            <span class="title" style="display:block;">T-shirt</span>
          </div>
          <div data-miga-key="cap" style="padding:12px;border:1px solid #ccc;">Cap</div>
          <div data-miga-key="socks" style="padding:12px;border:1px solid #ccc;">Socks</div>
        </div>
        <div id="summary" style="width:220px;display:flex;flex-direction:column;gap:8px;">
          <div data-miga-key="sub">Subtotal</div>
          <div data-miga-key="ship">Shipping</div>
          <div data-miga-key="tot">Total</div>
          <button data-miga-key="cta" style="background:#252820;color:#fff;padding:8px;">Checkout</button>
        </div>
      </div>
    `;
    const miga = createMigaFn({ root: stage, initialOpen: false });
    const before = miga.capture();
    const shirt = stage.querySelector<HTMLElement>('[data-miga-key="shirt"]');
    if (shirt !== null) shirt.style.padding = '20px';
    const summary = stage.querySelector<HTMLElement>('#summary');
    const banner = document.createElement('div');
    banner.setAttribute('data-miga-key', 'free-shipping');
    banner.textContent = 'Free shipping';
    banner.style.padding = '8px';
    summary?.prepend(banner);
    const cta = stage.querySelector<HTMLElement>('[data-miga-key="cta"]');
    if (cta !== null) cta.style.backgroundColor = '#d9ea76';
    const diff = miga.compare(before, miga.capture());
    miga.show(diff);
    window.__migaInstance = miga;
    return miga.export(diff).summary.total;
  });

  const ambient = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot;
    return {
      boxes: shadow?.querySelectorAll('.miga-box').length ?? 0,
      pips: shadow?.querySelectorAll('.miga-badge-pip').length ?? 0,
      arrows: shadow?.querySelectorAll('.miga-arrow').length ?? 0,
    };
  });

  // Open drawer and hover the folded uniform-shift cluster toggle -> spotlights shifted items
  const overlay = page.locator('[data-miga-overlay="true"]');
  await overlay.locator('.miga-btn-primary').click();
  await overlay.locator('.miga-shift-toggle').first().hover();
  const hoverSpotlight = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay="true"]')?.shadowRoot;
    return {
      selectedBoxes: shadow?.querySelectorAll('.miga-box-selected').length ?? 0,
      arrows: shadow?.querySelectorAll('.miga-arrow').length ?? 0,
    };
  });

  await page.evaluate(() => window.__migaInstance?.dispose());

  expect(exportedTotal).toBeGreaterThanOrEqual(8);
  expect(ambient.boxes).toBe(3);
  expect(ambient.pips).toBe(3);
  expect(ambient.arrows).toBe(0);
  expect(hoverSpotlight.selectedBoxes).toBeGreaterThanOrEqual(3);
  expect(hoverSpotlight.arrows).toBeGreaterThanOrEqual(3);
  expect(errors).toEqual([]);
});
