// The Playwright test that the site offers for copying, run word for word in a project of its own.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { findRecipe, installMiga, REPO_ROOT } from './public-example';

const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');
const RECIPE = findRecipe('core');

const buildCart = (promo: string, css: string): string => `<!doctype html><meta charset="utf-8">
<style>
  body { margin: 0; font: 16px/24px sans-serif; }
  ul, p { margin: 0; padding: 0; list-style: none; }
  .summary { width: 320px; padding: 16px; }
  ${css}
</style>
<main>
  <aside class="summary" data-miga-key="cart-summary">
    <ul class="lines"><li>Shirt</li>${promo}<li>Socks</li></ul>
    <p class="total">Total</p>
  </aside>
</main>`;
const ON_MAIN = buildCart('', '');

// A Playwright inside another: the inner one stops first, so the folder is always removed.
test.describe.configure({ timeout: 90_000 });

async function serve(page: string): Promise<Server> {
  const server = createServer((_, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(page);
  });
  await new Promise<void>((done) => server.listen(0, done));
  return server;
}

/** Runs the recipe with these two pages in place of the ones on main and on the branch. */
async function runRecipe(main: string, branch: string): Promise<{ passed: boolean; out: string }> {
  // Outside the repository: a Playwright run clears the results folder of the package it runs in.
  const dir = mkdtempSync(join(tmpdir(), 'miga-recipe-'));
  mkdirSync(join(dir, 'node_modules/@playwright'), { recursive: true });
  installMiga(dir);
  symlinkSync(
    join(REPO_ROOT, 'node_modules/@playwright/test'),
    join(dir, 'node_modules/@playwright/test'),
  );
  writeFileSync(join(dir, 'package.json'), '{ "private": true }', 'utf8');
  const servers: Server[] = [];
  let recipe = RECIPE.input;
  for (const [address, page] of [
    ['http://localhost:4173/', main],
    ['http://localhost:5173/', branch],
  ] as const) {
    expect(recipe).toContain(address);
    const server = await serve(page);
    servers.push(server);
    const { port } = server.address() as AddressInfo;
    recipe = recipe.replace(address, `http://localhost:${port}/`);
  }
  writeFileSync(join(dir, 'cart.spec.ts'), recipe, 'utf8');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(?:TEST_|PLAYWRIGHT_|PW_|FORCE_COLOR)/.test(name),
    ),
  );
  try {
    return await new Promise((done) => {
      execFile(
        process.execPath,
        [PLAYWRIGHT, 'test', '--reporter=line'],
        { cwd: dir, env: { ...env, NO_COLOR: '1' }, timeout: 60_000 },
        (error, out, err) => done({ passed: error === null, out: out + err }),
      );
    });
  } finally {
    for (const server of servers) {
      server.close();
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

test('passes when the branch looks the same as main', async () => {
  const { passed, out } = await runRecipe(ON_MAIN, ON_MAIN);

  expect(out).toContain('1 passed');
  expect(passed).toBe(true);
});

test('fails when the page is too big for one capture, instead of ignoring the rest', async () => {
  const page = buildCart('<li></li>'.repeat(5100), '');

  const { passed, out } = await runRecipe(page, page);

  expect(passed).toBe(false);
  expect(out).toContain('max-nodes');
});

test('fails with the sample on the site when the branch looks different', async () => {
  const branch = buildCart('<li class="promo">-10%</li>', '.summary { padding-bottom: 24px; }');

  const { passed, out } = await runRecipe(ON_MAIN, branch);

  expect(passed).toBe(false);
  // Playwright indents the message of a failed expect, and puts `Error: ` before it.
  const message = out.replace(/^ +/gm, '');
  expect(message).toContain(`Error: ${RECIPE.output}\n`);
});
