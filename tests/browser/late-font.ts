// A web font that arrives when the test says so, like on a slow network.
import type { Page } from '@playwright/test';

// 820 bytes, made for these tests: every ASCII character is the same box, 1.2 em wide.
const BOX_FONT = [
  'AAEAAAAKAIAAAwAgT1MvMkXIRsoAAAEoAAAAYGNtYXAAXwG+AAABkAAAAPJnbHlmqJaolAAAAowAAAA0aGVhZDKBvkYA',
  'AACsAAAANmhoZWEINgPqAAAA5AAAACRobXR4BRQAZAAAAYgAAAAGbG9jYQAaAA0AAAKEAAAABm1heHAABAAGAAABCAAA',
  'ACBuYW1l8A8TigAAAsAAAABUcG9zdAADAAAAAAMUAAAAIAABAAAAAQAAaCUKVV8PPPUAAwPoAAAAAOddvVUAAAAA5129',
  'VQBkAAAETAK8AAAAAwACAAAAAAAAAAEAAAOE/tQAAASwAGQAZARMAAEAAAAAAAAAAAAAAAAAAAABAAEAAAACAAQAAQAA',
  'AAAAAgAAAAAAAAAAAAAAAAAAAAAAAwSwAZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAA',
  'AAAAAAAAAAAAPz8/PwAAACAAfgOE/tQAAAOEASwAAAAAAAAAAAAAAAAAAAAgAAAEsABkAGQAAAAAAAIAAAADAAAAFAAD',
  'AAEAAAAUAAQA3gAAAAQABAABAAAAfv//AAAAIP//AAAAAQAEAAAAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEA',
  'AQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAB',
  'AAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEA',
  'AQABAAEAAQABAAEAAQABAAEAAQABAAAAAAANABoAAAABAGQAAARMArwAAwAAMxEhEWQD6AK8/UQAAAEAZAAABEwCvAAD',
  'AAAzESERZAPoArz9RAAAAAAEADYAAQAAAAAAAQADAAAAAQAAAAAAAgAHAAMAAwABBAkAAQAGAAoAAwABBAkAAgAOABBC',
  'b3hSZWd1bGFyAEIAbwB4AFIAZQBnAHUAbABhAHIAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
].join('');

/** Holds `/late.ttf` back. The returned function lets it in and waits until the page uses it. */
export async function holdLateFont(page: Page): Promise<() => Promise<void>> {
  let release = (): void => {};
  const released = new Promise<void>((done) => {
    release = done;
  });
  await page.route('**/late.ttf', async (route) => {
    await released;
    await route.fulfill({ contentType: 'font/ttf', body: Buffer.from(BOX_FONT, 'base64') });
  });
  return async () => {
    await page.waitForFunction(() => document.fonts.status === 'loading');
    release();
    await page.waitForFunction(() =>
      [...document.fonts].some((face) => face.family === 'Late' && face.status === 'loaded'),
    );
    await page.evaluate(() => document.fonts.ready);
  };
}

/** Opens `url` with `selector` set in a font that is still loading; the fallback is much narrower. */
export async function openWithLateFont(
  page: Page,
  url: string,
  selector: string,
): Promise<() => Promise<void>> {
  const letFontIn = await holdLateFont(page);
  // Not by rewriting the HTML: Chromium blocks the HMR socket of a page that `route` answered.
  await page.addInitScript((target) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `@font-face { font-family: Late; src: url('${location.origin}/late.ttf'); }
      ${target} { font-family: Late, monospace; }`,
    );
    document.adoptedStyleSheets = [sheet];
  }, selector);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline === true);
  return letFontIn;
}
