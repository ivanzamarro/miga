// Playful editorial showcase powered by the real createMiga() DOM diff engine.
import {
  createMiga,
  type Diff,
  type ElementDiffGroup,
  groupDiffForReview,
  type MigaInstance,
} from '@/index';
import { type CrumbController, mountCrumbCharacter } from './crumb/controller';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ORDER_NOTE_DEMO_VALUE = 'demo-card-4242';
const COPY_RESET_MS = 1500;

const SETUP_SNIPPETS = {
  vite: [
    "import { defineConfig } from 'vite';",
    "import { migaVitePlugin } from 'miga-ui/vite';",
    '',
    'export default defineConfig({',
    '  plugins: [migaVitePlugin()],',
    '});',
  ].join('\n'),
  'next-turbo': [
    '// app/miga-dev.tsx (render in layout.tsx in dev)',
    "'use client';",
    "import { useEffect } from 'react';",
    "import { startMigaNext } from 'miga-ui/next';",
    '',
    'export function MigaDev() {',
    '  useEffect(() => startMigaNext(), []);',
    '  return null;',
    '}',
  ].join('\n'),
  'next-webpack': [
    '// next.config.mjs (for next dev --webpack)',
    "import { withMiga } from 'miga-ui/next';",
    '',
    'export default withMiga({',
    '  reactStrictMode: true,',
    '});',
  ].join('\n'),
  webpack: [
    "import { migaWebpackPlugin } from 'miga-ui/webpack';",
    '',
    'export default {',
    "  mode: 'development',",
    '  plugins: [migaWebpackPlugin()],',
    '};',
  ].join('\n'),
} as const;

const AGENT_SNIPPETS = {
  eval: [
    '(async (seen) => {',
    '  const m = globalThis.__MIGA__;',
    '  if (!m) return null;',
    '  const end = Date.now() + 5000;',
    '  while (Date.now() < end) {',
    '    const { pending, count } = m.getStatus().update;',
    '    if (!pending && count > seen) break;',
    '    await new Promise((done) => setTimeout(done, 100));',
    '  }',
    '  return {',
    '    status: m.getStatus(),',
    '    latest: m.getLastPrompt(),',
    '    baseline: m.getBaselinePrompt(),',
    '    cumulative: m.getCumulativePrompt(),',
    '  };',
    '})(0)',
  ].join('\n'),
  skill: [
    '<!-- In AGENTS.md or CLAUDE.md -->',
    'After UI or CSS edits on a running Vite/Next/Webpack dev page,',
    'follow `node_modules/miga-ui/skills/miga/SKILL.md` and run',
    'one read-only eval against `globalThis.__MIGA__` (latest,',
    'baseline, cumulative + status) before reporting done.',
  ].join('\n'),
} as const;

interface UseCaseRecipe {
  readonly id: string;
  readonly pillLabel: string;
  readonly pillClass: string;
  readonly when: string;
  readonly inputLabel: string;
  readonly copyLabel: string;
  readonly format: 'prompt' | 'code';
  readonly input: string;
  readonly outputTag: string;
  readonly output: string;
  readonly tip: string;
}

