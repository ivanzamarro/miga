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
- **Session cumulative baseline**: `getCumulativeReport()` / `getCumulativePrompt()` — diff from the page just before the dev tab's first edit, or `null` before any HMR update settles.
  - **Scope warning**: Session baseline is **not** a task baseline. It may contain edits made in the same browser tab before your current task started. Never assume every session change came from your edits.
- **Status**: `getStatus()` — `update` (`pending`, `count`, `latestFrom`, `ageMs`), `sessionId`, `navigationType`, availability, origin, comparability, `settleReason`, `incomparableReason`, `truncated`, `continuityBroken`, and `historyCount`.

## Workflow (1 Extra Tool Call per Edit)

1. After you save a UI or CSS edit, run **one** read-only browser `eval` in the open dev tab. It waits up to 5 s for the update to settle. Replace the final `0` with the `status.update.count` from your previous read in this tab. If this is your first edit in the tab, read `globalThis.__MIGA__?.getStatus()` once **before** you save, and keep `sessionId` and `update.count`:
   ```js
   (async (seen) => {
     const m = globalThis.__MIGA__;
     if (!m) return null;
     const end = Date.now() + 5000;
     while (Date.now() < end) {
       const { pending, count } = m.getStatus().update;
       if (!pending && count > seen) break;
       await new Promise((done) => setTimeout(done, 100));
     }
     return {
       status: m.getStatus(),
       latest: m.getLastPrompt(),
       baseline: m.getBaselinePrompt(),
       cumulative: m.getCumulativePrompt(),
     };
   })(0)
   ```
   Use `getLastReport()` / `getBaselineReport()` / `getCumulativeReport()` when you need structured JSON `changes` (selectors, `dx`/`dy`/`dw`/`dh`, `styleDeltas`).

   **Check `status.update` before you trust `latest`**, which may describe an older edit:

   | `status.update` | Meaning |
   | --- | --- |
   | `status.sessionId` is not the one you had | The page reloaded and `seen` is void. Unverified: Miga lost the state before your edit. |
   | `pending` | Still settling after 5 s, or something on the page never stops moving. Unverified: read once more, then report it as such. |
   | `count === seen`, or `ageMs` is older than your edit | No update from your edit yet. Read once more, then look for a compile error, the wrong route, or a lost dev server. In Next.js it can also mean that the edit changed nothing in the DOM or the stylesheets. |
   | `latestFrom <= seen` | The page updated, but nothing Miga tracks changed, and `latest` is from an older edit. Read it as zero changes. |
   | `latestFrom > seen` | `latest` describes a new update. It may still report 0 elements. |

   If you expected a visible change and got zero, suspect a selector that matches nothing or loses the cascade, unless you edited a blind spot below.

   In Next.js any DOM change counts as an update. If the page changes on its own (clock, live data), read once more before you conclude that an edit had no effect.
2. **Choose which view to inspect**:
   - Inspect `latest` for the edit you just saved.
   - Inspect `baseline` whenever `status.hasPinnedBaseline === true` (the human pinned the page as it was just before one of the edits, usually the first of this task).
   - Inspect `cumulative` across multi-file or multi-tick edits to catch regressions introduced in earlier HMR ticks that no longer appear in `latest` (keeping the pre-task caveat in mind).
3. **Fail closed on incomplete, broken, or post-reload evidence**:
   - Check `status.sessionId`, `status.navigationType`, `status.continuityBroken`, and the target reference's status (`status.latest`, `status.baseline`, or `status.cumulative`).
   - A full page reload destroys the document and boots a fresh controller with `continuityBroken === false` and a new `sessionId`:
     - If `status.sessionId` changed since an earlier read, continuity across your edits was broken by a full reload.
     - If `status.navigationType === 'reload'`, this session started after a page reload — never assume `cumulative` covers edits made before that reload.
   - If `status.update.pending === true`, the target prompt/report is `null`, `ref.comparable === false` (`full-reload` or `viewport-changed`), `status.continuityBroken === true`, `ref.settleReason === 'timeout'`, or `ref.truncated === true`, state explicitly that the edit is **unverified or incomplete in Miga** and cite the reason.
   - Never present a timed-out, truncated, or post-full-reload result as clean evidence.
4. Inspect reported `changes` for unintended collateral damage:
   - Shared CSS bleeding into unrelated selectors (`style-changed`)
   - Unexpected sibling or layout shifts (`moved` / `resized`)
   - Unintended `added` or `removed` elements
5. Fix any unintended regression and re-run the `eval`, passing the last `update.count`, before reporting done.

## Honesty Guardrails

- **Scoped observability only**: Miga tracks DOM geometry plus 44 whitelisted computed styles: spacing, color, type, borders, shadows, backgrounds, opacity, filters, transforms, clipping, `position`, `zIndex`, `overflow`, `cursor`, and `pointerEvents`. It includes `::before`/`::after` and open shadow roots. Flex, grid, and gap show up as geometry.
- **Known blind spots**: text edits that keep the same size (text is never read), pixels inside `<canvas>`, `<video>`, and `<img>`, closed shadow roots, and `<iframe>` contents. Miga reports a new `zIndex` or `overflow`, not whether something ends up covered or cut.
- **Uncertain pairs**: `ambiguous: true` (`[ambiguous]` in text) means identical neighbors could also explain the change. Check that element before you act on it.
- **Zero-change wording**: When your update settled and the checked reference has `ref.comparable === true`, `ref.settleReason !== 'timeout'`, `!ref.truncated`, `!status.continuityBroken`, and `report.summary.total === 0` (or the prompt reports `0 elements`), report *"no unexpected geometry or whitelisted style drift detected"* — never claim *"visually verified"*.
- **Read-only boundary**: Read only `globalThis.__MIGA__`; never mutate page globals or scrape Miga's Shadow DOM.
