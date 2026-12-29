# Agent Workflows with Miga

Miga provides **observable UI evidence, not verdicts**. Coding agents inspect live redacted diffs through the frozen, read-only `globalThis.__MIGA__` surface (or pure `miga-ui/core` in Playwright)—with zero MCP servers, zero local daemons, zero receipt protocols, and zero orchestration frameworks.

---

## 1. Multi-File & Multi-Tick Changes

A single task often spans 2–5 file edits (`Button.css`, `tokens.css`, `Checkout.tsx`). Each save triggers a separate HMR tick, so `getLastReport()` only shows the **most recent** tick and can hide a regression introduced in tick #1.

Use **one** read-only browser `eval` against `globalThis.__MIGA__` to inspect all three temporal references without implicit fallbacks:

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

| Reference | Methods | Source | When to use |
| --- | --- | --- | --- |
| **Latest** | `getLastReport()` / `getLastPrompt()` | Most recent settled HMR tick | Confirm the exact edit you just saved. |
| **Pinned** | `getBaselineReport()` / `getBaselinePrompt()` | Human-pinned baseline (or `null`) | Exact task-scoped diff whenever `status.hasPinnedBaseline === true`. |
| **Session** | `getCumulativeReport()` / `getCumulativePrompt()` | Initial tab boot snapshot (or `null`) | Multi-tick drift across edits when no manual baseline was pinned. |

**Important scope caveat:** `getCumulativeReport()` starts when the dev tab opened, **not** when your agent task started. It may include edits made earlier in the same tab. Never assume every change in `cumulative` came from your task, and never fall back silently between references.

---

## 2. Cumulative Visual Inspection (Human + Agent)

### Human-Pinned Task Baseline (Cleanest Scope)

1. Either pin programmatically before the first edit (`miga.pinBaseline(miga.capture())`), or after the first HMR edit opens Miga's Shadow DOM HUD, click **Pin baseline** (which locks the pre-edit snapshot of the selected history step; note the HUD mounts on the first settled HMR diff).
2. Let the agent apply multi-file edits across several HMR ticks.
3. Both human (**Since baseline** toggle in the HUD) and agent (`getBaselinePrompt()` / `getBaselineReport()`) see the exact cumulative diff from the pinned snapshot.
4. Reverted regressions disappear cleanly from the cumulative diff.

### Autonomous Session Baseline (Zero Human Setup)

When the developer leaves the dev tab open without pinning a baseline:

1. Miga automatically retains the initial stable boot snapshot independently of `history.entries` (rotating past `maxHistory` never shifts the session reference).
2. After tick #3, the agent reads `getCumulativePrompt()` to catch collateral regressions introduced in tick #1 (for example, shared CSS bleeding into a header or card).

### Fail-Closed Continuity Checks

Always check `status` (top-level `status.sessionId`, `status.navigationType`, `status.continuityBroken`, and per-reference `status.latest` / `status.baseline` / `status.cumulative`) before trusting a zero-change result:

- `report === null` -> no HMR diff settled yet (or no pinned baseline).
- `ref.comparable === false` (`full-reload` or `viewport-changed`) -> **unverified by Miga**.
- `status.continuityBroken === true` -> an in-page `full-reload` event fired; Miga does not silently reset the session baseline.
- **Document reload continuity (`sessionId` + `navigationType`)**: When Vite or Webpack executes a real full page reload, the browser destroys the document and creates a brand-new controller (`continuityBroken: false`, `historyCount: 0`, fresh post-reload `sessionBaseline`). Do **not** rely on `continuityBroken` alone:
  - Compare `status.sessionId` across reads: a new `sessionId` proves the previous controller was destroyed.
  - Check `status.navigationType === 'reload'`: even without an earlier read, `'reload'` indicates this document started after a reload, so `cumulative` only covers edits made after that reload.
- `ref.settleReason === 'timeout'` -> DOM was still mutating when the settle window expired; never report clean.
- `ref.truncated === true` -> snapshot hit `maxNodes` (`1000`), `maxDepth` (`32`), or `maxTimeMs` (`100`).

---

## 3. Independent Reviewer Agents

Do not rely on a builder agent self-certifying its own UI change. Use two independent reads instead of a custom receipt protocol:

