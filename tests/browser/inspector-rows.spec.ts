// Real Chromium inspector list tests: rows are built only while open and reused across updates.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { createMiga, Diff, MigaInstance } from '@/index';

declare global {
  interface Window {
    __migaCreate?: typeof createMiga;
    __migaInstance?: MigaInstance;
    __rowsDiff?: (changedCount: number) => Diff;
    __knownRows?: Set<Element>;
  }
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const DIST_DIR = resolve(REPO_ROOT, 'dist');
const CARD_COUNT = 30;

const SHELL_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>body { margin: 0; font-family: system-ui, sans-serif; }</style>
  </head>
  <body>
    <main id="stage" style="height: 1600px"></main>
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
  await page.evaluate((cardCount) => {
    const createMigaFn = window.__migaCreate;
    const stage = document.getElementById('stage');
    if (createMigaFn === undefined || stage === null) {
      throw new Error('missing fixture');
    }
    for (let i = 0; i < cardCount; i += 1) {
      const card = document.createElement('div');
      card.dataset.migaKey = `card-${i}`;
      card.style.cssText = 'width: 160px; height: 20px; padding: 4px;';
      stage.append(card);
    }
    const miga = createMigaFn({ root: stage });
    const before = miga.capture();
    window.__migaInstance = miga;
    window.__rowsDiff = (changedCount) => {
      for (const [index, card] of [...stage.children].entries()) {
        (card as HTMLElement).style.padding = index < changedCount ? '12px' : '4px';
      }
      return miga.compare(before, miga.capture());
    };
  }, CARD_COUNT);
  return errors;
}

function showDiff(page: Page, changedCount: number): Promise<number> {
  return page.evaluate((count) => {
    const miga = window.__migaInstance;
    const diff = window.__rowsDiff?.(count);
    if (miga === undefined || diff === undefined) {
      throw new Error('missing fixture');
    }
    miga.show(diff);
    const shadow = document.querySelector('[data-miga-overlay]')?.shadowRoot;
    return shadow?.querySelectorAll('.miga-row').length ?? -1;
  }, changedCount);
}

function listRows(page: Page): Promise<{ labels: string[]; created: number }> {
  return page.evaluate(() => {
    const rows = [
      ...(document
        .querySelector('[data-miga-overlay]')
        ?.shadowRoot?.querySelectorAll('.miga-row') ?? []),
    ];
    const known = window.__knownRows ?? new Set<Element>();
    window.__knownRows = new Set(rows);
    return {
      labels: rows.map((row) => row.querySelector('.miga-row-label')?.textContent ?? ''),
      created: rows.filter((row) => !known.has(row)).length,
    };
  });
}

interface RowStates {
  readonly selected: string[];
  readonly flagged: string[];
  readonly consistent: boolean;
}

// Selected and flagged labels in the list, and whether every row's class, text and ARIA agree.
async function rowStates(page: Page): Promise<RowStates> {
  const rows = await page.evaluate(() =>
    [
      ...(document
        .querySelector('[data-miga-overlay]')
        ?.shadowRoot?.querySelectorAll('.miga-list .miga-row-wrap') ?? []),
    ].map((wrap) => ({
      label: wrap.querySelector('.miga-row-label')?.textContent ?? '',
      selected: wrap.querySelector('.miga-row')?.getAttribute('aria-selected') === 'true',
      selectedClass: wrap.classList.contains('miga-row-wrap-selected'),
      flagged: wrap.querySelector('.miga-flag-btn')?.getAttribute('aria-pressed') === 'true',
      flagText: wrap.querySelector('.miga-flag-btn')?.textContent,
      flagLabel: wrap.querySelector('.miga-flag-btn')?.getAttribute('aria-label'),
    })),
  );
  return {
    selected: rows.filter((row) => row.selected).map((row) => row.label),
    flagged: rows.filter((row) => row.flagged).map((row) => row.label),
    consistent: rows.every(
      (row) =>
        row.selectedClass === row.selected &&
        row.flagText === (row.flagged ? 'Flagged' : 'Flag') &&
        row.flagLabel === `${row.flagged ? 'Unflag' : 'Flag'} ${row.label}`,
    ),
  };
}

function disposeFixture(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    window.__migaInstance?.dispose();
    return document.querySelector('[data-miga-overlay]') === null;
  });
}

