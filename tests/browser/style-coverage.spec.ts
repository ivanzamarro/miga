// Real Chromium: every visible style edit is reported once, without noise from inheritance or animation.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { createMiga, ExportReport } from '@/index';

declare global {
  interface Window {
    __MIGA_STYLES__?: typeof createMiga;
  }
}

const DIST_DIR = resolve(import.meta.dirname, '../../dist');
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const HTML = `<!doctype html>
<html lang="en">
  <head>
    <style>
      body { margin: 0; font: 16px/24px Arial, sans-serif; color: rgb(20, 20, 20); }
      #box { position: relative; box-sizing: border-box; width: 200px; height: 60px; }
      #photo { display: block; width: 80px; height: 40px; }
      #img-bg { height: 40px; background-image: url("/hero.png?token=secret-a"); }
      ul { margin: 0; }
      .badge { position: relative; width: 60px; height: 20px; }
      .badge::after { content: "NEW"; position: absolute; top: 0; right: 0; width: 8px; height: 8px; background: red; }
      @keyframes pulse { 50% { opacity: 0.3; } }
      @keyframes spin { to { transform: rotate(360deg); } }
      .pulse { animation: pulse 400ms linear infinite; }
      .spin { animation: spin 400ms linear infinite; width: 40px; height: 10px; }
    </style>
    <style id="edit"></style>
  </head>
  <body>
    <div id="box">Box text</div>
    <img id="photo" alt="" src="${PIXEL}">
    <div id="img-bg"></div>
    <ul><li id="item">Item</li></ul>
    <svg id="icon" width="20" height="20"><path id="shape" d="M0 0h20v20H0z"></path></svg>
    <div class="badge" id="badge"></div>
    <div id="motion">Motion</div>
    <section id="deep"><p><b id="leaf">Leaf</b></p></section>
  </body>
</html>`;

