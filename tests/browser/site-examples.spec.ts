// The sample outputs on the site, compared with what Miga prints for a page and an edit like the ones
// each recipe describes. Nobody writes a sample by hand.
import { existsSync, readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type * as nextAdapter from '@/adapters/next';
import type * as miga from '@/index';
import { readAsAgent } from './agent-read';
import { findRecipe, REPO_ROOT } from './public-example';

// No server listens here: every request is answered below. `localhost` may use the clipboard.
const ORIGIN = 'http://localhost:4747';
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
};

interface WithMiga {
  /** Shows, as one update, what changed since the last one, and returns it as an agent reads it. */
  readonly update: (css: string, run?: string) => string;
}

declare global {
  interface Window {
    __EXAMPLE__?: WithMiga;
  }
}

async function serve(page: Page, dir: string, html?: string): Promise<void> {
  await page.route(/^https?:/, (route) => {
    const { origin, pathname } = new URL(route.request().url());
    const file = resolve(REPO_ROOT, dir, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (html !== undefined && pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    return origin === ORIGIN && existsSync(file)
      ? route.fulfill({ contentType: TYPES[extname(file)] ?? '', body: readFileSync(file) })
      : route.fulfill({ body: '' });
  });
  await page.goto(ORIGIN);
}

async function openPage(page: Page, css: string, body: string): Promise<void> {
  await serve(
    page,
    'dist',
    `<!doctype html><meta charset="utf-8">
     <style>
       body { margin: 0; font: 16px/24px sans-serif; }
       button { border: 0; font: inherit; line-height: 24px; }
       h1, p { margin: 0; }
       ${css}
     </style>${body}`,
  );
}

async function startMiga(page: Page, initialOpen = true): Promise<void> {
  await page.evaluate(async (initialOpen) => {
    const { createMiga } = (await import('/index.js' as string)) as typeof miga;
    const instance = createMiga({ initialOpen });
    let before = instance.capture();
    window.__EXAMPLE__ = {
      update(css, run = ''): string {
        const style = document.createElement('style');
        style.append(css);
        document.head.append(style);
        new Function(run)();
        const after = instance.capture();
        const diff = instance.compare(before, after);
        instance.show(diff);
        before = after;
        return instance.exportAgentPrompt(diff);
      },
    };
  }, initialOpen);
}

async function readPanel(page: Page): Promise<string> {
  await page.locator('[data-miga-overlay] .miga-row').first().waitFor();
  return page.evaluate(() => {
    const root = document.querySelector('[data-miga-overlay]')?.shadowRoot;
    const read = (selector: string, from: ParentNode | null | undefined = root): string =>
      from?.querySelector(selector)?.textContent ?? '';
    const rows = [...(root?.querySelectorAll('.miga-row-wrap') ?? [])].map(
      (row) =>
        `${read('.miga-row-sym', row)} ${read('.miga-row-label', row)}  ${read('.miga-row-chips', row)}  [${read('.miga-flag-btn', row)}]`,
    );
    return [
      `${read('.miga-title')}   ‹ ${read('.miga-history-step')} ›`,
      '',
      ...rows,
      '',
      `[${read('.miga-cta-agent')}]`,
    ].join('\n');
  });
}

const squeeze = (text: string): string => text.replace(/ +/g, ' ');

test('01 · CSS cascade', async ({ page }) => {
  await openPage(
    page,
    `:root { --btn-pad: 10px; --btn-radius: 8px; }
     .btn, .pill { padding: var(--btn-pad); border-radius: var(--btn-radius); }
     .badge { display: inline-block; padding: 2px 8px; border-radius: var(--btn-radius); }
     article { height: 1000px; }`,
    `<section class="hero"><h1>New arrivals</h1><button class="btn" data-miga-key="hero-cta">Shop now</button></section>
     <section id="reviews">
       <article data-miga-key="review-card-1"><p>Great shirt</p></article>
       <article data-miga-key="review-card-2"><p>Fits well</p><span class="badge">Verified</span></article>
     </section>
     <footer class="site-footer"><button class="pill">Newsletter</button></footer>`,
  );
  await startMiga(page);

  const prompt = await page.evaluate(() =>
    window.__EXAMPLE__?.update(':root { --btn-pad: 16px; --btn-radius: 999px; }'),
  );

  expect(prompt).toBe(findRecipe('cascade').output);
});

test('02 · human review', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openPage(
    page,
    `header { height: 48px; } .checkout { display: block; margin-top: 12px; }`,
    `<header data-miga-key="shop-header"><span data-miga-key="promo-pill">New</span></header>
     <main data-miga-key="cart"><p class="total">Total</p><button class="checkout" data-miga-key="checkout-cta">Checkout</button><p class="note">Free returns</p></main>`,
  );
  await startMiga(page);
  await page.evaluate(() =>
    window.__EXAMPLE__?.update(
      '.checkout { margin-top: 28px; }',
      `document.querySelector('[data-miga-key="promo-pill"]').remove();
       const button = document.createElement('button');
       button.dataset.migaKey = 'filter-drawer-btn';
       button.append('Filter');
       document.querySelector('header').append(button);`,
    ),
  );

  await page.getByRole('button', { name: 'Flag promo-pill', exact: true }).click();
  await page.getByRole('button', { name: 'Flag checkout-cta', exact: true }).click();
  const panel = await readPanel(page);
  await page.getByRole('button', { name: 'Copy for Agent (2 flagged)' }).click();
  const brief = await page.evaluate(() => navigator.clipboard.readText());

  const recipe = findRecipe('review');
  expect(squeeze(panel)).toBe(squeeze(recipe.output));
  expect(recipe.input).toContain(brief);
});

test('03 · agent loop', async ({ page }) => {
  await openPage(
    page,
    `.summary { width: 320px; } .summary-row { padding: 12px; }`,
    `<aside class="summary" data-miga-key="cart-summary">
       <div class="summary-row">Total</div>
       <button data-miga-key="checkout-cta">Checkout</button>
     </aside>`,
  );
  await page.evaluate(async () => {
    const { startMigaNext } = (await import('/adapters/next.js' as string)) as typeof nextAdapter;
    startMigaNext();
  });

  await page.evaluate(() => {
    const style = document.createElement('style');
    style.append('.summary-row { padding: 8px; }');
    document.head.append(style);
  });
  const read = await readAsAgent(page, 0);

  const sample = JSON.parse(findRecipe('agent').output);
  // These two are different every time.
  sample.status.sessionId = read.status.sessionId;
  sample.status.update.ageMs = read.status.update.ageMs;
  expect(read).toMatchObject(sample);
});

test('04 · responsive', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(
    page,
    `.shop-topbar { display: flex; flex-direction: column; padding: 16px; }
     .shop-topbar button { padding: 0; }`,
    `<header class="shop-topbar" data-miga-key="shop-topbar"><button data-miga-key="mobile-filter-chip">Filter</button></header>
     <main><h1>New arrivals</h1><p class="lead">48 items</p></main>`,
  );
  await startMiga(page);

  const prompt = await page.evaluate(() =>
    window.__EXAMPLE__?.update(
      '@media (max-width: 640px) { .shop-topbar { padding: 10px; } .shop-topbar button { display: none; } }',
    ),
  );

  expect(prompt).toBe(findRecipe('responsive').output);
});

