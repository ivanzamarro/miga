---
name: miga
description: Self-check UI and CSS edits on a Vite, Next.js, or Webpack dev page with migaVitePlugin(), startMigaNext()/withMiga(), or migaWebpackPlugin() using a browser tool (Orca Browser, Playwright, Chrome DevTools MCP). Use immediately after UI or CSS edits when the dev tab was already open before editing.
---

# Miga Agent Self-Check

Verify UI and CSS edits against Miga's redacted HMR/Fast Refresh diff when a browser tab was already open on the target Vite, Next.js, or Webpack dev route before editing. Miga provides **evidence, not verdicts**.

## Temporal References (Zero Implicit Fallbacks)

`globalThis.__MIGA__` is frozen and strictly read-only. Pick the exact reference you need — methods never fall back to another reference:

- **Latest HMR tick**: `getLastReport()` / `getLastPrompt()` — only the most recent settled HMR update.
- **Pinned task baseline**: `getBaselineReport()` / `getBaselinePrompt()` — diff from the human-pinned baseline, or `null` if no baseline is pinned.
- **Session cumulative baseline**: `getCumulativeReport()` / `getCumulativePrompt()` — diff from the dev tab's automatic initial capture, or `null` before any HMR update settles.
  - **Scope warning**: Session baseline is **not** a task baseline. It may contain edits made in the same browser tab before your current task started. Never assume every session change came from your edits.
- **Reference status**: `getStatus()` — `sessionId`, `navigationType`, availability, origin, comparability, `settleReason`, `incomparableReason`, `truncated`, `continuityBroken`, and `historyCount`.

## Workflow (1 Extra Tool Call)

1. After a UI or CSS edit settles in the open dev tab, run **one** read-only browser `eval`:
   ```js
   (() => {
     const m = globalThis.__MIGA__;
     if (!m) return null;
     return {
       status: m.getStatus(),
       latest: m.getLastPrompt(),
       baseline: m.getBaselinePrompt(),
       cumulative: m.getCumulativePrompt(),
     };
   })()
   ```
   Use `getLastReport()` / `getBaselineReport()` / `getCumulativeReport()` when you need structured JSON `changes` (selectors, `dx`/`dy`/`dw`/`dh`, `styleDeltas`).
2. **Choose which view to inspect**:
   - Inspect `latest` for the edit you just saved.
   - Inspect `baseline` whenever `status.hasPinnedBaseline === true` (the human pinned the exact starting point for this task).
   - Inspect `cumulative` across multi-file or multi-tick edits to catch regressions introduced in earlier HMR ticks that no longer appear in `latest` (keeping the pre-task caveat in mind).
3. **Fail closed on incomplete, broken, or post-reload evidence**:
   - Check `status.sessionId`, `status.navigationType`, `status.continuityBroken`, and the target reference's status (`status.latest`, `status.baseline`, or `status.cumulative`).
   - A full page reload destroys the document and boots a fresh controller with `continuityBroken === false` and a new `sessionId`:
     - If `status.sessionId` changed since an earlier read, continuity across your edits was broken by a full reload.
     - If `status.navigationType === 'reload'`, this session started after a page reload — never assume `cumulative` covers edits made before that reload.
   - If the target prompt/report is `null`, `ref.comparable === false` (`full-reload` or `viewport-changed`), `status.continuityBroken === true`, `ref.settleReason === 'timeout'`, or `ref.truncated === true`, state explicitly that the edit is **unverified or incomplete in Miga** and cite the reason.
   - Never present a timed-out, truncated, or post-full-reload result as clean evidence.
4. Inspect reported `changes` for unintended collateral damage:
   - Shared CSS bleeding into unrelated selectors (`style-changed`)
   - Unexpected sibling or layout shifts (`moved` / `resized`)
   - Unintended `added` or `removed` elements
5. Fix any unintended regression and re-run the single read-only `eval` before reporting done.

## Honesty Guardrails

- **Scoped observability only**: Miga tracks DOM geometry plus 12 whitelisted computed styles (`padding*`, `margin*`, `color`, `backgroundColor`, `fontSize`, `borderRadius`).
- **Known blind spots**: Miga does not detect `z-index` stacking overlap, `overflow` clipping, `opacity`, text typos, `<canvas>`, `<video>`, pseudo-elements (`::before`/`::after`), or closed shadow roots.
- **Zero-change wording**: When the checked reference has `ref.comparable === true`, `ref.settleReason !== 'timeout'`, `!ref.truncated`, `!status.continuityBroken`, and `report.summary.total === 0` (or the prompt reports `0 elements`), report *"no unexpected geometry or whitelisted style drift detected"* — never claim *"visually verified"*.
- **Read-only boundary**: Read only `globalThis.__MIGA__`; never mutate page globals or scrape Miga's Shadow DOM.
