# Miga (`miga-ui`)

> **See what changed.** Visual and semantic DOM diff overlay while you develop.

![Miga live DOM diff demo](assets/miga-readme-loop.gif)

Miga overlays observable UI changes (added, removed, moved, resized elements, and changes in 44 computed styles, `::before` and `::after` included) directly onto your live page during frontend development. Instead of squinting at screenshots or scanning CSS diffs after an agent or HMR update, you inspect grouped element deltas in context, step through recent edits, flag regressions, and copy a structured Markdown brief straight back to your coding agent.

- **Works where you build**: dev-only adapters for **Vite** (`miga-ui/vite`), **Next.js Turbopack & Webpack** (`miga-ui/next`), **Webpack 5** (`miga-ui/webpack`), plus framework-agnostic **Browser API** (`miga-ui`) and headless **Pure Core** (`miga-ui/core`).
- **Zero runtime dependencies**: strict TypeScript ESM (`11.8 kB` gzip pure core; `35.5 kB` gzip full browser overlay + core; `1.3 kB` Vite / `2.5 kB` Next.js / `1.7 kB` Webpack dev adapters; **no Miga code** in production builds).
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

Works with Next.js 15/16 **Turbopack** (and Webpack), App Router, and Pages Router — zero React dependency, 100% SSR-safe, and React StrictMode clean. Create a tiny client component and render it in `app/layout.tsx`, or in `pages/_app.tsx`:

```tsx
// app/miga-dev.tsx, rendered as <MigaDev /> in app/layout.tsx
'use client';
import { useEffect } from 'react';

export function MigaDev() {
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') {
      void import('miga-ui/next').then((m) => m.startMigaNext());
    }
  }, []);
  return null;
}
```

A production build drops that `import`, so nothing of Miga is built, shipped, or needed on the server.

### Next.js — Webpack (`withMiga()`)

If you run the dev server with webpack (`next dev --webpack` in Next.js 16, plain `next dev` in Next.js 15), you can wrap `next.config.mjs` instead of adding a component:

```js
// next.config.mjs (only for a dev server that runs on webpack)
const nextConfig = {
  reactStrictMode: true,
};

export default async function config() {
  if (process.env.NODE_ENV === 'production') return nextConfig;
  const { withMiga } = await import('miga-ui/next');
  return withMiga(nextConfig);
}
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
miga.dispose(); // When you are done: it also removes the overlay.
```

To compare snapshots in Node, such as in a Playwright test, import pure functions (`compareSnapshots`, `groupDiffForReview`, `exportJsonReport`, `exportAgentPrompt`) from `miga-ui/core`.

## Concrete Use Cases

1. **Catching shared CSS & design-token bleeds below the fold** — Edit `.btn-primary`, `.meta-chip`, or `--radius-sm` and immediately see every distant card, pill, review badge, or footer note that shifted or changed style, even 2,000+ px down the page.
2. **Reviewing coding-agent edits in seconds** — Keep the page open while Claude Code, Codex, or Cursor edits your UI. After the first edit, open **Inspect** and click **Pin baseline**: it keeps the page as it was before that edit, so you review everything since then in one view. Click **Flag** on unintended drifts, and paste a clean Markdown brief straight back.
3. **Autonomous coding-agent self-checks** — All dev adapters expose a frozen, read-only `globalThis.__MIGA__` hook (`getLastPrompt`, `getBaselinePrompt`, `getCumulativePrompt`, `getStatus`). Pair with the bundled [skills/miga/SKILL.md](skills/miga/SKILL.md) so browser-capable agents run **one read-only eval** before reporting done.
4. **Mobile & responsive breakpoint audits** — Switch to 390 px, edit `@media` rules or conditional components, and catch missing filter chips or +6 px header padding shifts that disappear inside tall mobile screenshots.
5. **Stepping through multi-edit refactors (Time-Travel Lite)** — Use the bounded history stepper and pinned baseline toggle in the Shadow DOM HUD to compare net drift across 5–10 consecutive saves.
6. **Headless visual-regression assertions in CI** — Capture a page on `main` and on your branch with Playwright, and compare both loads with `miga-ui/core` (zero pixels, zero flaky anti-aliasing diffs). Where elements look alike, a change can read `[ambiguous]`: check it, or settle it with a `data-miga-key`.

## Empirical Agent Benchmarks (80 Sessions)

Evaluated across two randomized A/B suites (80 valid sessions, fresh temp workspace per run, one coding agent: `agy --effort low`) comparing **screenshots only** vs **screenshots + 1-call read-only `globalThis.__MIGA__`** (`miga-ui@0.2.1`):