test('05 · time travel', async ({ page }) => {
  await openPage(
    page,
    `.card { padding: 16px; background: #fff; } .card-price { display: block; font-size: 14px; }`,
    `<article class="card"><span class="card-price">29,95 €</span></article>`,
  );
  await startMiga(page, false);
  await page.evaluate(() => window.__EXAMPLE__?.update('.card { background: #fafafa; }'));
  // As the tip of the recipe says, and with the panel closed, as the adapters leave it.
  await page.getByRole('button', { name: 'Inspect' }).click();
  await page.getByRole('button', { name: 'Pin baseline' }).click();
  await page.evaluate(() => {
    // The refactor goes back and forth, and one value does not come back.
    for (const css of [
      '.card { padding: 12px; }',
      '.card { background: #fff; }',
      '.card-price { font-size: 16px; }',
      '.card { color: #222; }',
      '.card { padding: 16px; color: inherit; }',
    ]) {
      window.__EXAMPLE__?.update(css);
    }
  });

  expect(squeeze(await readPanel(page))).toBe(squeeze(findRecipe('history').output));
});

test('the brief in the quick start, copied from the playground of the site', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await serve(page, 'dist-site');
  for (const button of ['#btn-add', '#btn-remove', '#btn-spacing']) {
    await page.locator(button).click();
  }

  for (const name of ['cart-item-shirt', 'cart-item-socks', 'free-shipping']) {
    const row = page.locator('.change-row', {
      has: page.locator('.change-row-target', { hasText: name }),
    });
    await row.getByRole('button', { name: 'Flag', exact: true }).click();
  }
  await page.locator('#btn-copy-agent').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());

  await expect(page.locator('#sample-brief')).toHaveText(copied);
});
