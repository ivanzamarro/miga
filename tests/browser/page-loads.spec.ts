// Real Chromium: a diff between two page loads says the same as watching the same edit happen live.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, test } from '@playwright/test';
import { compareSnapshots } from '@/core';
import type { Diff, Snapshot } from '@/core/types';

const DIST_DIR = resolve(import.meta.dirname, '../../dist');
const CARDS = Array.from({ length: 24 }, (_, index) => {
  const text = `Some description ${'word '.repeat(index % 7)}`;
  return `<article class="card"><h3>Product ${index}</h3><p>${text}</p><button>Buy</button></article>`;
});

function buildPage({ css = '', banner = '', cards = CARDS, shop = '<a>Shop</a>' } = {}): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <style>
      body { margin: 0; font: 16px/24px Arial; }
      header { display: flex; gap: 16px; padding: 16px; }
      main { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; padding: 16px; }
      .card, .tile { padding: 12px; border: 1px solid #ccc; }
      .card button { padding: 8px 12px; border: 0; background: #245; }
      ${css}
    </style>
  </head>
  <body><header><a>Home</a>${shop}<a>Help</a></header>${banner}<main>${cards.join('')}</main><footer>Footer</footer></body>
</html>`;
}

async function open(browser: Browser, html: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.route('http://miga.test/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    await (pathname.endsWith('.js')
      ? route.fulfill({
          contentType: 'text/javascript',
          body: readFileSync(resolve(DIST_DIR, `.${pathname}`), 'utf8'),
        })
      : route.fulfill({ contentType: 'text/html', body: html }));
  });
  await page.goto('http://miga.test/');
  return page;
}

/** Each string of code runs in the page before its capture. */
async function capture(browser: Browser, html: string, steps = ['']): Promise<Snapshot[]> {
  const page = await open(browser, html);
  const snapshots = await page.evaluate(async (codes) => {
    const entry = '/index.js';
    const { createMiga } = (await import(entry)) as typeof import('@/index');
    const miga = createMiga();
    const taken = codes.map((code) => {
      new Function(code)();
      return miga.capture();
    });
    miga.dispose();
    return taken;
  }, steps);
  await page.close();
  return snapshots;
}

function describeChanges(diff: Diff): string[] {
  return diff.changes
    .map(({ kind, selector, dx, dy, dw, dh, styleDeltas, derivedFromAncestorId }) =>
      JSON.stringify([kind, selector, dx, dy, dw, dh, styleDeltas, derivedFromAncestorId !== null]),
    )
    .sort();
}

async function compareBothWays(browser: Browser, liveEdit: string, editedHtml: string) {
  const [[before, after], [first], [second]] = await Promise.all([
    capture(browser, buildPage(), ['', liveEdit]),
    capture(browser, buildPage()),
    capture(browser, editedHtml),
  ]);
  if (!before || !after || !first || !second) throw new Error('missing snapshot');
  const options = { settleReason: 'manual' } as const;
  return {
    live: compareSnapshots(before, after, options),
    loads: compareSnapshots(first, second, options),
  };
}

const addCss = (css: string) =>
  `document.head.insertAdjacentHTML('beforeend', '<style>${css}</style>')`;

for (const [name, liveEdit, editedHtml] of [
  ['nothing', '', buildPage()],
  ...[
    '.card button{padding:12px}',
    '.card h3{color:red}',
    'main{grid-template-columns:repeat(3,1fr)}',
  ].map((css) => [css, addCss(css), buildPage({ css })] as const),
  [
    'a new banner',
    `document.querySelector('header').insertAdjacentHTML('afterend', '<div>Sale</div>')`,
    buildPage({ banner: '<div>Sale</div>' }),
  ],
  ['a removed link', `document.querySelectorAll('header a')[1].remove()`, buildPage({ shop: '' })],
  [
    'a renamed class that changes the layout',
    `${addCss('.tile{padding:20px}')};document.querySelectorAll('.card').forEach((card) => { card.className = 'tile'; })`,
    buildPage({
      css: '.tile{padding:20px}',
      cards: CARDS.map((card) => card.replace('"card"', '"tile"')),
    }),
  ],
] as const) {
  test(`two page loads tell the same as the live page: ${name}`, async ({ browser }) => {
    const { live, loads } = await compareBothWays(browser, liveEdit, editedHtml);

    expect(describeChanges(loads)).toEqual(describeChanges(live));
    expect(loads.changes.filter((change) => change.ambiguous)).toEqual([]);
  });
}

test('two page loads tell nothing when only the ids that React numbers shift', async ({
  browser,
}) => {
  const pageFrom = (first: number): string =>
    buildPage({
      cards: CARDS.map((card, index) => card.replace('<h3', `<h3 id=":r${first + index}:"`)),
    });

  const [[before], [after]] = await Promise.all([
    capture(browser, pageFrom(0)),
    capture(browser, pageFrom(1)),
  ]);

  expect(before && after && compareSnapshots(before, after).changes).toEqual([]);
});

test('two page loads never state a guess as a fact when one of many like cards goes', async ({
  browser,
}) => {
  const { live, loads } = await compareBothWays(
    browser,
    `document.querySelectorAll('.card')[4].remove()`,
    buildPage({ cards: CARDS.toSpliced(4, 1) }),
  );
  const truth = new Set(describeChanges(live));
  const sure = { ...loads, changes: loads.changes.filter((change) => !change.ambiguous) };

  expect(loads.changes.length).toBeGreaterThan(0);
  expect(describeChanges(sure).filter((change) => !truth.has(change))).toEqual([]);
});
