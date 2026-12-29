# Prior Art and Competitive Landscape

> Verified research snapshot for Miga's v0 architecture, differentiators, and license boundaries.

## 1. Key Technical References

### DOM Viz (`paul-jean/dom-viz`)
- **Repository:** [github.com/paul-jean/dom-viz](https://github.com/paul-jean/dom-viz)
- **Origin:** Verified initial commit on `2014-03-18` (32 commits total; last pushed `2015-08-25`).
- **License:** No explicit license (`LICENSE` file absent, no license statement in `README.md`, GitHub metadata reports `license: null`). Under default copyright law, treat as all-rights-reserved.
- **How it works:** A Chrome browser extension that uses Google's `mutation-summary` library to observe live DOM mutations and briefly flash affected nodes with CSS3 animations/outlines.
- **Gap relative to Miga:** Browser-extension-only, relies on raw DOM mutation events (missing CSS-only stylesheet edits that emit no mutation records), does not compute before/after layout geometry or computed-style deltas, and provides no structured export.

### React Scan (`aidenybai/react-scan`)
- **Repository:** [github.com/aidenybai/react-scan](https://github.com/aidenybai/react-scan)
- **Origin:** Created `2024-09-02`.
- **License:** MIT License.
- **How it works:** Uses `bippy` to hook into React's Fiber reconciler (`onCommitFiberRoot` via the React DevTools global hook). Mounts a floating Preact toolbar inside an isolated Shadow DOM (`#react-scan-root`) and paints component render-outline pulses onto an overlay canvas.
- **Why React render highlighting is not a visual DOM diff:**
  1. **False positives:** React components frequently re-render without changing a single DOM node, pixel, or computed style (idempotent/wasted renders).
  2. **False negatives:** Visual changes triggered outside React's Fiber commit—such as CSS-only HMR, media queries, sibling/ancestor layout reflows, or non-React DOM updates—are invisible to render hooks.
  3. **Different question:** React Scan measures *render frequency and performance* for React apps (and can conflict with React DevTools on the shared global hook). Miga reports *observable before/after DOM, geometry, and style changes* across any frontend stack.

### Vite HMR Client API
- **Documentation:** [vite.dev/guide/api-hmr](https://vite.dev/guide/api-hmr.html)
- **Relevant client events (`import.meta.hot.on`):**
  - `vite:beforeUpdate`: Fired immediately before Vite applies a hot module replacement.
  - `vite:afterUpdate`: Fired immediately after Vite replaces and executes updated modules.
  - `vite:beforeFullReload`: Fired when an update cannot be hot-applied and Vite triggers a full page reload.
- **Why `vite:afterUpdate` does not guarantee DOM stability:**
  - Framework schedulers (React concurrent commits, Vue `nextTick`, Svelte microtasks, async effects) often flush DOM writes after the module replacement callback returns.
  - CSS HMR (`<style>` injection or `<link>` replacement) and web font/asset updates may not finish style recalculation and layout until a subsequent animation frame.
  - Transitions, animations, or chained observers can continue shifting geometry after the first paint.
- **Design implication:** Miga captures the pre-update snapshot on `vite:beforeUpdate`, waits after `vite:afterUpdate` using `requestAnimationFrame` plus a short mutation quiet window bounded by a timeout cap, and tags every comparison explicitly (`manual`, `settled`, `timeout`, or `full-reload` recorded as non-comparable in v0).

## 2. Bounded Landscape Search (2024-2026)

A bounded web search was conducted across 2024-2026 for live visual DOM diff libraries, HMR UI diff tools, and in-page diff overlays. Existing tools cluster into four adjacent categories:

| Category | Examples | What they do | Why they differ from Miga |
| --- | --- | --- | --- |
| Programmatic DOM patchers | `diff-dom`, `diff-dom-streaming` | Compute DOM patches to apply live tree mutations | Patch engines, not developer-facing visual overlays or geometric/style reporters |
| Framework render profilers | React Scan, React DevTools highlight updates, Vue DevTools | Flash components when framework renders commit | Framework-specific render tracking, not before/after layout or CSS diffing |
| Visual regression / CI diffing | Chromatic Diff Inspector, Playwright/Cypress screenshot diffs | Off-context pixel/bitmap comparison in CI or test runs | Offline image diffs rather than live, in-page semantic feedback during HMR |
| Browser extensions | DOM Snapshot & Diff, HTML Compare extensions | Manual page-state or URL comparison inside Chrome | Manual extension workflows without HMR lifecycle hooks or embeddable library APIs |

Within this bounded search, no direct functional equivalent combining framework-agnostic in-page geometric and computed-style DOM diffing, automatic Vite HMR settling, and privacy-redacted structured export was identified. **Note:** Not finding a direct equivalent in a bounded search does not prove none exists.

## 3. Three Concrete Differentiators

1. **In-page semantic, geometric, and computed-style diff (not pixel diffing or render flashing):** Compares bounded before/after DOM snapshots to overlay additions, removals, moves, resizes (with ancestor-shift grouping and configurable pixel tolerance), and whitelisted computed-style deltas directly on the live page—detecting CSS-only HMR updates that emit no `MutationObserver` records.
2. **Framework-agnostic pure core with decoupled HMR settle lifecycle:** Keeps diffing pure, SSR-safe, and zero-dependency (`src/core/`), exposes a manual capture API for any stack, and isolates automatic Vite/Webpack HMR triggering (`miga-ui/vite`, `miga-ui/webpack`) with explicit async settling and comparison status tagging (`manual`, `settled`, `timeout`, `full-reload`).
3. **Privacy-by-default, agent-ready structured evidence:** Never captures input values, free text, cookies, raw HTML, or arbitrary attributes by default; renders inside an isolated Shadow DOM; and exports versioned JSON (`schemaVersion`) plus plain-text summaries strictly in-browser for both human developers and coding agents.

## 4. License Hygiene

- **Zero third-party code copied:** Miga contains no copied source code, stylesheets, or assets from `paul-jean/dom-viz`, `aidenybai/react-scan`, Vite, or any other third-party repository. All implementation is original.
- **License boundaries:**
  - `paul-jean/dom-viz` has no explicit license (all rights reserved by default); it is referenced strictly as historical prior art.
  - `aidenybai/react-scan` (MIT) and Vite (MIT) are referenced for architectural patterns (Shadow DOM isolation, HMR client events) only; Miga maintains zero runtime dependencies.