const USE_CASE_RECIPES: readonly UseCaseRecipe[] = [
  {
    id: 'cascade',
    pillLabel: '01 · CSS Cascade',
    pillClass: 'pill-modified',
    when: 'When editing a shared class, button primitive, or design token where git diff is two lines of CSS while distant components 2,000 px below the fold silently inherit the change.',
    inputLabel: 'Prompt · Claude Code / Codex / Cursor',
    copyLabel: 'Copy prompt',
    format: 'prompt',
    input: [
      'Update the primary CTA button padding from 10px to 16px and border-radius from 8px to 999px, without affecting review badges or footer controls that share base button tokens.',
      '',
      'Use the Miga skill (node_modules/miga-ui/skills/miga/SKILL.md) against the open dev tab after HMR settles. Inspect every changed element—including below the fold—and tighten your selector if any unrelated element changed size, position, or borderRadius.',
    ].join('\n'),
    outputTag: 'getLastPrompt() · Markdown',
    output: [
      '## Observed UI changes (8 elements)',
      '- **hero-cta** (`[data-miga-key="hero-cta"]`): Padding 10px → 16px, Radius 8px → 999px, Size +12×12px',
      '- **span.badge in review-card-4** (`#reviews > article:nth-of-type(4) > span.badge`): Radius 8px → 999px',
      '- **button.pill in site-footer** (`footer.site-footer > button.pill`): Padding 10px → 16px, Radius 8px → 999px, Size +12×12px',
      '+ 5 elements shifted ↓ 12px',
    ].join('\n'),
    tip: 'Miga captures up to 5,000 visible nodes, not just the current viewport. It tracks geometry plus 44 styles, ::before, ::after, and open shadow roots. It never reads text, so a typo that keeps the same size goes unseen.',
  },
  {
    id: 'review',
    pillLabel: '02 · Human Review',
    pillClass: 'pill-added',
    when: 'When an agent finishes a multi-component UI edit and you want to flag unintended side effects right on the live page and paste a surgical, redacted revert brief back into chat.',
    inputLabel: 'Prompt · Paste after clicking Copy for Agent',
    copyLabel: 'Copy prompt',
    format: 'prompt',
    input: [
      'Keep the new filter button, and revert only the flagged collateral changes Miga caught on the live page. After fixing, re-check with the Miga skill (node_modules/miga-ui/skills/miga/SKILL.md) to confirm those regressions are cleared:',
      '',
      '## Flagged UI changes to review / revert',
      '- **promo-pill** (`[data-miga-key="promo-pill"]`): Removed span',
      '- **checkout-cta** (`[data-miga-key="checkout-cta"]`): Margin top 12px → 28px, Moved ↓ 16px',
      'Unflagged: 4 other changed elements omitted.',
    ].join('\n'),
    outputTag: 'Shadow DOM HUD · Flagged',
    output: [
      'Miga HUD · 6 elements changed · settled',
      'History: Since baseline (3)                  [Since baseline]',
      '',
      '− promo-pill          Removed span                  [Flagged]',
      '+ filter-drawer-btn   Added button                     [Flag]',
      '~ checkout-cta        Margin top 12px → 28px, ↓ 16px [Flagged]',
      '▸ 3 elements shifted ↓ 8px',
      '',
      '[Copy for Agent (2 flagged)]  [Copy JSON]           ↑↓ · Esc',
    ].join('\n'),
    tip: 'Form values (<input>, <textarea>, <select>), free text, and token-like selector segments are excluded at capture time, so Copy for Agent never pastes test credentials or user input into chat.',
  },
  {
    id: 'agent',
    pillLabel: '03 · Agent Loop',
    pillClass: 'pill-moved',
    when: 'When a browser-capable agent (Playwright, Chrome DevTools MCP, or Orca Browser) edits a running Vite, Next.js, or Webpack dev route and should verify its own HMR diff in one call before reporting done.',
    inputLabel: 'Prompt · Autonomous Agent Self-Check',
    copyLabel: 'Copy prompt',
    format: 'prompt',
    input: [
      'The app is open at http://localhost:5173 with Miga active. Follow node_modules/miga-ui/skills/miga/SKILL.md:',
      '',
      '1. Tighten .summary-row padding from 12px to 8px inside the cart summary card.',
      '2. Right after saving, run the one read-only browser eval from the skill. It waits for HMR to settle and returns status, latest, baseline, and cumulative.',
      "3. Check status.update to confirm that latest describes your edit. Fail closed if comparable === false, continuityBroken === true, settleReason === 'timeout', or truncated === true; fix any unintended drift before finishing.",
    ].join('\n'),
    outputTag: 'globalThis.__MIGA__ · 1-call eval',
    output: [
      '{',
      '  "status": {',
      '    "sessionId": "miga-m8x4k2-1",',
      '    "navigationType": "navigate",',
      '    "historyCount": 2,',
      '    "continuityBroken": false,',
      '    "latest": { "available": true, "comparable": true, "settleReason": "settled", "truncated": false }',
      '  },',
      '  "latest": "## Observed UI changes (3 elements)\\n- **cart-summary**: Height -16px\\n- **div.summary-row**: Padding 12px → 8px, Height -8px\\n- **checkout-cta**: Moved ↑ 16px"',
      '}',
    ].join('\n'),
    tip: "A full page reload boots a fresh sessionId (navigationType: 'reload'); SKILL.md instructs agents to report broken continuity as unverified in Miga and zero-diff checks as 'no unexpected geometry or whitelisted style drift detected'.",
  },
  {
    id: 'responsive',
    pillLabel: '04 · Responsive',
    pillClass: 'pill-removed',
    when: 'When editing @media breakpoints or conditional mobile layouts at 390×844 where hidden filter chips and +6px header shifts disappear inside tall mobile screenshots.',
    inputLabel: 'Prompt · 390×844 Mobile Breakpoint Audit',
    copyLabel: 'Copy prompt',
    format: 'prompt',
    input: [
      'Set the open dev tab viewport to 390×844 first so Miga captures a mobile baseline, then compact header.shop-topbar padding in @media (max-width: 640px) so the brand row fits on one line without hiding the Filter button.',
      '',
      'After HMR settles at 390×844, run the Miga skill check (node_modules/miga-ui/skills/miga/SKILL.md) and confirm no controls were removed (display: none) or pushed horizontally past 390px.',
    ].join('\n'),
    outputTag: '390×844 · getLastPrompt()',
    output: [
      '## Observed UI changes (5 elements)',
      '- **mobile-filter-chip** (`[data-miga-key="mobile-filter-chip"]`): Removed button',
      '- **header.shop-topbar** (`header.shop-topbar`): Padding 16px → 10px, Height -12px',
      '+ 3 elements shifted ↑ 12px',
    ].join('\n'),
    tip: "Resize to 390×844 before saving your edit—if viewport dimensions change by more than 2px between snapshots, Miga returns comparable: false (incomparableReason: 'viewport-changed') instead of fabricating move deltas.",
  },
  {
    id: 'history',
    pillLabel: '05 · Time-Travel Lite',
    pillClass: 'pill-added',
    when: 'When extracting CSS custom properties or refactoring layout primitives across 5–10 incremental saves where you want to verify net visual drift against your starting baseline.',
    inputLabel: 'Prompt · Zero-Drift Multi-File Refactor',
    copyLabel: 'Copy prompt',
    format: 'prompt',
    input: [
      'I pinned a baseline in Miga on the open dev tab. Extract hardcoded spacing, font-size, and color values across card.css, header.css, and summary.css into CSS custom properties in tokens.css.',
      '',
      'After all HMR updates settle, run the Miga skill check (node_modules/miga-ui/skills/miga/SKILL.md) against the pinned baseline (getBaselinePrompt, or getCumulativePrompt if unpinned). Expected net diff across all saves: 0 observable DOM changes.',
    ].join('\n'),
    outputTag: 'HUD Stepper · Since baseline',
    output: [
      'Miga HUD · History Bar',
      '[‹]  Since baseline (6)  [›]                 [Since baseline]',
      '',
      '## Observed UI changes (1 element)',
      '- **span.card-price** (`article.card:nth-of-type(2) > span.card-price`): Font size 14px → 16px',
      '',
      '(Stepping ‹ to Edit 4 / 6 isolates the exact save where --text-sm drifted.)',
    ].join('\n'),
    tip: 'Stepping back to an earlier tick (‹ Edit 4 / 6) pauses live page highlights because the live DOM reflects the latest save; Pin baseline survives 10-edit ring-buffer rotation until cleared or invalidated by a full reload.',
  },
  {
    id: 'core',
    pillLabel: '06 · Pure Core',
    pillClass: 'pill-moved',
    when: 'When asserting zero unintended geometry or style regressions across UI interactions in Playwright CI without brittle pixel-screenshot diffs from font rendering or live clocks.',
    inputLabel: 'Playwright Test · miga-ui + miga-ui/core',
    copyLabel: 'Copy test',
    format: 'code',
    input: [
      "import { expect, test } from '@playwright/test';",
      "import { compareSnapshots, exportAgentPrompt, exportJsonReport } from 'miga-ui/core';",
      '',
      "test('closing promo drawer restores exact cart layout', async ({ page }) => {",
      "  await page.goto('http://localhost:5173/cart');",
      '  const [before, after] = await page.evaluate(async () => {',
      "    const { createMiga } = await import('miga-ui');",
      "    const miga = createMiga({ root: document.querySelector('main'), ignore: ['[data-clock]'] });",
      '    const snapBefore = miga.capture();',
      "    document.querySelector<HTMLButtonElement>('[data-promo-open]')?.click();",
      "    document.querySelector<HTMLButtonElement>('[data-promo-close]')?.click();",
      '    const snapAfter = miga.capture();',
      '    miga.dispose();',
      '    return [snapBefore, snapAfter] as const;',
      '  });',
      '  const diff = compareSnapshots(before, after);',
      '  const report = exportJsonReport(diff);',
      '  expect(report.comparable).toBe(true);',
      '  expect(report.summary.total, exportAgentPrompt(diff)).toBe(0);',
      '});',
    ].join('\n'),
    outputTag: 'exportJsonReport(diff) · JSON',
    output: [
      '{',
      '  "schemaVersion": 1,',
      '  "settleReason": "manual",',
      '  "comparable": true,',
      '  "summary": { "added": 0, "removed": 0, "moved": 0, "resized": 1, "styleChanged": 1, "total": 2 },',
      '  "changes": [{',
      '    "kind": "style-changed",',
      '    "selector": "[data-miga-key=\\"cart-summary\\"]",',
      '    "confidence": "explicit-key",',
      '    "styleDeltas": [{ "property": "paddingBottom", "before": "16px", "after": "24px" }]',
      '  }]',
      '}',
    ].join('\n'),
    tip: 'Capture before and after with the same createMiga() instance during in-page transitions so WeakMap node matching holds; across separate page loads, rely on data-miga-key or unique #id attributes.',
  },
];