async function open(page: Page): Promise<void> {
  await page.route('http://miga.test/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') {
      await route.fulfill({ contentType: 'text/html', body: HTML });
    } else if (pathname.endsWith('.js')) {
      const body = readFileSync(resolve(DIST_DIR, `.${pathname}`), 'utf8');
      await route.fulfill({ contentType: 'text/javascript', body });
    } else {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto('http://miga.test/');
  await page.evaluate(async () => {
    const entry = '/index.js';
    const lib = (await import(entry)) as { createMiga: typeof createMiga };
    window.__MIGA_STYLES__ = lib.createMiga;
  });
}

// Captures, applies the edit, captures again, and returns the JSON report an agent would read.
function report(page: Page, css: string, start = '', waitMs = 0): Promise<ExportReport> {
  return page.evaluate(
    async ([before, after, wait]) => {
      const create = window.__MIGA_STYLES__;
      const sheet = document.getElementById('edit');
      if (create === undefined || sheet === null) {
        throw new Error('fixture is not ready');
      }
      sheet.textContent = before;
      const miga = create();
      // A scroll-driven animation starts with the next frame.
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const first = miga.capture();
      await new Promise((done) => setTimeout(done, wait));
      sheet.textContent = after;
      const diff = miga.compare(first, miga.capture());
      const json = miga.export(diff);
      miga.dispose();
      return json;
    },
    [start, css, waitMs] as const,
  );
}

function ownDeltas(result: ExportReport): string[] {
  return result.changes
    .filter((change) => change.derivedFromAncestorId === null)
    .flatMap((change) => change.styleDeltas.map((delta) => `${change.selector} ${delta.property}`));
}

const EDITS: readonly (readonly [css: string, expected: string])[] = [
  ['#box { opacity: 0.5 }', 'div#box opacity'],
  ['#box { border: 1px solid red }', 'div#box border'],
  ['#box { outline: 2px solid red }', 'div#box outline'],
  ['#box { box-shadow: 0 1px 2px black }', 'div#box boxShadow'],
  ['#box { background-image: linear-gradient(red, blue) }', 'div#box backgroundImage'],
  ['#img-bg { background-size: cover }', 'div#img-bg backgroundSize'],
  ['#img-bg { background-position: 10px 5px }', 'div#img-bg backgroundPosition'],
  ['#box { filter: blur(2px) }', 'div#box filter'],
  ['#box { backdrop-filter: blur(2px) }', 'div#box backdropFilter'],
  ['#box { mix-blend-mode: multiply }', 'div#box mixBlendMode'],
  ['#box { transform: rotate(180deg) }', 'div#box transform'],
  ['#box { rotate: 180deg }', 'div#box transform'],
  ['#box { clip-path: inset(4px) }', 'div#box clipPath'],
  ['#box { mask-image: linear-gradient(black, transparent) }', 'div#box maskImage'],
  ['#photo { object-fit: cover }', 'img#photo objectFit'],
  ['#box { font-family: monospace }', 'div#box fontFamily'],
  ['#box { font-weight: 700 }', 'div#box fontWeight'],
  ['#box { font-style: italic }', 'div#box fontStyle'],
  ['#box { line-height: 40px }', 'div#box lineHeight'],
  ['#box { letter-spacing: 2px }', 'div#box letterSpacing'],
  ['#box { text-align: center }', 'div#box textAlign'],
  ['#box { text-transform: uppercase }', 'div#box textTransform'],
  ['#box { text-decoration: underline }', 'div#box textDecorationLine'],
  ['#box { text-overflow: ellipsis }', 'div#box textOverflow'],
  ['#box { text-shadow: 1px 1px black }', 'div#box textShadow'],
  ['#item { list-style-type: square }', 'li#item listStyleType'],
  ['#shape { fill: red }', 'path#shape fill'],
  ['#shape { stroke: red }', 'path#shape stroke'],
  ['#box { position: sticky }', 'div#box position'],
  ['#box { z-index: 5 }', 'div#box zIndex'],
  ['#box { overflow: hidden }', 'div#box overflow'],
  ['#box { cursor: pointer }', 'div#box cursor'],
  ['#box { pointer-events: none }', 'div#box pointerEvents'],
  ['.badge::after { background: blue }', 'div#badge ::after backgroundColor'],
  ['.badge::after { width: 12px; }', 'div#badge ::after width'],
  ['.badge::after { content: none }', 'div#badge ::after content'],
  ['.badge::before { content: "x" }', 'div#badge ::before content'],
];

test('reports each style edit exactly once, and nothing else', async ({ page }) => {
  await open(page);
  const actual: Record<string, string> = {};
  for (const [css] of EDITS) {
    actual[css] = ownDeltas(await report(page, css)).join('|');
  }

  expect(actual).toEqual(Object.fromEntries(EDITS));
});

test('folds what children inherit and what an icon takes from the text color', async ({ page }) => {
  await open(page);
  const font = await report(page, 'body { font-family: monospace; line-height: 48px }');
  const color = await report(
    page,
    'body { color: red } #icon { fill: currentColor }',
    '#icon { fill: currentColor }',
  );

  expect(ownDeltas(font)).toEqual([
    'body:nth-of-type(1) fontFamily',
    'body:nth-of-type(1) lineHeight',
  ]);
  expect(font.summary.derivedStyles).toBeGreaterThan(5);
  expect(ownDeltas(color)).toEqual(['body:nth-of-type(1) color']);
});

test('reports a translation as a move only, and ignores empty utility shadows', async ({
  page,
}) => {
  await open(page);
  const empty = '0 0 #0000, 0 0 #0000';
  const moved = await report(page, '#box { transform: translateX(20px) }');
  const ring = await report(page, `#box { box-shadow: ${empty} }`);
  const shadow = await report(page, `#box { box-shadow: ${empty}, 0 1px 2px rgb(1, 2, 3) }`);

  expect(moved.changes.map((change) => [change.kind, change.dx])).toEqual([['moved', 20]]);
  expect(ring.changes).toEqual([]);
  expect(shadow.changes[0]?.styleDeltas).toEqual([
    { property: 'boxShadow', before: 'none', after: 'rgb(1, 2, 3) 0px 1px 2px 0px' },
  ]);
});

test('stays quiet while endless animations run, and reports when one starts', async ({ page }) => {
  await open(page);
  const pulse = '#motion { animation: pulse 400ms linear infinite }';
  const spin = '#motion { width: 90px; animation: spin 400ms linear infinite }';

  const pulsing = await report(page, `${pulse} #box { opacity: 0.5 }`, pulse, 130);
  const spinning = await report(page, `${spin} #box { opacity: 0.5 }`, spin, 130);
  const started = await report(page, pulse);

  expect(ownDeltas(pulsing)).toEqual(['div#box opacity']);
  expect(spinning.changes.map((change) => change.selector)).toEqual(['div#box']);
  expect(started.changes[0]?.styleDeltas).toEqual([
    { property: 'opacity', before: '1', after: '(animated)' },
  ]);
});

test('tells two images apart without exporting their address or any generated text', async ({
  page,
}) => {
  await open(page);
  const image = await report(
    page,
    '#img-bg { background-image: url("/hero.png?token=secret-b") } .badge::after { background: blue }',
  );
  const [delta] = image.changes[0]?.styleDeltas ?? [];

  expect(delta?.property).toBe('backgroundImage');
  expect(delta?.before).toMatch(/^url\(\[redacted:[0-9a-z]+\]\)$/);
  expect(delta?.after).toMatch(/^url\(\[redacted:[0-9a-z]+\]\)$/);
  expect(delta?.before).not.toBe(delta?.after);
  expect(JSON.stringify(image)).not.toMatch(/secret|hero|miga\.test|NEW/);
});

test('sees an edit at the end of a long and deep page with the default limits', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    const row = '<div class="row"><b>Label</b><i>Value</i></div>';
    const deep = `${'<div>'.repeat(45)}<b id="last">Last</b>${'</div>'.repeat(45)}`;
    document.body.insertAdjacentHTML('beforeend', row.repeat(800) + deep);
  });
  const edited = await report(page, '#last { opacity: 0.5 }');

  expect(edited.afterTruncation.reason).toBe('none');
  expect(ownDeltas(edited)).toEqual(['b#last opacity']);
});

