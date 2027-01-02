// The README's Next.js examples, copied word for word into a real Next.js app with an App Router page
// and a Pages Router page, in development and in production. The app has its own copy of Miga, as npm
// would install it, and finds Next.js and React in the repository.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type TestInfo, test } from '@playwright/test';
import { readAsAgent } from './agent-read';
import {
  installMiga,
  listFiles,
  MIGA_CODE,
  readExample,
  requireFreshBuild,
  writeFiles,
} from './public-example';

const NEXT_BIN = createRequire(import.meta.url).resolve('next/dist/bin/next');
const { NODE_ENV: _, ...inherited } = process.env;
const ENV = { ...inherited, NEXT_TELEMETRY_DISABLED: '1' } as unknown as NodeJS.ProcessEnv;
const servers: ChildProcess[] = [];

test.beforeAll(requireFreshBuild);

async function stopServers(): Promise<void> {
  for (const server of servers.splice(0)) {
    if (server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, 'exit');
      server.kill();
      await stopped;
    }
  }
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures from this pattern.
test.afterEach(async ({}, info) => {
  await stopServers();
  // A built app takes over 100 MB, and CI uploads this folder when a spec fails.
  rmSync(info.outputPath('next-app'), { recursive: true, force: true });
});

interface Examples {
  /** app/miga-dev.tsx */
  readonly component?: string;
  /** next.config.mjs */
  readonly config?: string;
}

// What the README of 0.4.0 said. Whoever copied it must not ship Miga either.
const EXAMPLES_OF_0_4: Examples = {
  component: `'use client';
import { useEffect } from 'react';
import { startMigaNext } from 'miga-ui/next';

export function MigaDev() {
  useEffect(() => startMigaNext({ enabled: process.env.NODE_ENV === 'development' }), []);
  return null;
}
`,
  config: `import { withMiga } from 'miga-ui/next';

export default withMiga({
  reactStrictMode: true,
});
`,
};

/** macOS can lose file events on a busy machine. */
const POLLING = 'export default { watchOptions: { pollIntervalMs: 200 } };\n';

function writeApp(info: TestInfo, { component, config }: Examples): string {
  const dir = info.outputPath('next-app');
  const miga = component === undefined ? '' : '<MigaDev />';
  installMiga(dir);
  writeFiles(dir, {
    'package.json': '{ "name": "checkout", "private": true }\n',
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'ES2017',
        lib: ['dom', 'dom.iterable', 'esnext'],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        esModuleInterop: true,
        module: 'esnext',
        moduleResolution: 'bundler',
        resolveJsonModule: true,
        isolatedModules: true,
        jsx: 'react-jsx',
        incremental: true,
        plugins: [{ name: 'next' }],
      },
      include: ['**/*.ts', '**/*.tsx', '.next/types/**/*.ts', '.next/dev/types/**/*.ts'],
    }),
    'app/globals.css': '.card { padding: 8px; }\n',
    // Both pages are made on each visit, so the server needs every module that they import.
    'app/page.tsx': `export const dynamic = 'force-dynamic';

export default function Page() {
  return <main className="card">Checkout</main>;
}
`,
    'app/layout.tsx': `import type { ReactNode } from 'react';
import './globals.css';
${miga && "import { MigaDev } from './miga-dev';"}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        ${miga}
      </body>
    </html>
  );
}
`,
    'pages/cart.tsx': `export const getServerSideProps = async () => ({ props: {} });

export default function Cart() {
  return <main className="card">Cart</main>;
}
`,
    'pages/_app.tsx': `import type { AppProps } from 'next/app';
import '../app/globals.css';
${miga && "import { MigaDev } from '../app/miga-dev';"}

export default function App({ Component, pageProps }: AppProps) {
  return (
    <>
      <Component {...pageProps} />
      ${miga}
    </>
  );
}
`,
    ...(component === undefined ? {} : { 'app/miga-dev.tsx': component }),
    ...(config === undefined ? {} : { 'next.config.mjs': config }),
  });
  return dir;
}

async function build(dir: string, flags: readonly string[] = []): Promise<void> {
  await promisify(execFile)(process.execPath, [NEXT_BIN, 'build', dir, ...flags], {
    env: ENV,
    timeout: 200_000,
  });
}