interface PlaygroundMutations {
  added: boolean;
  removed: boolean;
  spaced: boolean;
  moved: boolean;
}

const BASELINE_MUTATIONS: Readonly<PlaygroundMutations> = {
  added: false,
  removed: false,
  spaced: false,
  moved: false,
};

interface CartRefs {
  readonly clock: HTMLElement;
  readonly list: HTMLElement;
  readonly shirt: HTMLElement;
  readonly cap: HTMLElement;
  readonly socks: HTMLElement;
  readonly summary: HTMLElement;
  readonly subtotalVal: HTMLElement;
  readonly totalVal: HTMLElement;
  readonly checkoutBtn: HTMLButtonElement;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function createItemSvg(kind: 'shirt' | 'cap' | 'socks'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 44 38');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-linecap', 'round');
  if (kind === 'shirt') {
    path.setAttribute('d', 'M14 7L6 13l4 7 4-2v14h16V18l4 2 4-7-8-6-4 3c-2 1-6 1-8 0l-4-3Z');
  } else if (kind === 'cap') {
    path.setAttribute(
      'd',
      'M10 23c0-8 6-13 13-13s11 5 11 13H10Zm-2 0c8 0 18-1 29 2-7 3-20 3-29-2Z',
    );
  } else {
    path.setAttribute('d', 'M15 6h10v15l7 5c2 2 1 6-2 6H17c-2 0-4-2-4-4V16l2-10Z');
  }
  svg.append(path);
  return svg;
}

function buildCartItem(
  key: string,
  kind: 'shirt' | 'cap' | 'socks',
  name: string,
  meta: string,
  price: string,
): HTMLElement {
  const row = el('div', 'cart-item');
  row.dataset.migaKey = key;
  const thumb = el('div', 'cart-thumb');
  thumb.dataset.migaIgnore = 'true';
  thumb.append(createItemSvg(kind));
  const info = el('div', 'cart-item-info');
  info.append(el('span', 'cart-item-name', name), el('span', 'cart-item-meta', meta));
  const priceEl = el('span', 'cart-item-price', price);
  row.append(thumb, info, priceEl);
  return row;
}

function renderCartSpecimen(container: HTMLElement): CartRefs {
  const topbar = el('div', 'cart-topbar');
  const nav = el('div', 'cart-nav-links');
  nav.append(el('span', undefined, 'Home'), el('span', undefined, 'Products'));
  const clock = el('time', 'stage-clock', '00:00:00');
  clock.dataset.clock = '';
  clock.title = "Ignored via ignore: ['[data-clock]']";
  topbar.append(el('span', 'cart-shop-name', 'Acme Shop'), nav, clock);

  const layout = el('div', 'cart-layout');
  const itemsCol = el('div', 'cart-items-col');
  itemsCol.append(el('h3', 'cart-heading', 'Your cart'));
  const list = el('div', 'cart-list');
  const shirt = buildCartItem('cart-item-shirt', 'shirt', 'T-shirt', 'Size M · Cream', '29,95 €');
  const cap = buildCartItem('cart-item-cap', 'cap', 'Cap', 'One size · Sand', '19,95 €');
  const socks = buildCartItem('cart-item-socks', 'socks', 'Socks', 'One size · Chalk', '9,95 €');
  list.append(shirt, cap, socks);
  itemsCol.append(list);

  const summary = el('div', 'cart-summary');
  summary.dataset.migaKey = 'cart-summary';
  const subRow = el('div', 'summary-row');
  const subtotalVal = el('span', undefined, '59,85 €');
  subRow.append(el('span', undefined, 'Subtotal'), subtotalVal);
  const shipRow = el('div', 'summary-row');
  shipRow.append(el('span', undefined, 'Shipping'), el('span', undefined, '0,00 €'));
  const totalRow = el('div', 'summary-row summary-total');
  const totalVal = el('span', undefined, '59,85 €');
  totalRow.append(el('span', undefined, 'Total'), totalVal);
  const checkoutBtn = el('button', 'checkout-btn', 'Checkout');
  checkoutBtn.type = 'button';
  checkoutBtn.dataset.migaKey = 'checkout-cta';

  const noteBox = el('div', 'order-note-box');
  const noteLabel = el('label', 'order-note-label');
  noteLabel.htmlFor = 'pg-order-note';
  noteLabel.append(
    el('span', undefined, 'Order ref'),
    el('span', 'order-note-hint', 'never captured'),
  );
  const noteInput = el('input', 'order-note-input');
  noteInput.id = 'pg-order-note';
  noteInput.type = 'text';
  noteInput.value = ORDER_NOTE_DEMO_VALUE;
  noteInput.setAttribute('autocomplete', 'off');
  noteBox.append(noteLabel, noteInput);

  summary.append(subRow, shipRow, totalRow, checkoutBtn, noteBox);
  layout.append(itemsCol, summary);
  container.replaceChildren(topbar, layout);

  return {
    clock,
    list,
    shirt,
    cap,
    socks,
    summary,
    subtotalVal,
    totalVal,
    checkoutBtn,
  };
}