// [what holds the button, what happens to it with the edit, kinds reported on the button]
const MOVING_HOSTS: readonly (readonly [name: string, css: string])[] = [
  ['floats', '#deep { animation: float 400ms linear infinite }'],
  ['grows and shrinks by scale', '#deep { animation: grow 400ms linear infinite }'],
  ['is revealed by scroll', '#deep { animation: float linear both; animation-timeline: view() }'],
  [
    'shrinks with the scroll',
    '@keyframes shrink { to { padding: 0 } } #deep { padding: 9px; animation: shrink linear both; animation-timeline: scroll() }',
  ],
];
for (const [name, css] of MOVING_HOSTS) {
  test(`reports a resize inside something that ${name}`, async ({ page }) => {
    await open(page);
    const base = `@keyframes float { 50% { transform: translateY(-9px) } }
      @keyframes grow { 50% { scale: 1.3 } } #leaf { display: block; width: 80px } ${css}`;
    const quiet = await report(page, base, base, 130);
    const edited = await report(page, `${base} #leaf { width: 150px }`, base, 130);

    expect(quiet.changes).toEqual([]);
    expect(
      edited.changes
        .filter((change) => change.kind === 'resized')
        .map(({ selector, dw }) => [selector, dw]),
    ).toEqual([['b#leaf', 70]]);
  });
}

const ENDLESS: readonly (readonly [name: string, css: string])[] = [
  [
    'a gradient that turns with a custom property',
    `@property --turn { syntax: "<angle>"; inherits: true; initial-value: 0deg }
     @keyframes turn { to { --turn: 360deg } }
     #box { animation: turn 900ms linear infinite; background: conic-gradient(from var(--turn), red, blue) }
     .badge { animation: turn 900ms linear infinite }
     .badge::after { background: conic-gradient(from var(--turn), red, blue) }`,
  ],
  [
    'a pseudo-element that turns its own border',
    `@layer theme { @property --spin { syntax: "<angle>"; inherits: false; initial-value: 0deg }
       @keyframes spin-border { to { --spin: 1turn } } }
     .badge::after { animation: spin-border 900ms linear infinite;
       background: conic-gradient(from calc(var(--spin) + 0deg), red, blue) }`,
  ],
  [
    'a custom property that rests on common values',
    `@property --gap { syntax: "<length>"; inherits: false; initial-value: 0px }
     @property --n { syntax: "<number>"; inherits: true; initial-value: 1 }
     @keyframes rest { 0%, 20% { --gap: 0px; --n: 1 } 60% { --gap: 30px; --n: 0 } }
     #deep { animation: rest 300ms linear infinite; background: linear-gradient(red var(--gap), blue) }`,
  ],
  [
    'text that blinks around a child with its own color',
    `@keyframes blink { 0%, 49% { color: rgb(1, 2, 3) } 50%, 100% { color: red } }
     #deep { animation: blink 200ms infinite } #leaf { color: rgb(1, 2, 3) }`,
  ],
  [
    'loading dots that paint with the text color',
    '@keyframes load { to { color: rgb(250, 10, 90) } } #deep { animation: load 900ms linear infinite } #deep p { background: currentColor }',
  ],
  [
    'a pseudo-element that slides',
    '@keyframes slip { from { left: 0 } to { left: 40px } } .badge::after { right: auto; animation: slip 900ms linear infinite }',
  ],
  [
    'a color that children inherit',
    '@keyframes tint { to { color: rgb(250, 10, 90) } } #deep { animation: tint 900ms linear infinite } #leaf { border-bottom: 1px solid }',
  ],
];
for (const [name, css] of ENDLESS) {
  test(`stays quiet with ${name}, and still sees an edit next to it`, async ({ page }) => {
    await open(page);
    const quiet = await report(page, css, css, 130);
    const edited = await report(page, `${css} #leaf { opacity: 0.5 }`, css, 130);

    expect(quiet.changes).toEqual([]);
    expect(ownDeltas(edited)).toEqual(['b#leaf opacity']);
  });
}