| Suite | Pairs | Clean Pass (No Miga → +Miga) | Median Time | Total Tokens | Sign Test |
| --- | ---: | --- | --- | --- | --- |
| **Live 22-File Vite HMR Coding — Cascade & DOM Fixes** | 12 | 91.7% → **100%** | 69.9s → **42.9s** (**−38.5%**) | 546k → **408k** (**−25.2%**) | Time **p=0.006** · Tok **p=0.039** |
| **Live 22-File Vite HMR Coding — All 20 Tasks** | 20 | 95.0% → **100%** | 57.3s → **44.0s** (**−23.2%**) | 836k → **697k** (**−16.7%**) | Tok **p=0.041** (15/20 cheaper) |
| **Visual Regression Triage (20 Paired Cases)** | 20 | 83.3% → **100%** *(observable n=12)* | 42.2s → **31.7s** (**−25.0%**) | 646k → **512k** (**−20.7%**) | Time **p=0.003** · Tok **p=0.00004** |

Read them with care:

- One agent, one effort setting, and small synthetic pages. The session logs are not published.
- A deterministic Playwright oracle judged the live coding. Triage was scored on naming the exact element and property.
- The time saved over all 20 live tasks is not statistically significant (p=0.12, faster in 14 of 20). Nor are the gains in pass rate: one live task, and two triage cases (p=0.50).
- It saved no time where it had nothing to add: the median was 18% longer on the 3 live tasks that it cannot see, and 11% longer on the 2 refactors that only moved values into tokens.
- In an earlier trial (28 sessions), the agents already had a full dump of the page before and after. Adding Miga's raw JSON report to it gained nothing and cost 9% more median tokens, so the skill now reads the short Markdown brief.

## Agent Self-Check Hook (`globalThis.__MIGA__`)

Active in development only (deleted on cleanup/dispose), exposing three explicit temporal references with zero implicit fallbacks:

- `getLastReport()` / `getLastPrompt()` — latest settled HMR or Fast Refresh tick.
- `getBaselineReport()` / `getBaselinePrompt()` — diff from the human-pinned baseline, or `null`.
- `getCumulativeReport()` / `getCumulativePrompt()` — diff from the page just before the tab's first edit (unaffected by edit-history rotation; may include pre-task edits in the same tab).
- `getStatus()` — `update` (is an update still settling, how many settled, and which one `latest` describes, so an agent never takes an older edit for its own), `sessionId`, `navigationType`, availability, origin, comparability, `settleReason`, `incomparableReason`, `truncated`, `continuityBroken`, and `historyCount`.

## Measured Runtime Performance & Footprint

Measured with `pnpm run benchmark` (Apple M1 Pro, Node 24, Chromium 161):

| Metric | Measured Result |
| --- | --- |
| Capture + diff (500 visible nodes, 1 class each) | `8.50 ms` p50, `10.20 ms` p95 (`6.40 ms` capture / `1.90 ms` diff p50) |
| Capture + diff (998 visible nodes, 15 classes each) | `17.80 ms` p50, `21.30 ms` p95 (`13.00 ms` capture / `4.40 ms` diff p50) |
| Pure core (`miga-ui/core`) | `11.8 kB` gzip (`33.1 kB` raw) |
| Full browser library (`miga-ui`) | `35.5 kB` gzip (`107.2 kB` raw) |
| Dev adapters (`vite` / `next` own / `webpack`) | `1.3 kB` / `2.5 kB` / `1.7 kB` gzip |

## Limitations & Boundaries

- **What it tracks**: geometry plus 44 computed styles (spacing, color, type, borders, shadows, backgrounds, opacity, filters, transforms, clipping, `position`, `zIndex`, `overflow`, `cursor`, `pointerEvents`), in the page, in `::before`/`::after`, and in open shadow roots. An inherited value is reported once, on the element that started it.
- **What it cannot see**: a text edit that keeps the same size (Miga never reads text), pixels inside `<canvas>`, `<video>`, and `<img>`, closed shadow roots, and `<iframe>` contents. It reports a new `zIndex` or `overflow`, not whether something ends up covered or cut.
- **Limits**: up to 5000 elements, 64 levels, and 250 ms per capture. A report says when it hit one.
- **Pages without `index.html`**: the Vite plugin starts Miga from that file. A framework that renders its own HTML skips it, and Miga does not start.
- **Lookalikes**: when identical rows without keys make a pairing uncertain, the change is marked `ambiguous`. A `data-miga-key` removes the doubt.
- **Honest discontinuity**: full page reloads and viewport resizes report `comparable: false` (`navigationType: 'reload'`) instead of drawing misaligned outlines.
- **Dynamic noise**: endless animations read as `(animated)` and stay quiet. Exclude live clocks and feeds via `data-miga-ignore` or `ignore: [...]`, and keep the pointer still while an edit lands, because a hover or focus style is a change too.

## Verification

```bash
pnpm run check         # Biome lint and format
pnpm run typecheck     # tsc
pnpm run test:unit     # Vitest unit tests
pnpm run build         # Library build and type declarations
pnpm run size:check    # Bundle budgets (after build)
pnpm run build:site    # Static showcase build (the browser suite checks it)
pnpm run test:browser  # Real Chromium Playwright suite (capture, overlay, React 19, Vite, Webpack, Next.js)
pnpm run benchmark     # Reproducible Chromium benchmark (500 and 998 nodes)
```

## License

MIT — see [LICENSE](LICENSE).