function applyMutationState(
  refs: CartRefs,
  state: Readonly<PlaygroundMutations>,
  showCues: boolean,
  showGhost: boolean,
): void {
  const existingFree = refs.summary.querySelector('[data-miga-key="free-shipping"]');
  if (state.added && existingFree === null) {
    const banner = el('div', 'free-shipping-banner', '+ Free shipping unlocked');
    banner.dataset.migaKey = 'free-shipping';
    refs.summary.prepend(banner);
  } else if (!state.added && existingFree !== null) {
    existingFree.remove();
  }

  const existingGhost = refs.list.querySelector('.removed-ghost-slot');
  if (existingGhost !== null) {
    existingGhost.remove();
  }

  const orderedItems = state.moved ? [refs.cap, refs.shirt] : [refs.shirt, refs.cap];
  if (!state.removed) {
    orderedItems.push(refs.socks);
  }
  refs.list.replaceChildren(...orderedItems);

  if (state.removed && showCues && showGhost) {
    const ghost = el('div', 'removed-ghost-slot');
    ghost.dataset.migaIgnore = 'true';
    ghost.append(
      el('span', undefined, '− Removed: Socks (9,95 €)'),
      el('span', undefined, 'ghost'),
    );
    refs.list.append(ghost);
  }

  refs.shirt.classList.toggle('is-spaced', state.spaced);
  refs.checkoutBtn.classList.toggle('is-accent-lime', state.spaced);
  refs.subtotalVal.textContent = state.removed ? '49,90 €' : '59,85 €';
  refs.totalVal.textContent = state.removed ? '49,90 €' : '59,85 €';

  const freeBanner = refs.summary.querySelector('[data-miga-key="free-shipping"]');
  freeBanner?.classList.toggle('miga-cue-added', showCues && state.added);
  refs.shirt.classList.toggle('miga-cue-modified', showCues && state.spaced);
  refs.cap.classList.toggle('miga-cue-moved', showCues && state.moved);
}

function pillForGroup(group: ElementDiffGroup): { label: string; cls: string } {
  const kind = group.primaryKind;
  if (kind === 'added') return { label: '+ Added', cls: 'pill-added' };
  if (kind === 'removed') return { label: '− Removed', cls: 'pill-removed' };
  if (kind === 'moved') return { label: '↔ Moved', cls: 'pill-moved' };
  return { label: '~ Modified', cls: 'pill-modified' };
}

function buildDetailLines(group: ElementDiffGroup): string[] {
  const lines: string[] = [
    `selector: ${group.selector}`,
    `match: ${group.confidence}${group.ambiguous ? ' (ambiguous)' : ''}`,
  ];
  if (Math.round(group.dx) !== 0 || Math.round(group.dy) !== 0) {
    lines.push(`moved: dx ${Math.round(group.dx)}px, dy ${Math.round(group.dy)}px`);
  }
  if (Math.round(group.dw) !== 0 || Math.round(group.dh) !== 0) {
    lines.push(`resized: dw ${Math.round(group.dw)}px, dh ${Math.round(group.dh)}px`);
  }
  for (const delta of group.styleDeltas) {
    lines.push(`${delta.property}: ${delta.before} → ${delta.after}`);
  }
  return lines;
}

function formatFlagMeta(flaggedCount: number): string {
  return flaggedCount > 0
    ? `${flaggedCount} flagged for agent prompt · input redacted`
    : 'Flag any row or copy all observed changes for your agent.';
}

function createChangeRow(
  group: ElementDiffGroup,
  flaggedIds: Set<string>,
  metaEl: HTMLElement,
): HTMLElement {
  const row = el('div', 'change-row');
  const head = el('div', 'change-row-head');
  const badgeInfo = pillForGroup(group);
  const pill = el('span', `diff-pill ${badgeInfo.cls}`, badgeInfo.label);
  const info = el('div', 'change-row-info');
  const summaryText =
    group.summaryChips.length > 0 ? group.summaryChips.join(' · ') : group.primaryKind;
  info.append(
    el('span', 'change-row-target', group.label),
    el('span', 'change-row-summary', summaryText),
  );

  const controls = el('div', 'change-row-controls');
  const isFlagged = flaggedIds.has(group.id);
  const flagBtn = el('button', 'flag-btn', isFlagged ? 'Flagged' : 'Flag');
  flagBtn.type = 'button';
  flagBtn.setAttribute('aria-pressed', String(isFlagged));
  flagBtn.addEventListener('click', () => {
    const next = !flaggedIds.has(group.id);
    if (next) {
      flaggedIds.add(group.id);
    } else {
      flaggedIds.delete(group.id);
    }
    flagBtn.textContent = next ? 'Flagged' : 'Flag';
    flagBtn.setAttribute('aria-pressed', String(next));
    metaEl.textContent = formatFlagMeta(flaggedIds.size);
  });

  const details = el('div', 'change-row-details');
  details.hidden = true;
  for (const line of buildDetailLines(group)) {
    details.append(el('div', 'detail-line', line));
  }

  const expandBtn = el('button', 'expand-btn', '▾');
  expandBtn.type = 'button';
  expandBtn.setAttribute('aria-expanded', 'false');
  expandBtn.setAttribute('aria-label', `Inspect details for ${group.label}`);
  expandBtn.addEventListener('click', () => {
    const open = details.hidden;
    details.hidden = !open;
    expandBtn.textContent = open ? '▴' : '▾';
    expandBtn.setAttribute('aria-expanded', String(open));
  });

  controls.append(flagBtn, expandBtn);
  head.append(pill, info, controls);
  row.append(head, details);
  return row;
}

function isKeyedGroup(group: ElementDiffGroup): boolean {
  return (group.after?.migaKey ?? group.before?.migaKey) !== null;
}

function renderEmptyPanel(
  listEl: HTMLElement,
  countEl: HTMLElement,
  metaEl: HTMLElement,
  heading: string,
  body: string,
  metaText: string,
): void {
  countEl.textContent = '(0)';
  metaEl.textContent = metaText;
  const empty = el('div', 'changes-empty');
  empty.append(el('strong', undefined, heading), document.createTextNode(body));
  listEl.replaceChildren(empty);
}

