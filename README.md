# Miga

> **See what changed.** Visual and semantic DOM diff overlay while you develop.

![Miga highlighting real DOM changes and Shadow DOM inspector](https://raw.githubusercontent.com/ivanzamarro/miga/main/docs/media/miga-readme-loop.gif)

Miga overlays observable UI changes (added, removed, moved, resized elements, and whitelisted computed-style deltas) directly onto your live page during frontend development. Instead of comparing off-context screenshots or scanning diffs after an agent or HMR update, you inspect grouped element deltas in context, step through recent edits, flag regressions, and copy a structured Markdown brief straight back to your coding agent.

- **Pure, SSR-safe core** (`miga-ui/core`): immutable snapshots, four-tier identity matching with ambiguity detection, geometric tolerances, element grouping with observable uniform-shift folding, bounded edit history, and JSON/text/agent-prompt exporters.
- **Zero runtime dependencies**: ESM + TypeScript declarations (`6.65 kB` gzip pure `miga-ui/core` total; `23.9 kB` gzip full browser overlay + core total; `1.30 kB` gzip Vite plugin & HMR adapter; `1.62 kB` gzip Webpack 5 plugin & HMR adapter).
- **4K-ready Playful Editorial Shadow DOM inspector**: draggable and resizable floating window (`A−`/`A+` zoom), zero `backdrop-filter` GPU blur, GPU-composited `translate3d` scroll, single-row kind filters, checkerboard-backed color swatches, hatched removal ghosts, SVG movement connectors, Time-Travel Lite edit stepper, pinned baseline toggle, and one-click **Flag + Copy for Agent**.
- **Privacy by default**: never captures `<input>`/`<textarea>`/`<select>` values, free text, cookies, `localStorage`, raw HTML, or arbitrary attributes; redacts sensitive tokens in selectors; makes zero network requests.

**Live interactive playground:** [ivanzamarro.github.io/miga](https://ivanzamarro.github.io/miga/)

## Quick Start

```bash
pnpm add -D miga-ui
# or
npm install -D miga-ui
```

### One-Line Vite Plugin (Recommended)

Add `migaVitePlugin()` to `vite.config.ts`. It sets `apply: 'serve'` so it runs only during `vite dev` and adds **zero bytes** to production builds:

```ts
import { defineConfig } from 'vite';
import { migaVitePlugin } from 'miga-ui/vite';

export default defineConfig({
  plugins: [
    migaVitePlugin({
      // All options are optional:
      // rootSelector: '#app',
      // ignore: ['[data-clock]'],
      // quietMs: 80,
      // timeoutMs: 800,
      // initialOpen: false,
    }),
  ],
});
```

### Manual Vite HMR Attachment

If you prefer wiring HMR manually inside client entry code:

```ts
import { createMiga } from 'miga-ui';
import { attachVite } from 'miga-ui/vite';

if (import.meta.hot) {
  const miga = createMiga({
    root: document.querySelector('#app'),
    ignore: ['[data-clock]'],
  });
  const detach = attachVite(miga, import.meta.hot, { quietMs: 80, timeoutMs: 800 });
  import.meta.hot.dispose(() => {
    detach();
    miga.dispose();
  });
}
```

### One-Line Webpack 5 Plugin

Add `migaWebpackPlugin()` to `webpack.config.ts` / `webpack.config.mjs`. It skips injection unless `mode === 'development'` and the target is non-Node/browser, adding **zero bytes** to production or SSR bundles:

```ts
import { migaWebpackPlugin } from 'miga-ui/webpack';

export default {
  mode: 'development',
  plugins: [
    migaWebpackPlugin({
      // All options are optional:
      // rootSelector: '#app',
      // ignore: ['[data-clock]'],
      // quietMs: 80,
      // timeoutMs: 800,
      // initialOpen: false,
    }),
  ],
};
```

For manual Webpack HMR wiring (`import.meta.webpackHot` or `module.hot`), use `attachWebpack(miga, hot, { quietMs, timeoutMs })` from `miga-ui/webpack`.

### Agent Self-Check Skill (Optional, Dev-Only)

When `migaVitePlugin()` or `migaWebpackPlugin()` is active in dev, it exposes a frozen, strictly read-only `globalThis.__MIGA__` surface (deleted on `hot.dispose`) with three explicit temporal references and zero implicit fallbacks:

- `getLastReport()` / `getLastPrompt()` — latest settled HMR tick.
- `getBaselineReport()` / `getBaselinePrompt()` — diff from the human-pinned baseline, or `null`.
- `getCumulativeReport()` / `getCumulativePrompt()` — diff from the automatic session-start snapshot, or `null` (independent of edit-history rotation; note it may include pre-task edits made earlier in the same tab).
- `getStatus()` — `sessionId`, `navigationType` (`'navigate' | 'reload' | ...`), availability, origin, comparability, `settleReason`, `incomparableReason`, `truncated`, `continuityBroken`, and `historyCount`.

Browser-capable coding agents (Playwright, Chrome DevTools MCP, or any browser runner) can use [skills/miga/SKILL.md](https://github.com/ivanzamarro/miga/blob/main/skills/miga/SKILL.md) to run one read-only `eval` after UI edits and catch unintended shared-CSS or multi-tick regressions before reporting done—without daemons, MCP servers, receipt protocols, or raw transcript access. See [docs/guides/agent-workflows.md](https://github.com/ivanzamarro/miga/blob/main/docs/guides/agent-workflows.md) for multi-file, reviewer-agent, and multi-viewport Playwright workflows.

`attachVite` returns a cleanup function, captures an immutable baseline on `vite:beforeUpdate`, waits for `requestAnimationFrame` plus a configurable mutation quiet window capped by `timeoutMs` (catching CSS-only HMR updates without mutation records), and marks `vite:beforeFullReload` explicitly as `comparable: false` (`settleReason: 'full-reload'`).

### Manual Capture, Time-Travel Lite & Agent Export (Framework-Agnostic)

```ts
import { createMiga, groupDiffForReview } from 'miga-ui';

const miga = createMiga({
  root: document.querySelector('#app'),
  ignore: ['[data-clock]'],
  maxHistory: 10,
});

const baseline = miga.capture();
miga.pinBaseline(baseline);

// Apply one or more DOM/CSS edits, capturing before & after each step:
const diff = miga.compare(baseline, miga.capture());
miga.show(diff);

const grouped = groupDiffForReview(diff);
const history = miga.getHistory(); // Bounded ring buffer + pinnedBaseline

const agentMarkdown = miga.exportAgentPrompt(diff, {
  flaggedGroupIds: grouped.primary.slice(0, 1).map((group) => group.id),
});
const report = miga.export(diff); // JSON-serializable, schemaVersion: 1
const summary = miga.exportText(diff);

miga.clearBaseline();
miga.dispose();
```

### Headless Pure Core (`miga-ui/core`)

Import pure diffing, grouping, edit history, and exporters in Node, SSR, or CI without touching browser globals or bundling the Shadow DOM overlay:

```ts
import {
  compareSnapshots,
  exportAgentPrompt,
  exportJsonReport,
  groupDiffForReview,
} from 'miga-ui/core';
```

## Demos & GitHub Pages Showcase

- **Interactive showcase (`site/`)**: `pnpm run dev:site` (builds statically to `dist-site/` via `pnpm run build:site` with `base: './'`).
- **Manual vanilla demo**: `examples/vanilla/`
- **Real Vite HMR demo**: `examples/vite/`

## Measured Performance & Footprint

Measured with `pnpm run benchmark` on **Apple M1 Pro (`darwin arm64`), Node `v24.21.0`, Chromium `161.0.8219.4`** over a 500-visible-node layout grid (5 warmup + 30 measured iterations, 15 mutated cards/iteration):

| Metric | Measured Result |
| --- | --- |
| Capture (500 visible nodes) | `2.90 ms` p50, `3.50 ms` p95 |
| Pure diff | `0.60 ms` p50, `1.10 ms` p95 |
| Combined capture + diff | `3.50 ms` p50, `4.10 ms` p95, `4.30 ms` max |
| Pure core subpath (`dist/core/index.js` + shared core chunk) | `6.65 kB` gzip (`19.24 kB` raw) |
| Full browser library (`dist/index.js` + shared core chunk) | `24.8 kB` gzip (`78.6 kB` raw) |
| Vite plugin & HMR adapter (`dist/adapters/vite.js`) | `1.30 kB` gzip (`2.97 kB` raw) |
| Webpack 5 plugin & HMR adapter (`dist/adapters/webpack.js`) | `1.62 kB` gzip (`3.88 kB` raw) |

## Verification

```bash
pnpm run check         # Biome lint + format check
pnpm run typecheck     # Strict TypeScript check
pnpm run test:unit     # Offline Vitest unit suite
pnpm run test:browser  # Real Chromium Playwright suite (capture, overlay, React 19, Vite, Webpack)
pnpm run build         # ESM library + TypeScript declarations
pnpm run size:check    # Bundle gzip budget verification
pnpm run build:site    # Static GitHub Pages showcase build
pnpm run benchmark     # Reproducible 500-node Chromium benchmark
```

## Limitations & Uncertainties (v0)

- **Explicitly out of v0 scope**: internal pixels of `<canvas>`, CSS pseudo-elements (`::before`/`::after`), `<video>` frames, image bitmap changes, closed Shadow DOM roots, cross-origin `<iframe>`s, and source-line causal attribution.
- **Full reloads & viewport resizes**: recorded honestly as `comparable: false` rather than drawing misleading ghost outlines.
- **Historical steps**: stepping backward in Time-Travel Lite hides live-page highlight boxes rather than drawing misaligned marks over drifted live DOM.
- **Dynamic noise**: live clocks, network-driven lists, and animations can generate non-code diffs unless excluded via `data-miga-ignore` or `ignore: [...]`.
- **Heuristic matching**: when neither unique `data-miga-key`, unique `id`, nor same-session `WeakMap` reference matches, structural matching requires both score and runner-up margin; ambiguous pairings are left unmatched and flagged `ambiguous: true` rather than guessed.
- **Unvalidated product assumptions**: real developer time-to-spot improvements and external adoption remain unmeasured until tested with developers outside this repository.

## Origins & Why Now

- **Why now**: Coding agents and rapid HMR loops routinely alter live UIs faster than developers can audit by reading code diffs or eyeballing screenshots. Miga surfaces observable DOM and computed-style evidence directly in context and lets developers copy structured feedback back to an agent.
- **Origins & references**: Studied prior art documented in [docs/research/prior-art.md](https://github.com/ivanzamarro/miga/blob/main/docs/research/prior-art.md), including DOM Viz (`paul-jean/dom-viz`, initial commit `2014-03-18`, no explicit license — zero code copied), React Scan (`aidenybai/react-scan`, MIT — zero code copied), Vite HMR API, `MutationObserver`, `getComputedStyle`/`getBoundingClientRect`, and Playwright snapshot stability patterns. All code in Miga is written from scratch.

## License

MIT — see [LICENSE](https://github.com/ivanzamarro/miga/blob/main/LICENSE).