1. **Builder agent:** Edits code, checks `globalThis.__MIGA__` (`getBaselinePrompt()` or `getCumulativePrompt()`), fixes unintended collateral drift, and hands off the Git diff plus the redacted `ExportReport` (`getBaselineReport()` or `getCumulativeReport()`).
2. **Independent reviewer agent:** Opens the running route (or runs a clean Playwright check against base vs. branch), inspects the Git diff alongside fresh Miga output, and checks blind spots Miga cannot observe (such as visual stacking, clipping, or copy typos).

---

## 4. Responsive Verification with Separate Playwright Contexts

Never resize a developer's live HMR tab—Miga intentionally marks `viewport-changed` as `comparable: false`. To check desktop and mobile viewports deterministically, run separate Playwright contexts importing the existing browser bundle or pure `miga-ui/core`:

```ts
import { chromium } from '@playwright/test';
import { compareSnapshots, exportAgentPrompt, exportJsonReport } from 'miga-ui/core';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

// Capture `before` (base server URL) and `after` (branch server URL) in fresh contexts
// per viewport using `createMiga({ root }).capture()`, then compare in Node:
for (const vp of VIEWPORTS) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  // ...capture beforeSnap on base URL and afterSnap on branch URL at the same viewport...
  // const diff = compareSnapshots(beforeSnap, afterSnap, { settleReason: 'manual' });
  // console.log(vp.name, exportAgentPrompt(diff));
  // JSON.stringify(exportJsonReport(diff));
  await ctx.close();
  await browser.close();
}
```

Each viewport stays 100 % comparable (`beforeViewport === afterViewport`) with zero bytes added to Miga's dev overlay.

---

## 5. Structured Reports (`ExportReport`, `schemaVersion: 1`)

When a tool or CI step needs structured JSON instead of Markdown, read `getLastReport()`, `getBaselineReport()`, or `getCumulativeReport()` (or call `exportJsonReport(diff)` from `miga-ui/core`):

```json
{
  "schemaVersion": 1,
  "settleReason": "settled",
  "comparable": true,
  "incomparableReason": null,
  "beforeViewport": { "width": 1280, "height": 800, "scrollX": 0, "scrollY": 0, "devicePixelRatio": 1 },
  "afterViewport": { "width": 1280, "height": 800, "scrollX": 0, "scrollY": 0, "devicePixelRatio": 1 },
  "beforeTruncation": { "truncated": false, "reason": "none", "capturedNodes": 42, "maxNodes": 1000, "maxDepth": 32, "elapsedMs": 1.2 },
  "afterTruncation": { "truncated": false, "reason": "none", "capturedNodes": 42, "maxNodes": 1000, "maxDepth": 32, "elapsedMs": 1.1 },
  "summary": {
    "added": 0,
    "removed": 0,
    "moved": 1,
    "resized": 1,
    "styleChanged": 1,
    "derivedShifts": 0,
    "total": 3
  },
  "changes": [
    {
      "id": "resized:node-4->node-4",
      "kind": "resized",
      "selector": "button[data-miga-key=\"checkout-btn\"]",
      "tag": "button",
      "confidence": "explicit-key",
      "beforeDocRect": { "x": 24, "y": 180, "width": 180, "height": 40 },
      "afterDocRect": { "x": 24, "y": 180, "width": 180, "height": 56 },
      "dx": 0,
      "dy": 0,
      "dw": 0,
      "dh": 16,
      "styleDeltas": [],
      "derivedFromAncestorId": null,
      "ambiguous": false
    }
  ]
}
```

Every `ExportReport` is privacy-redacted by default: zero input values, zero free text, zero cookies, zero raw HTML, and redacted sensitive selector tokens.

---

## 6. Explicit Limitations & Blind Spots

Miga observes **DOM bounding-box geometry** plus **12 whitelisted computed styles** (`padding*`, `margin*`, `color`, `backgroundColor`, `fontSize`, `borderRadius`) up to `1,000` visible nodes per snapshot.

Miga **does not** detect:

- `z-index` stacking overlap or occlusion
- `overflow: hidden` text/element clipping
- `opacity`, `visibility` paint artifacts, filters, shadows, or gradients
- Text content typos (free text is intentionally never captured for privacy)
- `<canvas>`, `<video>`, `<img>` bitmap internals, SVG path internals
- CSS pseudo-elements (`::before`, `::after`)
- Closed shadow roots or cross-origin `<iframe>` contents

When `comparable === true`, `settleReason !== 'timeout'`, `!truncated`, and `summary.total === 0`, report **"no unexpected geometry or whitelisted style drift detected"**—never claim **"visually verified"**.