function createShiftDisclosure(
  secondary: readonly ElementDiffGroup[],
  uniformShifts: ReturnType<typeof groupDiffForReview>['uniformShifts'],
  flaggedIds: Set<string>,
  metaEl: HTMLElement,
): HTMLElement {
  const foldedShifts = uniformShifts.reduce((sum, c) => sum + c.items.length, 0);
  const extraCount = secondary.length + foldedShifts;
  const detailsEl = el('details', 'shift-disclosure');
  detailsEl.append(
    el(
      'summary',
      undefined,
      `+ ${extraCount} nested child ${extraCount === 1 ? 'node' : 'nodes'} & uniform shifts`,
    ),
  );
  for (const child of secondary) {
    detailsEl.append(createChangeRow(child, flaggedIds, metaEl));
  }
  for (const cluster of uniformShifts) {
    detailsEl.append(el('div', 'shift-cluster-label', cluster.label));
    for (const item of cluster.items) {
      detailsEl.append(createChangeRow(item, flaggedIds, metaEl));
    }
  }
  return detailsEl;
}

function renderChangesPanel(
  listEl: HTMLElement,
  countEl: HTMLElement,
  metaEl: HTMLElement,
  diff: Diff | null,
  flaggedIds: Set<string>,
): void {
  if (diff === null) {
    renderEmptyPanel(
      listEl,
      countEl,
      metaEl,
      'No changes yet.',
      'Toggle Add, Remove, Spacing, or Move above to see real grouped diffs appear here.',
      'Waiting for a DOM or CSS change.',
    );
    return;
  }

  if (!diff.comparable) {
    renderEmptyPanel(
      listEl,
      countEl,
      metaEl,
      `Diff incomplete (${diff.incomparableReason ?? 'incomparable'}).`,
      'Viewport changed between snapshots. Toggle any action again to capture a fresh baseline.',
      'Non-comparable snapshot pair.',
    );
    return;
  }

  const grouped = groupDiffForReview(diff);
  if (grouped.totalElements === 0) {
    renderEmptyPanel(
      listEl,
      countEl,
      metaEl,
      'Clean slate — 0 changes.',
      'Ignored [data-clock] ticks and class changes that paint nothing are filtered out.',
      '0 changes detected (a clock tick and a class change produced zero noise).',
    );
    return;
  }

  const keyed = grouped.primary.filter(isKeyedGroup);
  const nested = grouped.primary.filter((g) => !isKeyedGroup(g));
  const headline = keyed.length > 0 ? keyed : grouped.primary;
  const secondary = keyed.length > 0 ? nested : [];
  countEl.textContent = `(${headline.length})`;

  const rows: HTMLElement[] = headline.map((group) => createChangeRow(group, flaggedIds, metaEl));
  const foldedShifts = grouped.uniformShifts.reduce((sum, c) => sum + c.items.length, 0);
  if (secondary.length + foldedShifts > 0) {
    rows.push(createShiftDisclosure(secondary, grouped.uniformShifts, flaggedIds, metaEl));
  }

  listEl.replaceChildren(...rows);
  metaEl.textContent = formatFlagMeta(flaggedIds.size);
}

interface ClipboardCopier {
  copy(btn: HTMLButtonElement, text: string, successLabel: string, defaultLabel: string): void;
  dispose(): void;
}

function createClipboardCopier(): ClipboardCopier {
  const timers = new Map<HTMLButtonElement, number>();
  const flash = (btn: HTMLButtonElement, nextLabel: string, defaultLabel: string): void => {
    const prev = timers.get(btn);
    if (prev !== undefined) {
      window.clearTimeout(prev);
    }
    btn.textContent = nextLabel;
    const id = window.setTimeout(() => {
      btn.textContent = defaultLabel;
      timers.delete(btn);
    }, COPY_RESET_MS);
    timers.set(btn, id);
  };
  return {
    copy(btn, text, successLabel, defaultLabel) {
      if (navigator.clipboard === undefined) {
        flash(btn, 'Unavailable', defaultLabel);
        return;
      }
      void navigator.clipboard.writeText(text).then(
        () => flash(btn, successLabel, defaultLabel),
        () => flash(btn, 'Failed', defaultLabel),
      );
    },
    dispose() {
      for (const id of timers.values()) {
        window.clearTimeout(id);
      }
      timers.clear();
    },
  };
}

function initHeroProof(heroCrumb: CrumbController | null): void {
  const proof = document.getElementById('hero-proof');
  const beforeBtn = document.getElementById('hero-btn-before');
  const afterBtn = document.getElementById('hero-btn-after');
  const filterBtn = document.getElementById('hero-filter-btn');
  const calloutStrip = proof?.querySelector('.hero-callout-strip') ?? null;
  if (proof === null || beforeBtn === null || afterBtn === null) {
    return;
  }
  const setHeroState = (state: 'before' | 'after'): void => {
    proof.dataset.heroState = state;
    beforeBtn.classList.toggle('is-active', state === 'before');
    beforeBtn.setAttribute('aria-pressed', String(state === 'before'));
    afterBtn.classList.toggle('is-active', state === 'after');
    afterBtn.setAttribute('aria-pressed', String(state === 'after'));
    filterBtn?.setAttribute('aria-hidden', String(state === 'before'));
    calloutStrip?.setAttribute('aria-hidden', String(state === 'before'));
    if (state === 'after') {
      proof.classList.remove('is-drawing');
      void proof.getBoundingClientRect();
      proof.classList.add('is-drawing');
      heroCrumb?.followTheCrumbs(proof);
    } else {
      heroCrumb?.glanceAt(proof);
    }
  };
  beforeBtn.addEventListener('click', () => setHeroState('before'));
  afterBtn.addEventListener('click', () => setHeroState('after'));
}