test('sees the moves and sizes of a pseudo-element, unless its host explains them', async ({
  page,
}) => {
  await open(page);
  const knob = (x: number) => `.badge::after { transform: translateX(${x}px) }`;
  const moved = await report(page, knob(20), knob(0));
  const translated = await report(page, '.badge::after { translate: 20px }');
  const wider = await report(page, '.badge { width: 84px } .badge::after { width: 50px }');
  const nudged = await report(page, '.badge { width: 60.3px } .badge::after { width: 50px }');
  const half = '.badge::after { width: 50%; left: 50%; transform: translateX(-50%) }';
  const followed = await report(page, `${half} .badge { width: 90px }`, half);
  const cover = '.badge::after { inset: 0; width: auto; height: auto;';
  const slid = await report(
    page,
    `${cover} transform: translateX(50px) } .badge { width: 100px }`,
    `${cover} transform: translateX(5px) }`,
  );
  const bar = (width: number) => `.badge::after { left: 0; right: auto; width: ${width}px }`;
  const thicker = await report(page, `${bar(8)} .badge { width: 64px }`, bar(4));
  const offset = '.badge::after { left: 0; right: auto }';
  const pushed = await report(
    page,
    '.badge::after { left: 40px; right: auto } .badge { width: 100px }',
    offset,
  );

  expect(ownDeltas(moved)).toEqual(['div#badge ::after transform']);
  expect(ownDeltas(translated)).toEqual(['div#badge ::after transform']);
  expect(ownDeltas(wider)).toEqual(['div#badge ::after width']);
  expect(ownDeltas(nudged)).toEqual(['div#badge ::after width']);
  // The link in a card whose ::after covers all of the card, not just the link.
  const link =
    '#leaf { position: static } #leaf::after { content: ""; position: absolute; inset: 0 }';
  const card = '#deep { position: relative; height: 90px }';
  const covered = await report(page, `${link} ${card} #deep { height: 130px }`, `${link} ${card}`);

  expect(ownDeltas(followed)).toEqual([]);
  expect(ownDeltas(covered)).toEqual([]);
  expect(ownDeltas(slid)).toEqual(['div#badge ::after transform']);
  expect(ownDeltas(thicker)).toEqual(['div#badge ::after width']);
  expect(ownDeltas(pushed)).toEqual(['div#badge ::after inset']);
});

test('folds the borders and shadows that only follow the text color', async ({ page }) => {
  await open(page);
  const lines = '#leaf, #deep p { border-bottom: 1px solid; box-shadow: 0 0 2px }';
  const edited = await report(page, `${lines} #deep { color: red }`, lines);
  const painted = '#box { color: black; background-color: black }';
  const both = await report(page, painted.replaceAll('black', 'red'), painted);

  expect(ownDeltas(edited)).toEqual(['section#deep color']);
  expect(ownDeltas(both)).toEqual(['div#box color', 'div#box backgroundColor']);
});

test('never exports a text used as a list marker', async ({ page }) => {
  await open(page);
  const edited = await report(page, '#item { list-style-type: "SECRET \\" name " }');

  expect(ownDeltas(edited)).toEqual(['li#item listStyleType']);
  expect(JSON.stringify(edited)).not.toMatch(/SECRET|name /);
});

test('stays quiet when the page scrolls past something that scroll reveals', async ({ page }) => {
  await open(page);
  const changes = await page.evaluate(async () => {
    const sheet = document.getElementById('edit');
    if (!window.__MIGA_STYLES__ || !sheet) throw new Error('fixture is not ready');
    sheet.textContent = `@keyframes rise { from { opacity: 0; transform: translateY(40px) } }
      body { height: 4000px } #deep { margin-top: 560px; animation: rise linear; animation-timeline: view(); animation-range: entry 0% cover 40% }`;
    const frames = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const miga = window.__MIGA_STYLES__();
    window.scrollTo(0, 150);
    await frames();
    const before = miga.capture();
    window.scrollTo(0, 600);
    await frames();
    const diff = miga.export(miga.compare(before, miga.capture()));
    miga.dispose();
    return diff.changes.map((change) => [change.kind, change.selector]);
  });

  expect(changes).toEqual([]);
});

test('reports a gradient that starts to turn without end', async ({ page }) => {
  await open(page);
  const base = `@property --turn { syntax: "<angle>"; inherits: false; initial-value: 0deg }
    @keyframes turn { to { --turn: 360deg } }
    #box { background: conic-gradient(from var(--turn), red, blue) }`;

  const started = await report(page, `${base} #box { animation: turn 4s linear infinite }`, base);

  expect(ownDeltas(started)).toEqual(['div#box backgroundImage']);
});
