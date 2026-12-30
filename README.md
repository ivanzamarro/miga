# Miga (`miga-ui`)

> **See what changed.** Visual and semantic DOM diff overlay while you develop.

![Miga live DOM diff demo](assets/miga-readme-loop.gif)

Miga overlays observable UI changes (added, removed, moved, resized elements, and 12 whitelisted computed-style deltas) directly onto your live page during frontend development. Instead of squinting at screenshots or scanning CSS diffs after an agent or HMR update, you inspect grouped element deltas in context, step through recent edits, flag regressions, and copy a structured Markdown brief straight back to your coding agent.

- **Works where you build**: dev-only adapters for **Vite** (`miga-ui/vite`), **Next.js Turbopack & Webpack** (`miga-ui/next`), **Webpack 5** (`miga-ui/webpack`), plus framework-agnostic **Browser API** (`miga-ui`) and headless **Pure Core** (`miga-ui/core`).
- **Zero runtime dependencies**: strict TypeScript ESM (`6.73 kB` gzip pure core; `26.51 kB` gzip full browser overlay + core; `1.26 kB` Vite / `1.56 kB` Next.js / `1.58 kB` Webpack dev adapters; **0 bytes** in production or SSR builds).
- **4K-ready isolated Shadow DOM inspector**: draggable & resizable HUD (`A−`/`A+` zoom), kind filters, checkerboard color swatches, hatched removal ghosts, SVG movement connectors, Time-Travel Lite edit stepper, pinned baseline toggle, and one-click **Flag + Copy for Agent**.
- **Privacy by default**: never captures `<input>`/`<textarea>`/`<select>` values, free text, cookies, `localStorage`, raw HTML, or arbitrary attributes; redacts sensitive tokens in selectors; makes zero network requests.

## Install

```bash
pnpm add -D miga-ui
```

## Quick Start

### Vite (`miga-ui/vite`)

Add `migaVitePlugin()` to `vite.config.ts` (`apply: 'serve'`, zero bytes in production):

```ts
import { defineConfig } from 'vite';
import { migaVitePlugin } from 'miga-ui/vite';

export default defineConfig({
  plugins: [migaVitePlugin()],
});
```

### Next.js — Turbopack & App Router (`miga-ui/next`)

Works with Next.js 15/16 **Turbopack** (and Webpack), App Router, and Pages Router — zero React dependency, 100% SSR-safe, and React StrictMode clean. Create a tiny client component and render it in `app/layout.tsx`:

```tsx
// app/miga-dev.tsx
'use client';
import { useEffect } from 'react';
import { startMigaNext } from 'miga-ui/next';

export function MigaDev() {
  useEffect(() => startMigaNext({ enabled: process.env.NODE_ENV === 'development' }), []);
  return null;
}
```

### Next.js — Webpack (`next dev --webpack`)

Wrap your `next.config.mjs` with `withMiga()` (injects only when `dev && !isServer`):

```js
import { withMiga } from 'miga-ui/next';

export default withMiga({
  reactStrictMode: true,
});
```

### Webpack 5 (`miga-ui/webpack`)

```ts
import { migaWebpackPlugin } from 'miga-ui/webpack';

export default {
  mode: 'development',
  plugins: [migaWebpackPlugin()],
};
```

### Framework-Agnostic Browser & Headless Core

```ts
import { createMiga, groupDiffForReview } from 'miga-ui';

const miga = createMiga({ root: document.querySelector('#app'), ignore: ['[data-clock]'] });
const baseline = miga.capture();
miga.pinBaseline(baseline);

// After DOM or CSS changes:
const diff = miga.compare(baseline, miga.capture());
miga.show(diff);

const grouped = groupDiffForReview(diff);
const brief = miga.exportAgentPrompt(diff, {
  flaggedGroupIds: grouped.primary.slice(0, 1).map((g) => g.id),
});
miga.dispose();
```

For headless Node, SSR, or Playwright CI assertions without bundling the overlay, import pure functions (`compareSnapshots`, `groupDiffForReview`, `exportJsonReport`, `exportAgentPrompt`) from `miga-ui/core`.

## Concrete Use Cases