function initTabbedSnippet<K extends string>(
  copier: ClipboardCopier,
  config: {
    readonly snippets: Readonly<Record<K, string>>;
    readonly tabs: ReadonlyArray<{ readonly key: K; readonly id: string }>;
    readonly codeId: string;
    readonly copyId: string;
    readonly initial: K;
  },
): void {
  const codeEl = document.getElementById(config.codeId);
  const copyBtn = document.getElementById(config.copyId) as HTMLButtonElement | null;
  const tabEls = config.tabs
    .map((tab) => ({ key: tab.key, el: document.getElementById(tab.id) }))
    .filter((entry): entry is { key: K; el: HTMLElement } => entry.el !== null);
  if (codeEl === null || copyBtn === null || tabEls.length !== config.tabs.length) {
    return;
  }
  let activeKey: K = config.initial;
  const selectTab = (key: K): void => {
    activeKey = key;
    codeEl.textContent = config.snippets[key];
    for (const entry of tabEls) {
      const isActive = entry.key === key;
      entry.el.classList.toggle('is-active', isActive);
      entry.el.setAttribute('aria-pressed', String(isActive));
    }
  };
  for (const entry of tabEls) {
    entry.el.addEventListener('click', () => selectTab(entry.key));
  }
  copyBtn.addEventListener('click', () => {
    copier.copy(copyBtn, config.snippets[activeKey], 'Copied', 'Copy');
  });
}

function initDocsSnippets(copier: ClipboardCopier): void {
  initTabbedSnippet(copier, {
    snippets: SETUP_SNIPPETS,
    tabs: [
      { key: 'vite', id: 'tab-vite' },
      { key: 'next-turbo', id: 'tab-next-turbo' },
      { key: 'next-webpack', id: 'tab-next-webpack' },
      { key: 'webpack', id: 'tab-webpack' },
    ],
    codeId: 'setup-snippet-code',
    copyId: 'btn-copy-snippet',
    initial: 'vite',
  });
  initTabbedSnippet(copier, {
    snippets: AGENT_SNIPPETS,
    tabs: [
      { key: 'eval', id: 'tab-agent-eval' },
      { key: 'skill', id: 'tab-agent-skill' },
    ],
    codeId: 'agent-snippet-code',
    copyId: 'btn-copy-agent-snippet',
    initial: 'eval',
  });
}

function hasActiveMutation(state: Readonly<PlaygroundMutations>): boolean {
  return state.added || state.removed || state.spaced || state.moved;
}

function syncUseCaseCards(cards: readonly HTMLElement[], activeIndex: number): void {
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    if (card === undefined) {
      continue;
    }
    const active = i === activeIndex;
    card.classList.toggle('is-active', active);
    card.querySelector('.use-case-trigger')?.setAttribute('aria-pressed', String(active));
    const cue = card.querySelector('.use-case-cue');
    if (cue !== null) {
      cue.textContent = active ? 'Showing recipe ↓' : 'Inspect recipe →';
    }
  }
}

function resolveRecipeKeyTarget(key: string, current: number, total: number): number | null {
  if (key === 'ArrowRight') {
    return (current + 1) % total;
  }
  if (key === 'ArrowLeft') {
    return (current - 1 + total) % total;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return total - 1;
  }
  return null;
}

interface RecipeSheetRefs {
  readonly sheet: HTMLElement;
  readonly pillEl: HTMLElement;
  readonly whenEl: HTMLElement;
  readonly stepEl: HTMLElement;
  readonly prevBtn: HTMLElement;
  readonly nextBtn: HTMLElement;
  readonly inputLabelEl: HTMLElement;
  readonly copyBtn: HTMLButtonElement;
  readonly inputCodeEl: HTMLElement;
  readonly outputTagEl: HTMLElement;
  readonly outputCodeEl: HTMLElement;
  readonly tipEl: HTMLElement;
}

function getRecipeSheetRefs(): RecipeSheetRefs | null {
  const sheet = document.getElementById('use-case-sheet');
  const pillEl = document.getElementById('recipe-pill');
  const whenEl = document.getElementById('recipe-when');
  const stepEl = document.getElementById('recipe-step');
  const prevBtn = document.getElementById('recipe-prev');
  const nextBtn = document.getElementById('recipe-next');
  const inputLabelEl = document.getElementById('recipe-input-label');
  const copyBtn = document.getElementById('btn-copy-recipe') as HTMLButtonElement | null;
  const inputCodeEl = document.getElementById('recipe-input-code');
  const outputTagEl = document.getElementById('recipe-output-tag');
  const outputCodeEl = document.getElementById('recipe-output-code');
  const tipEl = document.getElementById('recipe-tip-text');
  if (
    sheet === null ||
    pillEl === null ||
    whenEl === null ||
    stepEl === null ||
    prevBtn === null ||
    nextBtn === null ||
    inputLabelEl === null ||
    copyBtn === null ||
    inputCodeEl === null ||
    outputTagEl === null ||
    outputCodeEl === null ||
    tipEl === null
  ) {
    return null;
  }
  return {
    sheet,
    pillEl,
    whenEl,
    stepEl,
    prevBtn,
    nextBtn,
    inputLabelEl,
    copyBtn,
    inputCodeEl,
    outputTagEl,
    outputCodeEl,
    tipEl,
  };
}

