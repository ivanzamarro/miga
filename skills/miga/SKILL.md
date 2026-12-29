---
name: miga
description: Self-check UI and CSS edits on a Vite or Webpack dev page with migaVitePlugin() or migaWebpackPlugin() using a browser tool (Playwright, Chrome DevTools MCP, or any browser runner). Use immediately after UI or CSS edits when the dev tab was already open before editing.
---

# Miga Agent Self-Check

Verify UI and CSS edits against Miga's redacted HMR diff when a browser tab was already open on the target Vite or Webpack dev route before the edit.

## Workflow (1 Extra Tool Call)

1. After a UI or CSS edit settles in the open dev tab, run **one** read-only browser `eval`:
   ```js
   (() => ({
     report: globalThis.__MIGA__?.getLastReport() ?? null,
     prompt: globalThis.__MIGA__?.getLastPrompt() ?? null,
   }))()
   ```
2. Fail closed on missing or incomparable diffs:
   - If `report === null` or `report.comparable === false` (`full-reload` or `viewport-changed`), state that the edit is **unverified by Miga** and include the reason.
3. Inspect `prompt` and `report.changes` for unintended collateral damage:
   - Shared CSS bleeding into unrelated selectors (`style-changed`)
   - Unexpected sibling or layout shifts (`moved` / `resized`)
   - Unintended `added` or `removed` elements
4. Fix any unintended regression and re-run the single read-only `eval` before reporting done.

## Honesty Guardrails

- **Scoped observability only**: Miga tracks DOM geometry plus 12 whitelisted computed styles (`padding*`, `margin*`, `color`, `backgroundColor`, `fontSize`, `borderRadius`).
- **Known blind spots**: Miga does not detect `z-index` stacking overlap, `overflow` clipping, `opacity`, text typos, `<canvas>`, `<video>`, pseudo-elements (`::before`/`::after`), or closed shadow roots.
- **Zero-change wording**: When `report.comparable === true` and `report.summary.total === 0`, report *"no unexpected geometry or whitelisted style drift detected"* — never claim *"visually verified"*.
- **Read-only boundary**: Read only `globalThis.__MIGA__`; avoid mutating page globals or scraping Miga's Shadow DOM.