test('builds no inspector rows while closed and builds the latest rows on open', async ({
  page,
}) => {
  const errors = await openFixture(page);
  const inspect = page.locator('.miga-pill .miga-btn-primary');

  const rowsWhileClosed = await showDiff(page, CARD_COUNT);
  await inspect.click();
  const firstOpen = await listRows(page);
  await inspect.click();
  const rowsAfterClosedShow = await showDiff(page, 10);
  await inspect.click();
  const reopened = await listRows(page);
  const disposed = await disposeFixture(page);

  expect(rowsWhileClosed).toBe(0);
  expect(firstOpen.labels).toHaveLength(CARD_COUNT);
  expect(rowsAfterClosedShow).toBe(0);
  expect(reopened.labels).toEqual(Array.from({ length: 10 }, (_, i) => `card-${i}`));
  expect(disposed).toBe(true);
  expect(errors).toEqual([]);
});

test('reuses every row when selecting, flagging, and moving with the keyboard', async ({
  page,
}) => {
  const errors = await openFixture(page);
  await showDiff(page, CARD_COUNT);
  await page.locator('.miga-pill .miga-btn-primary').click();
  await listRows(page);
  const rows = page.locator('.miga-list .miga-row');
  const flags = page.locator('.miga-list .miga-flag-btn');

  await rows.nth(3).click();
  await flags.nth(5).click();
  const flagState = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay]')?.shadowRoot;
    const flag = shadow?.querySelectorAll('.miga-list .miga-flag-btn')[5];
    return {
      focused: flag !== undefined && shadow?.activeElement === flag,
      pressed: flag?.getAttribute('aria-pressed'),
      text: flag?.textContent,
    };
  });
  await page.keyboard.press('ArrowDown');
  const afterArrow = await page.evaluate(() => {
    const shadow = document.querySelector('[data-miga-overlay]')?.shadowRoot;
    const selected = [...(shadow?.querySelectorAll('.miga-row[aria-selected="true"]') ?? [])];
    return {
      selected: selected.map((row) => row.querySelector('.miga-row-label')?.textContent),
      focusedIsSelected: selected.length === 1 && shadow?.activeElement === selected[0],
    };
  });
  await page.locator('.miga-pill .miga-btn-primary').click();
  await page.locator('.miga-pill .miga-btn-primary').click();
  const reopenedFlag = await flags.nth(5).getAttribute('aria-pressed');
  const { created } = await listRows(page);
  const disposed = await disposeFixture(page);

  expect(flagState).toEqual({ focused: true, pressed: 'true', text: 'Flagged' });
  expect(afterArrow).toEqual({ selected: ['card-4'], focusedIsSelected: true });
  expect(reopenedFlag).toBe('true');
  expect(created).toBe(0);
  expect(disposed).toBe(true);
  expect(errors).toEqual([]);
});

test('keeps reused rows showing the current selection and flags across filters, clusters, and new diffs', async ({
  page,
}) => {
  const errors = await openFixture(page);
  await showDiff(page, 10);
  await page.locator('.miga-pill .miga-btn-primary').click();
  const list = page.locator('.miga-list');
  const movedChip = page.locator('.miga-chip[data-kind="moved"]');
  const allChip = page.locator('.miga-chip').first();
  const clusterToggle = page.locator('.miga-shift-toggle');

  await list.locator('.miga-flag-btn').nth(2).click();
  await list.locator('.miga-row').nth(0).click();
  await movedChip.click();
  const filtered = await rowStates(page);
  await allChip.click();
  const unfiltered = await rowStates(page);
  await clusterToggle.click();
  await page.locator('.miga-shift-items .miga-row').nth(0).click();
  await page.locator('.miga-shift-items .miga-flag-btn').nth(1).click();
  await clusterToggle.click();
  await clusterToggle.click();
  const reexpanded = await rowStates(page);
  await showDiff(page, 12);
  const nextDiff = await rowStates(page);
  const disposed = await disposeFixture(page);

  expect(filtered.selected).toHaveLength(1);
  expect(filtered.selected).not.toContain('card-0');
  expect(unfiltered).toEqual({
    selected: filtered.selected,
    flagged: ['card-2'],
    consistent: true,
  });
  expect(reexpanded).toEqual({
    selected: ['card-10'],
    flagged: ['card-2', 'card-11'],
    consistent: true,
  });
  expect(nextDiff).toEqual({
    selected: ['card-10'],
    flagged: ['card-2', 'card-11'],
    consistent: true,
  });
  expect(disposed).toBe(true);
  expect(errors).toEqual([]);
});
