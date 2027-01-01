// Real Chromium: Miga looks inside open shadow roots, and leaves the dev tools of each framework out.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { ExportReport, MigaInstance } from '@/index';

declare global {
  interface Window {
    __MIGA_SHADOW__?: { miga: MigaInstance; root: ShadowRoot };
  }
}

const DIST_DIR = resolve(import.meta.dirname, '../../dist');
const HTML = `<!doctype html>
<html lang="en">
  <body style="margin: 0; color: rgb(20, 20, 20)">
    <p id="intro">Intro</p>
    <my-card id="card"><b id="title" slot="title">Title</b><i id="lost">Not slotted</i></my-card>
  </body>
</html>`;
const CARD = `<style>
    :host { display: block; }
    button { display: block; width: 90px; height: 30px; }
    .bar { width: 40px; height: 4px; background: red; }
    @keyframes slide { to { transform: translateX(80px); } }
  </style>
  <style id="edit"></style>
  <slot name="title"></slot><button>Private label</button><div class="bar"></div>`;

async function open(page: Page): Promise<void> {
  await page.route('http://miga.test/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    await (pathname.endsWith('.js')
      ? route.fulfill({
          contentType: 'text/javascript',
          body: readFileSync(resolve(DIST_DIR, `.${pathname}`), 'utf8'),
        })
      : route.fulfill({ contentType: 'text/html', body: HTML }));
  });
  await page.goto('http://miga.test/');
  await page.evaluate(async (card) => {
    const entry = '/index.js';
    const { createMiga } = (await import(entry)) as typeof import('@/index');
    const root = document.querySelector('#card')?.attachShadow({ mode: 'open' });
    if (root) {
      root.innerHTML = card;
      window.__MIGA_SHADOW__ = { miga: createMiga(), root };
    }
  }, CARD);
}

async function report(page: Page, css: string, html = ''): Promise<ExportReport> {
  return page.evaluate(
    async ([rules, markup]) => {
      const env = window.__MIGA_SHADOW__;
      const style = env?.root.querySelector('#edit');
      if (!env || !style) throw new Error('not ready');
      const before = env.miga.capture();
      style.textContent = rules ?? '';
      document.body.insertAdjacentHTML('beforeend', markup ?? '');
      for (const host of document.querySelectorAll('nextjs-portal, vite-error-overlay')) {
        host.attachShadow({ mode: 'open' }).innerHTML =
          '<div style="position: fixed; top: 0; height: 50px">Compiling</div>';
      }
      await env.miga.waitForSettle({ quietMs: 40 }).promise;
      return env.miga.export(env.miga.compare(before, env.miga.capture()));
    },
    [css, html] as const,
  );
}

test('reports an edit inside an open shadow root once, without its text', async ({ page }) => {
  await open(page);
  const edited = await report(page, 'button { background: lime; width: 120px }');
  const inherited = await report(page, ':host { color: blue }');

  expect(edited.changes.map((change) => [change.kind, change.selector])).toEqual([
    ['resized', 'my-card#card::shadow > button:nth-of-type(1)'],
    ['style-changed', 'my-card#card::shadow > button:nth-of-type(1)'],
  ]);
  expect(JSON.stringify(edited)).not.toMatch(/Private|Title|slotted/);
  const own = inherited.changes.filter((change) => change.derivedFromAncestorId === null);
  expect(own.map((change) => change.selector)).toContain('my-card#card');
  expect(own.map((change) => change.selector)).not.toContain('b#title');
});

test('waits for transitions inside a shadow root and ignores its endless animations', async ({
  page,
}) => {
  await open(page);
  const grown = await report(page, '.bar { transition: width 300ms; width: 140px }');
  const spinning = '.bar { animation: slide 300ms linear infinite }';
  await report(page, spinning);
  const quiet = await report(page, `${spinning} button { opacity: 0.5 }`);
  // The host is in the page, and the rule that animates it is in its shadow root.
  const turning = `@keyframes turn { to { --turn: 360deg } }
    :host { animation: turn 900ms linear infinite; background: conic-gradient(from var(--turn), red, blue) }`;
  await page.evaluate(() =>
    CSS.registerProperty({
      name: '--turn',
      syntax: '<angle>',
      inherits: true,
      initialValue: '0deg',
    }),
  );
  await report(page, turning);
  const turned = await report(page, turning);

  expect(grown.changes.find((change) => change.kind === 'resized')?.dw).toBe(100);
  expect(quiet.changes.map((change) => change.selector)).toEqual([
    'my-card#card::shadow > button:nth-of-type(1)',
  ]);
  expect(turned.changes).toEqual([]);
});

test('leaves the panels of Next.js and Vite out', async ({ page }) => {
  await open(page);
  const panels = await report(
    page,
    '',
    '<nextjs-portal></nextjs-portal><vite-error-overlay></vite-error-overlay>',
  );

  expect(panels.changes).toEqual([]);
});

test('keeps capturing a page with thousands of animated shadow roots', async ({ page }) => {
  await open(page);
  const captured = await page.evaluate(() => {
    const host = '<x-dot></x-dot>';
    document.body.insertAdjacentHTML('beforeend', host.repeat(4000));
    for (const element of document.querySelectorAll('x-dot')) {
      element.attachShadow({ mode: 'open' }).innerHTML =
        '<style>@keyframes o { 50% { opacity: 0 } } i { animation: o 1s infinite }</style><i>.</i>';
    }
    document.body.getBoundingClientRect();
    return window.__MIGA_SHADOW__?.miga.capture();
  });

  expect(captured?.nodes.length).toBeGreaterThan(100);
  expect(captured?.truncation.truncated).toBe(true);
});
