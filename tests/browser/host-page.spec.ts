// The overlay floats over the page of somebody else: it must not move it, whatever its CSS says, nor
// lose its own look.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type * as miga from '@/index';

const DIST = resolve(import.meta.dirname, '../../dist');

async function open(page: Page, css: string, headers: Record<string, string> = {}): Promise<void> {
  await page.route('http://miga.test/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('.js')) {
      const body = readFileSync(resolve(DIST, `.${pathname}`), 'utf8');
      return route.fulfill({ contentType: 'text/javascript', body });
    }
    return pathname === '/app.css'
      ? route.fulfill({ contentType: 'text/css', body: css })
      : route.fulfill({
          contentType: 'text/html',
          headers,
          body: `<!doctype html><link rel="stylesheet" href="/app.css"><main class="card">Cart</main>`,
        });
  });
  await page.goto('http://miga.test/');
}

/** One change of color, shown by Miga. Returns what the next capture sees since before the edit. */
function editColor(page: Page): Promise<{ brief: string; panel: string }> {
  return page.evaluate(async () => {
    const { createMiga } = (await import('/index.js' as string)) as typeof miga;
    const instance = createMiga({ initialOpen: true });
    const before = instance.capture();
    const card = document.querySelector<HTMLElement>('.card');
    card?.style.setProperty('color', 'rgb(200, 0, 0)');
    instance.show(instance.compare(before, instance.capture()));
    const root = document.querySelector('[data-miga-overlay]')?.shadowRoot;
    const dock = root?.querySelector('.miga-dock');
    return {
      brief: instance.exportAgentPrompt(instance.compare(before, instance.capture())),
      panel: getComputedStyle(dock ?? document.body).position,
    };
  });
}

for (const [name, css] of [
  ['a grid', 'body { display: grid; place-items: center; min-height: 100vh; gap: 20px; }'],
  [
    'a centered column',
    'body { display: flex; flex-direction: column; min-height: 100vh; justify-content: center; gap: 24px; }',
  ],
  [
    'a rule for every div',
    'body > div { position: relative !important; display: block; height: 80px; margin: 40px; } body { display: grid; align-content: end; min-height: 100vh; }',
  ],
  ['a rule for its last child', 'body > :not(:last-child) { margin-bottom: 30px; }'],
] as const) {
  test(`does not move the page when its body has ${name}`, async ({ page }) => {
    await open(page, css);

    const { brief } = await editColor(page);

    expect(brief).toMatch(/^## Observed UI changes \(1 element\)\n.*: Color /);
    expect(brief).not.toMatch(/Moved|Width|Height|Size/);
  });
}

test('stays in the window when the body is moved and scaled', async ({ page }) => {
  await open(page, 'body { margin: 30px; transform: translate(20px, 10px) scale(0.5); }');

  await editColor(page);

  const dock = await page.locator('.miga-dock').boundingBox();
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  expect((dock?.x ?? 0) + (dock?.width ?? 0)).toBeGreaterThan(width - 60);
  expect((dock?.y ?? 0) + (dock?.height ?? 0)).toBeGreaterThan(height - 60);
});

test('keeps its look on a page that forbids inline styles', async ({ page }) => {
  await open(page, 'body { margin: 0; }', {
    'content-security-policy': "default-src 'self'; style-src 'self'",
  });

  const { panel } = await editColor(page);

  expect(panel).toBe('fixed');
});

test('never reads the address inside an SVG paint', async ({ page }) => {
  await open(page, '');

  const exported = await page.evaluate(async () => {
    const { createMiga } = (await import('/index.js' as string)) as typeof miga;
    document.body.innerHTML = '<svg width="40" height="40"><rect width="40" height="40"/></svg>';
    const rect = document.querySelector('rect');
    const instance = createMiga();
    const before = instance.capture();
    for (const paint of ['fill', 'stroke']) {
      rect?.style.setProperty(paint, `url("${location.href}?session=QUERYSECRET#${paint}")`);
    }
    const diff = instance.compare(before, instance.capture());
    return instance.exportAgentPrompt(diff) + JSON.stringify(instance.export(diff));
  });

  expect(exported).toContain('url([redacted:');
  expect(exported).not.toMatch(/QUERYSECRET|miga\.test/);
});
