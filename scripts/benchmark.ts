// Reproducible real-Chromium capture + diff benchmark: the 500-node workload stays comparable with past
// runs, and a 1000-node workload with 15 utility classes per node covers class-heavy pages.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { arch, cpus, platform } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { chromium, type Page } from '@playwright/test';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const DIST_DIR = resolve(REPO_ROOT, 'dist');
const WARMUP_ITERATIONS = 5;
const MEASURED_ITERATIONS = 30;
const MUTATED_CARDS_PER_ITER = 15;
const BUDGET_P95_MS = 50;
const UTILITY_CLASSES = [
  'flex',
  'items-center',
  'gap-2',
  'px-4',
  'py-2',
  'rounded-lg',
  'border',
  'border-slate-200',
  'bg-white',
  'text-sm',
  'font-medium',
  'text-slate-700',
  'shadow-sm',
  'transition-colors',
];

interface Workload {
  readonly cardCount: number;
  readonly utilityClasses: readonly string[];
  readonly budgeted: boolean;
}

// 6 nodes per card plus the grid and root: 500 nodes with 1 class, then 998 nodes with 15 classes.
// The <50 ms p95 budget covers the 500-node workload only.
const WORKLOADS: readonly Workload[] = [
  { cardCount: 83, utilityClasses: [], budgeted: true },
  { cardCount: 166, utilityClasses: UTILITY_CLASSES, budgeted: false },
];

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