function initUseCaseRecipes(copier: ClipboardCopier): void {
  const refs = getRecipeSheetRefs();
  const cards = [...document.querySelectorAll<HTMLElement>('.use-case-card[data-use-case]')];
  if (refs === null || cards.length !== USE_CASE_RECIPES.length) {
    return;
  }

  let activeIndex = 0;
  const triggers = cards
    .map((card) => card.querySelector<HTMLButtonElement>('.use-case-trigger'))
    .filter((btn): btn is HTMLButtonElement => btn !== null);

  const selectIndex = (index: number, scrollIfOffscreen: boolean): void => {
    const total = USE_CASE_RECIPES.length;
    const normalized = ((index % total) + total) % total;
    const recipe = USE_CASE_RECIPES[normalized];
    if (recipe === undefined) {
      return;
    }
    activeIndex = normalized;
    refs.pillEl.textContent = recipe.pillLabel;
    refs.pillEl.className = `diff-pill ${recipe.pillClass}`;
    refs.whenEl.textContent = recipe.when;
    refs.stepEl.textContent = `${String(normalized + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    refs.inputLabelEl.textContent = recipe.inputLabel;
    refs.copyBtn.textContent = recipe.copyLabel;
    refs.inputCodeEl.dataset.format = recipe.format;
    refs.inputCodeEl.textContent = recipe.input;
    refs.outputTagEl.textContent = recipe.outputTag;
    refs.outputCodeEl.textContent = recipe.output;
    refs.tipEl.textContent = recipe.tip;
    syncUseCaseCards(cards, normalized);

    if (scrollIfOffscreen && refs.sheet.getBoundingClientRect().top > window.innerHeight * 0.78) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      refs.sheet.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
    }
  };

  for (let i = 0; i < triggers.length; i += 1) {
    const trigger = triggers[i];
    if (trigger === undefined) {
      continue;
    }
    trigger.addEventListener('click', () => selectIndex(i, true));
    trigger.addEventListener('keydown', (event) => {
      const targetIdx = resolveRecipeKeyTarget(event.key, i, triggers.length);
      if (targetIdx === null) {
        return;
      }
      event.preventDefault();
      selectIndex(targetIdx, false);
      triggers[targetIdx]?.focus();
    });
  }

  refs.prevBtn.addEventListener('click', () => selectIndex(activeIndex - 1, false));
  refs.nextBtn.addEventListener('click', () => selectIndex(activeIndex + 1, false));
  refs.copyBtn.addEventListener('click', () => {
    const recipe = USE_CASE_RECIPES[activeIndex];
    if (recipe !== undefined) {
      copier.copy(refs.copyBtn, recipe.input, 'Copied', recipe.copyLabel);
    }
  });
}

function initShowcase(): void {
  const copier = createClipboardCopier();
  const heroStage = document.getElementById('hero-crumb-stage');
  const heroCrumb =
    heroStage !== null
      ? mountCrumbCharacter(heroStage, {
          seed: 1.37,
          lookTargets: [
            () => document.getElementById('hero-proof'),
            () => document.getElementById('hero-btn-after'),
          ],
        })
      : null;
  initHeroProof(heroCrumb);
  initDocsSnippets(copier);
  initUseCaseRecipes(copier);

  const specimenRoot = document.getElementById('specimen-root');
  const specimenStage = document.getElementById('specimen-stage');
  const stageModeEl = document.getElementById('stage-mode-label');
  const statusEl = document.getElementById('playground-status');
  const changesListEl = document.getElementById('changes-list');
  const changesCountEl = document.getElementById('changes-count');
  const changesMetaEl = document.getElementById('changes-meta');

  const addBtn = document.getElementById('btn-add') as HTMLButtonElement | null;
  const removeBtn = document.getElementById('btn-remove') as HTMLButtonElement | null;
  const spacingBtn = document.getElementById('btn-spacing') as HTMLButtonElement | null;
  const moveBtn = document.getElementById('btn-move') as HTMLButtonElement | null;
  const noiseBtn = document.getElementById('btn-noise') as HTMLButtonElement | null;
  const resetBtn = document.getElementById('btn-reset') as HTMLButtonElement | null;
  const themeBtn = document.getElementById('btn-stage-theme') as HTMLButtonElement | null;
  const hudBtn = document.getElementById('btn-shadow-hud') as HTMLButtonElement | null;
  const pgBeforeBtn = document.getElementById('pg-btn-before') as HTMLButtonElement | null;
  const pgAfterBtn = document.getElementById('pg-btn-after') as HTMLButtonElement | null;
  const copyAgentBtn = document.getElementById('btn-copy-agent') as HTMLButtonElement | null;
  const copyJsonBtn = document.getElementById('btn-export-json') as HTMLButtonElement | null;

  if (
    specimenRoot === null ||
    specimenStage === null ||
    stageModeEl === null ||
    statusEl === null ||
    changesListEl === null ||
    changesCountEl === null ||
    changesMetaEl === null ||
    addBtn === null ||
    removeBtn === null ||
    spacingBtn === null ||
    moveBtn === null ||
    noiseBtn === null ||
    resetBtn === null ||
    themeBtn === null ||
    hudBtn === null ||
    pgBeforeBtn === null ||
    pgAfterBtn === null ||
    copyAgentBtn === null ||
    copyJsonBtn === null
  ) {
    return;
  }

  const playgroundStage = document.getElementById('playground-crumb-stage');
  const playgroundCrumb =
    playgroundStage !== null
      ? mountCrumbCharacter(playgroundStage, {
          seed: 3.19,
          lookTargets: [() => specimenRoot, () => changesListEl, () => addBtn],
        })
      : null;

  let refs = renderCartSpecimen(specimenRoot);
  let clockOffsetSeconds = 0;
  const updateClock = (): void => {
    refs.clock.textContent = new Date(Date.now() + clockOffsetSeconds * 1000)
      .toTimeString()
      .slice(0, 8);
  };
  updateClock();
  const clockTimer = window.setInterval(updateClock, 1000);

  const createFreshMiga = (): MigaInstance =>
    createMiga({
      root: specimenRoot,
      ignore: ['[data-clock]', '[data-miga-ignore="true"]'],
      initialOpen: true,
    });

  let miga = createFreshMiga();
  let currentDiff: Diff | null = null;
  let hudOpen = false;
  let viewMode: 'before' | 'after' = 'after';
  const flaggedIds = new Set<string>();
  const mutations: PlaygroundMutations = { ...BASELINE_MUTATIONS };

  const syncToolbar = (): void => {
    addBtn.setAttribute('aria-pressed', String(mutations.added));
    removeBtn.setAttribute('aria-pressed', String(mutations.removed));
    spacingBtn.setAttribute('aria-pressed', String(mutations.spaced));
    moveBtn.setAttribute('aria-pressed', String(mutations.moved));
    pgBeforeBtn.classList.toggle('is-active', viewMode === 'before');
    pgBeforeBtn.setAttribute('aria-pressed', String(viewMode === 'before'));
    pgAfterBtn.classList.toggle('is-active', viewMode === 'after');
    pgAfterBtn.setAttribute('aria-pressed', String(viewMode === 'after'));
    hudBtn.setAttribute('aria-pressed', String(hudOpen));
    hudBtn.textContent = hudOpen ? 'Hide Shadow HUD' : 'Open Shadow HUD';
    const hasChanges = currentDiff !== null && currentDiff.summary.total > 0;
    copyAgentBtn.disabled = !hasChanges;
    copyJsonBtn.disabled = currentDiff === null;
  };

  const refreshChangesUI = (): void => {
    renderChangesPanel(changesListEl, changesCountEl, changesMetaEl, currentDiff, flaggedIds);
    syncToolbar();
  };

  const recomputeDiff = (): void => {
    viewMode = 'after';
    // Capture fresh baseline & after with animations paused so scale(0.95) pop-in doesn't skew rects.
    specimenRoot.classList.add('is-capturing');
    applyMutationState(refs, BASELINE_MUTATIONS, false, false);
    const baseline = miga.capture();
    applyMutationState(refs, mutations, false, false);
    const after = miga.capture();
    specimenRoot.classList.remove('is-capturing');
    currentDiff = miga.compare(baseline, after, { settleReason: 'manual' });
    applyMutationState(refs, mutations, !hudOpen, !hudOpen);
    if (hudOpen) {
      miga.show(currentDiff);
    }
    flaggedIds.clear();
    const exported = JSON.stringify(miga.export(currentDiff));
    const privacyOk = !exported.includes(ORDER_NOTE_DEMO_VALUE);
    const grouped = groupDiffForReview(currentDiff);
    const keyedCount = grouped.primary.filter(isKeyedGroup).length;
    const displayCount = keyedCount > 0 ? keyedCount : grouped.primary.length;
    statusEl.textContent =
      grouped.totalElements === 0
        ? 'Back at baseline — 0 differences.'
        : `${displayCount} component${displayCount === 1 ? '' : 's'} changed (${privacyOk ? 'order ref input omitted from export' : 'privacy warning'}).`;
    if (grouped.totalElements > 0) {
      playgroundCrumb?.followTheCrumbs(specimenRoot);
    } else {
      playgroundCrumb?.setMood('satisfied');
    }
    refreshChangesUI();
  };

  addBtn.addEventListener('click', () => {
    mutations.added = !mutations.added;
    recomputeDiff();
  });
  removeBtn.addEventListener('click', () => {
    mutations.removed = !mutations.removed;
    recomputeDiff();
  });
  spacingBtn.addEventListener('click', () => {
    mutations.spaced = !mutations.spaced;
    recomputeDiff();
  });
  moveBtn.addEventListener('click', () => {
    mutations.moved = !mutations.moved;
    recomputeDiff();
  });

  noiseBtn.addEventListener('click', () => {
    const before = miga.capture();
    clockOffsetSeconds += 1;
    updateClock();
    refs.checkoutBtn.classList.add('is-rerendered');
    const after = miga.capture();
    refs.checkoutBtn.classList.remove('is-rerendered');
    const noiseDiff = miga.compare(before, after, { settleReason: 'manual' });
    statusEl.textContent =
      noiseDiff.summary.total === 0
        ? 'Noise check: 0 changes detected. The ignored [data-clock] ticked and a class that paints nothing was added.'
        : `Noise check: ${noiseDiff.summary.total} changes detected.`;
    if (!hasActiveMutation(mutations)) {
      currentDiff = noiseDiff;
      flaggedIds.clear();
      refreshChangesUI();
    }
    if (noiseDiff.summary.total === 0) {
      playgroundCrumb?.setMood('satisfied');
    } else {
      playgroundCrumb?.followTheCrumbs(specimenRoot);
    }
  });

  resetBtn.addEventListener('click', () => {
    Object.assign(mutations, BASELINE_MUTATIONS);
    viewMode = 'after';
    refs = renderCartSpecimen(specimenRoot);
    updateClock();
    miga.dispose();
    miga = createFreshMiga();
    currentDiff = null;
    hudOpen = false;
    flaggedIds.clear();
    statusEl.textContent = 'Baseline restored. Make a little mess to inspect a fresh diff.';
    playgroundCrumb?.setMood('satisfied');
    refreshChangesUI();
  });

  pgBeforeBtn.addEventListener('click', () => {
    viewMode = 'before';
    if (hudOpen) {
      miga.hide();
    }
    applyMutationState(refs, BASELINE_MUTATIONS, false, false);
    syncToolbar();
  });

  pgAfterBtn.addEventListener('click', () => {
    viewMode = 'after';
    applyMutationState(refs, mutations, !hudOpen, !hudOpen);
    if (hudOpen && currentDiff !== null) {
      miga.show(currentDiff);
    }
    syncToolbar();
  });

  themeBtn.addEventListener('click', () => {
    const isDark = specimenStage.dataset.stageTheme === 'dark';
    const nextTheme = isDark ? 'light' : 'dark';
    specimenStage.dataset.stageTheme = nextTheme;
    themeBtn.setAttribute('aria-pressed', String(!isDark));
    stageModeEl.textContent = nextTheme === 'dark' ? 'Dark surface' : 'Light surface';
    if (currentDiff !== null && hasActiveMutation(mutations)) {
      recomputeDiff();
    }
  });

  hudBtn.addEventListener('click', () => {
    hudOpen = !hudOpen;
    if (hudOpen) {
      viewMode = 'after';
      if (!hasActiveMutation(mutations)) {
        mutations.added = true;
        mutations.spaced = true;
      }
      // Fresh instance ensures panel opens cleanly even if closed previously via the drawer's × button.
      miga.dispose();
      miga = createFreshMiga();
      recomputeDiff();
      return;
    }
    miga.hide();
    applyMutationState(refs, mutations, viewMode === 'after', true);
    syncToolbar();
  });

  copyAgentBtn.addEventListener('click', () => {
    if (currentDiff === null) return;
    const prompt = miga.exportAgentPrompt(
      currentDiff,
      flaggedIds.size > 0 ? { flaggedGroupIds: [...flaggedIds] } : undefined,
    );
    copier.copy(copyAgentBtn, prompt, 'Copied!', 'Copy for Agent');
    playgroundCrumb?.setMood('excited');
  });

  copyJsonBtn.addEventListener('click', () => {
    if (currentDiff === null) return;
    const json = JSON.stringify(miga.export(currentDiff), null, 2);
    copier.copy(copyJsonBtn, json, 'Copied JSON', 'Copy JSON');
    playgroundCrumb?.setMood('satisfied');
  });

  refreshChangesUI();

  window.addEventListener('beforeunload', () => {
    window.clearInterval(clockTimer);
    copier.dispose();
    heroCrumb?.dispose();
    playgroundCrumb?.dispose();
    miga.dispose();
  });
}

initShowcase();