/** The files with Miga's code in these parts of the build. */
function findMiga(dir: string, parts: readonly string[]): string[] {
  const built = parts.flatMap((part) => listFiles(join(dir, '.next', part)));
  expect(built.length).toBeGreaterThan(0);
  return built.filter((file) => MIGA_CODE.test(readFileSync(file, 'utf8')));
}

async function serve(
  command: 'dev' | 'start',
  dir: string,
  flags: readonly string[] = [],
): Promise<string> {
  const args = [NEXT_BIN, command, dir, '--port', '0', ...flags];
  const child = spawn(process.execPath, args, { env: ENV });
  servers.push(child);
  return new Promise<string>((done, fail) => {
    let output = '';
    const read = (chunk: Buffer): void => {
      output += chunk.toString();
      // The address comes first, and a config that fails stops the server after it.
      const found = /(http:\/\/localhost:\d+)[\s\S]*Ready in/.exec(output)?.[1];
      if (found !== undefined) {
        done(found);
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('exit', () => fail(new Error(`next ${command} stopped:\n${output}`)));
  });
}

test.describe('the Next.js examples of the README', () => {
  // A real Next.js starts here: seconds on a quiet machine, a lot more on a busy one.
  test.describe.configure({ timeout: 240_000 });

  for (const [bundler, flags] of [
    // What `next build` uses when nobody chooses.
    ['Turbopack', []],
    ['webpack', ['--webpack']],
  ] as const) {
    test(`leave nothing of Miga in production with ${bundler}`, async (// biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures from this pattern.
    {}, info) => {
      const dir = writeApp(info, {
        component: readExample('startMigaNext'),
        config: readExample('withMiga'),
      });
      await build(dir, flags);
      expect(findMiga(dir, ['static', 'server'])).toEqual([]);

      // A server often gets only the production dependencies, and Miga is not one.
      rmSync(join(dir, 'node_modules/miga-ui'), { recursive: true });
      const url = await serve('start', dir);
      for (const path of ['/', '/cart']) {
        expect((await fetch(url + path)).status, path).toBe(200);
      }
    });
  }

  test('of 0.4.0 still build, and ship nothing of Miga to visitors', async (// biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures from this pattern.
  {}, info) => {
    const dir = writeApp(info, EXAMPLES_OF_0_4);
    await build(dir);

    expect(findMiga(dir, ['static'])).toEqual([]);
  });

  for (const [name, example, path, flags] of [
    ['the App Router, on Turbopack', 'startMigaNext', '/', []],
    ['the Pages Router, on Turbopack', 'startMigaNext', '/cart', []],
    ['withMiga(), on webpack', 'withMiga', '/', ['--webpack']],
  ] as const) {
    test(`report an edit in development: ${name}`, async ({ page }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const code = readExample(example);
      const dir = writeApp(
        info,
        example === 'withMiga' ? { config: code } : { component: code, config: POLLING },
      );
      const save = (padding: number): void =>
        writeFiles(dir, { 'app/globals.css': `.card { padding: ${padding}px; }\n` });

      // With Miga or without it, Turbopack sometimes builds an edit and never tells the page. Only a
      // new server helps.
      let starts = 0;
      await expect(async () => {
        starts += 1;
        await stopServers();
        save(8);
        await page.goto((await serve('dev', dir, flags)) + path);
        await page.waitForFunction(() => window.__MIGA__?.getStatus().hasSessionBaseline);
        save(24);
        await expect(page.locator('.card')).toHaveCSS('padding-top', '24px', { timeout: 10_000 });
      }).toPass();
      if (starts > 1) {
        info.annotations.push({ type: 'Next.js lost an edit', description: `${starts - 1}x` });
      }

      // Polled, because Next.js itself can touch the page once more while it starts.
      await expect
        .poll(async () => (await readAsAgent(page, 0)).latest, { timeout: 10_000 })
        .toMatch(/\*\*main\.card\*\* \(`[^`]+`\): Padding 8px → 24px/);
      expect(errors).toEqual([]);
    });
  }
});