const BENCH_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Miga Benchmark</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; }
      #bench-root { padding: 16px; }
      .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
      .card { background: #ffffff; border-radius: 8px; padding: 12px; }
      .card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
      .card-title { margin: 0; font-size: 14px; }
      .card-badge { font-size: 11px; padding: 2px 6px; border-radius: 999px; background: #e0f2fe; color: #0369a1; }
      .card-desc { margin: 0 0 8px 0; font-size: 12px; color: #475569; }
      .card-cta { padding: 6px 10px; font-size: 12px; border-radius: 6px; border: 0; background: #0f172a; color: #ffffff; }
    </style>
  </head>
  <body>
    <main id="bench-root"></main>
    <script type="module">
      import { createMiga } from '/dist/index.js';
      window.__migaBenchCreate = createMiga;
    </script>
  </body>
</html>`;

interface IterationMetrics {
  readonly captureMs: number;
  readonly diffMs: number;
  readonly combinedMs: number;
  readonly changeCount: number;
}

interface BenchmarkRunResult {
  readonly visibleNodeCount: number;
  readonly iterations: readonly IterationMetrics[];
}

function sendResponse(
  res: ServerResponse,
  status: number,
  contentType: string,
  body: string,
): void {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  res.end(body);
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
  if (urlPath === '/' || urlPath === '/index.html') {
    sendResponse(res, 200, 'text/html; charset=utf-8', BENCH_HTML);
    return;
  }
  if (!urlPath.startsWith('/dist/')) {
    sendResponse(res, 404, 'text/plain; charset=utf-8', 'Not found');
    return;
  }
  const target = resolve(DIST_DIR, urlPath.slice('/dist/'.length));
  if (!target.startsWith(`${DIST_DIR}${sep}`)) {
    sendResponse(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    return;
  }
  try {
    const content = await readFile(target, 'utf8');
    sendResponse(res, 200, MIME_TYPES[extname(target)] ?? 'application/octet-stream', content);
  } catch {
    sendResponse(res, 404, 'text/plain; charset=utf-8', 'Not found');
  }
}

async function startServer(): Promise<{ readonly url: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    void handleRequest(req, res);
  });
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(0, '127.0.0.1', () => resolveReady());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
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

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function formatMs(value: number): string {
  return value.toFixed(2);
}

interface BenchWindowState {
  readonly miga: {
    capture(): { readonly nodes: readonly unknown[] };
    compare(before: unknown, after: unknown): { readonly summary: { readonly total: number } };
    dispose(): void;
  };
  readonly cards: readonly HTMLElement[];
}

declare global {
  interface Window {
    __migaBenchCreate?: (options?: {
      readonly root?: Element | null;
      readonly maxNodes?: number;
      readonly maxTimeMs?: number;
    }) => BenchWindowState['miga'];
    __migaBench?: BenchWindowState;
  }
}

async function setupBenchmarkDom(page: Page, workload: Workload): Promise<number> {
  await page.evaluate(({ cardCount, utilityClasses }) => {
    const root = document.getElementById('bench-root');
    if (root === null) {
      throw new Error('Missing #bench-root');
    }
    const utility = utilityClasses.join(' ');
    const withUtility = (base: string): string => (utility === '' ? base : `${base} ${utility}`);
    const grid = document.createElement('section');
    grid.className = withUtility('grid');
    for (let index = 0; index < cardCount; index += 1) {
      const card = document.createElement('article');
      card.className = withUtility('card');
      card.dataset.migaKey = `card-${index}`;
      const head = document.createElement('header');
      head.className = withUtility('card-head');
      const title = document.createElement('h3');
      title.className = withUtility('card-title');
      title.textContent = `Metric ${index + 1}`;
      const badge = document.createElement('span');
      badge.className = withUtility('card-badge');
      badge.textContent = index % 2 === 0 ? 'Live' : 'Draft';
      head.append(title, badge);
      const desc = document.createElement('p');
      desc.className = withUtility('card-desc');
      desc.textContent = 'Observed layout block for reproducible benchmark.';
      const cta = document.createElement('button');
      cta.type = 'button';
      cta.className = withUtility('card-cta');
      cta.textContent = 'Inspect';
      card.append(head, desc, cta);
      grid.append(card);
    }
    root.append(grid);
  }, workload);

  await page.waitForFunction(() => typeof window.__migaBenchCreate === 'function');
  return page.evaluate((): number => {
    const createMigaFn = window.__migaBenchCreate;
    const root = document.getElementById('bench-root');
    if (createMigaFn === undefined || root === null) {
      throw new Error('Missing benchmark runtime or #bench-root');
    }
    const cards = [...root.querySelectorAll<HTMLElement>('.card')];
    const miga = createMigaFn({ root, maxNodes: 1000, maxTimeMs: 500 });
    window.__migaBench = { miga, cards };
    return miga.capture().nodes.length;
  });
}

async function runSingleIteration(page: Page, runIndex: number): Promise<IterationMetrics> {
  return page.evaluate(
    ({ run, mutatedCards }): IterationMetrics => {
      const bench = window.__migaBench;
      if (bench === undefined) {
        throw new Error('Benchmark state not initialized');
      }
      const before = bench.miga.capture();
      const expanded = run % 2 === 0;
      const padding = expanded ? '18px' : '12px';
      const bg = expanded ? 'rgb(241, 245, 249)' : 'rgb(255, 255, 255)';
      const radius = expanded ? '12px' : '8px';
      for (let offset = 0; offset < mutatedCards; offset += 1) {
        const card = bench.cards[(run + offset) % bench.cards.length];
        if (card !== undefined) {
          card.style.padding = padding;
          card.style.backgroundColor = bg;
          card.style.borderRadius = radius;
        }
      }
      const captureStart = performance.now();
      const after = bench.miga.capture();
      const captureMs = performance.now() - captureStart;
      const diffStart = performance.now();
      const diff = bench.miga.compare(before, after);
      const diffMs = performance.now() - diffStart;
      return {
        captureMs,
        diffMs,
        combinedMs: captureMs + diffMs,
        changeCount: diff.summary.total,
      };
    },
    { run: runIndex, mutatedCards: MUTATED_CARDS_PER_ITER },
  );
}

async function measureWorkload(page: Page, workload: Workload): Promise<BenchmarkRunResult> {
  const visibleNodeCount = await setupBenchmarkDom(page, workload);
  const iterations: IterationMetrics[] = [];
  const totalRuns = WARMUP_ITERATIONS + MEASURED_ITERATIONS;
  for (let run = 0; run < totalRuns; run += 1) {
    const sample = await runSingleIteration(page, run);
    if (run >= WARMUP_ITERATIONS) {
      iterations.push(sample);
    }
  }
  await page.evaluate(() => {
    window.__migaBench?.miga.dispose();
  });
  return { visibleNodeCount, iterations };
}

function printResult(result: BenchmarkRunResult, workload: Workload): void {
  const classesPerNode = 1 + workload.utilityClasses.length;
  const captureSamples = result.iterations.map((item) => item.captureMs);
  const diffSamples = result.iterations.map((item) => item.diffMs);
  const combinedSamples = result.iterations.map((item) => item.combinedMs);
  const captureP50 = percentile(captureSamples, 50);
  const captureP95 = percentile(captureSamples, 95);
  const diffP50 = percentile(diffSamples, 50);
  const diffP95 = percentile(diffSamples, 95);
  const combinedP50 = percentile(combinedSamples, 50);
  const combinedP95 = percentile(combinedSamples, 95);
  const combinedMax = Math.max(...combinedSamples);
  const avgChanges =
    result.iterations.reduce((sum, item) => sum + item.changeCount, 0) / result.iterations.length;
  const withinBudget = combinedP95 < BUDGET_P95_MS;

  console.log(
    `Workload:       ${result.visibleNodeCount} visible nodes, ${classesPerNode} class${classesPerNode === 1 ? '' : 'es'}/node, ${MUTATED_CARDS_PER_ITER} mutated nodes/iter (${WARMUP_ITERATIONS} warmup + ${MEASURED_ITERATIONS} measured)`,
  );
  console.log(`Avg changes:    ${avgChanges.toFixed(1)} changes/iter`);
  console.log(
    `Capture:        p50 = ${formatMs(captureP50)} ms | p95 = ${formatMs(captureP95)} ms`,
  );
  console.log(`Diff:           p50 = ${formatMs(diffP50)} ms | p95 = ${formatMs(diffP95)} ms`);
  console.log(
    `Combined:       p50 = ${formatMs(combinedP50)} ms | p95 = ${formatMs(combinedP95)} ms | max = ${formatMs(combinedMax)} ms`,
  );
  if (workload.budgeted) {
    console.log(
      `Budget (<${BUDGET_P95_MS}ms): ${withinBudget ? 'PASS' : 'FAIL'} (measured p95 = ${formatMs(combinedP95)} ms on this reference machine)`,
    );
  }
}

async function runBenchmark(): Promise<void> {
  if (!existsSync(resolve(DIST_DIR, 'index.js'))) {
    throw new Error('dist/index.js not found. Run `pnpm run build` before `pnpm run benchmark`.');
  }
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const cpuModel = cpus()[0]?.model ?? 'unknown';
    console.log('Miga Real-Chromium Benchmark');
    console.log('----------------------------');
    console.log(`Hardware:       ${cpuModel} (${platform()} ${arch()})`);
    console.log(`Runtime:        Node ${process.version} | Chromium ${browser.version()}`);
    for (const workload of WORKLOADS) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(server.url);
      const result = await measureWorkload(page, workload);
      await page.close();
      console.log('');
      printResult(result, workload);
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

await runBenchmark();