1. **Catching shared CSS & design-token bleeds below the fold** — Edit `.btn-primary`, `.meta-chip`, or `--radius-sm` and immediately see every distant card, pill, review badge, or footer note that shifted or changed style, even 2,000+ px down the page.
2. **Reviewing coding-agent PRs in seconds** — Pin a baseline before letting Claude Code, Codex, or Cursor edit your UI. Review cumulative visual changes on the live page, click **Flag** on unintended drifts, and paste a clean Markdown brief straight back.
3. **Autonomous coding-agent self-checks** — All dev adapters expose a frozen, read-only `globalThis.__MIGA__` hook (`getLastPrompt`, `getBaselinePrompt`, `getCumulativePrompt`, `getStatus`). Pair with the bundled [skills/miga/SKILL.md](skills/miga/SKILL.md) so browser-capable agents run **one read-only eval** before reporting done.
4. **Mobile & responsive breakpoint audits** — Switch to 390 px, edit `@media` rules or conditional components, and catch missing filter chips or +6 px header padding shifts that disappear inside tall mobile screenshots.
5. **Stepping through multi-edit refactors (Time-Travel Lite)** — Use the bounded history stepper and pinned baseline toggle in the Shadow DOM HUD to compare net drift across 5–10 consecutive saves.
6. **Headless visual-regression assertions in CI** — Capture and diff snapshots directly inside Playwright with `miga-ui/core` (zero pixels, zero flaky anti-aliasing diffs).

## Empirical Agent Benchmarks (80 Sessions)

Evaluated across two randomized A/B suites (80 valid sessions, fresh temp workspace per run, independent deterministic Playwright oracle) comparing **screenshots only** vs **screenshots + 1-call read-only `globalThis.__MIGA__`** (`miga-ui@0.2.1`):

| Suite | Pairs | Clean Pass (No Miga → +Miga) | Median Time | Total Tokens | Sign Test |
| --- | ---: | --- | --- | --- | --- |
| **Live 22-File Vite HMR Coding — Cascade & DOM Fixes** | 12 | 91.7% → **100%** | 69.9s → **42.9s** (**−38.5%**) | 546k → **408k** (**−25.2%**) | Time **p=0.006** · Tok **p=0.039** |
| **Live 22-File Vite HMR Coding — All 20 Tasks** | 20 | 95.0% → **100%** | 57.3s → **44.0s** (**−23.2%**) | 836k → **697k** (**−16.7%**) | Tok **p=0.041** (15/20 cheaper) |
| **Visual Regression Triage (20 Paired Cases)** | 20 | 83.3% → **100%** *(observable n=12)* | 42.2s → **31.7s** (**−25.0%**) | 646k → **512k** (**−20.7%**) | Time **p=0.003** · Tok **p=0.00004** |

## Agent Self-Check Hook (`globalThis.__MIGA__`)

Active in development only (deleted on cleanup/dispose, zero bytes in production), exposing three explicit temporal references with zero implicit fallbacks:

- `getLastReport()` / `getLastPrompt()` — latest settled HMR or Fast Refresh tick.
- `getBaselineReport()` / `getBaselinePrompt()` — diff from the human-pinned baseline, or `null`.
- `getCumulativeReport()` / `getCumulativePrompt()` — diff from initial tab load (unaffected by edit-history rotation; may include pre-task edits in the same tab).
- `getStatus()` — `sessionId`, `navigationType`, availability, origin, comparability, `settleReason`, `incomparableReason`, `truncated`, `continuityBroken`, and `historyCount`.

## Measured Runtime Performance & Footprint

Measured with `pnpm run benchmark` (Apple M1 Pro, Node 24, Chromium 161, 500 visible nodes):

| Metric | Measured Result |
| --- | --- |
| Capture + diff (500 visible nodes) | `3.50 ms` p50, `4.10 ms` p95 (`2.90 ms` capture / `0.60 ms` diff p50) |
| Pure core (`miga-ui/core`) | `6.73 kB` gzip (`19.51 kB` raw) |
| Full browser library (`miga-ui`) | `26.51 kB` gzip (`84.52 kB` raw) |
| Dev adapters (`vite` / `next` own / `webpack`) | `1.26 kB` / `1.56 kB` / `1.58 kB` gzip |

## Limitations & Boundaries

- **Out of scope**: `<canvas>` pixel internals, CSS pseudo-elements (`::before`/`::after`), `<video>` frames, image bitmaps, closed shadow roots, cross-origin `<iframe>`s, and source-line attribution.
- **Honest discontinuity**: full page reloads and viewport resizes report `comparable: false` (`navigationType: 'reload'`) instead of drawing misaligned outlines.
- **Dynamic noise**: exclude live clocks or animations via `data-miga-ignore` or `ignore: [...]`.

## Verification

```bash
pnpm run verify        # Biome, tsc, unit + harness tests, docs check, privacy, build, bundle budgets
pnpm run test:browser  # Real Chromium Playwright suite (capture, overlay, React 19, Vite, Webpack, Next.js)
pnpm run build:site    # Static showcase build
pnpm run benchmark     # Reproducible 500-node Chromium benchmark
```

## License

MIT — see [LICENSE](LICENSE).
