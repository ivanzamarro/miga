// Playful editorial showcase powered by the real createMiga() DOM diff engine.
import {
  createMiga,
  type Diff,
  type ElementDiffGroup,
  groupDiffForReview,
  type MigaInstance,
} from '@/index';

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
    '(() => ({',
    '  report: globalThis.__MIGA__?.getLastReport() ?? null,',
    '  prompt: globalThis.__MIGA__?.getLastPrompt() ?? null,',
    '}))()',
  ].join('\n'),
  skill: [
    '<!-- In AGENTS.md or CLAUDE.md -->',
    'After UI or CSS edits on a running Vite/Webpack dev page,',
    'follow `node_modules/miga-ui/skills/miga/SKILL.md` and run',
    'one read-only eval against `globalThis.__MIGA__` before',
    'reporting done.',
  ].join('\n'),
} as const;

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
  readonly noteInput: HTMLInputElement;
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
    noteInput,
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
      'Ignored [data-clock] ticks and non-whitelisted hover states are filtered out automatically.',
      '0 changes detected (ignored clock & hover produced zero noise).',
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

interface CrumbCompanion {
  hop(): void;
  dispose(): void;
}

interface CrumbAnchor {
  readonly docX: number;
  readonly docY: number;
  readonly viewW: number;
  readonly viewH: number;
  readonly maxScroll: number;
  readonly mobile: boolean;
}

const CRUMB_HOP_STRIDE = 148;
const CRUMB_DETACH_PX = 210;

function measureCrumbAnchor(anchorEl: HTMLElement): CrumbAnchor {
  const rect = anchorEl.getBoundingClientRect();
  const scrollY = window.scrollY;
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - viewH);
  return {
    docX: rect.left + rect.width / 2 - 28,
    docY: rect.top + scrollY + rect.height / 2 - 28,
    viewW,
    viewH,
    maxScroll,
    mobile: viewW < 760,
  };
}

function computeCrumbCoords(
  scrollY: number,
  anchor: CrumbAnchor,
): { readonly x: number; readonly y: number; readonly detachT: number; readonly scale: number } {
  const detachRaw = Math.max(0, Math.min(1, scrollY / CRUMB_DETACH_PX));
  const detachT = 1 - (1 - detachRaw) ** 3;
  const progress = Math.max(0, Math.min(1, scrollY / anchor.maxScroll));

  const homeX = anchor.docX;
  const homeY = anchor.docY - scrollY;

  const laneXBase =
    anchor.viewW >= 1240
      ? Math.min(anchor.viewW - 72, anchor.viewW / 2 + 622)
      : anchor.mobile
        ? anchor.viewW - 58
        : anchor.viewW - 66;
  const swayX = anchor.mobile ? 0 : Math.sin(progress * Math.PI * 3.5) * 7;
  const laneX = laneXBase + swayX;

  const laneTop = anchor.mobile ? anchor.viewH * 0.72 : 96;
  const laneBottom = anchor.mobile ? anchor.viewH - 76 : anchor.viewH - 92;
  const laneY = laneTop + progress * Math.max(24, laneBottom - laneTop);

  // Graceful parabolic arc while leaping from the title to the editorial margin.
  const detachArc = Math.sin(detachRaw * Math.PI) * -32;
  const x = homeX + (laneX - homeX) * detachT;
  const y = homeY + (laneY - homeY) * detachT + detachArc;
  const scale = anchor.mobile ? 0.74 : 1;

  return { x, y, detachT, scale };
}

interface CrumbPhysicsState {
  currentScroll: number;
  scrollVel: number;
  scrollDir: number;
  airEnergy: number;
  landingSquash: number;
  clickBounce: number;
  clickVel: number;
  lastHopIndex: number;
}

interface CrumbPose {
  readonly hopHeight: number;
  readonly rotDeg: number;
  readonly sx: number;
  readonly sy: number;
  readonly crossedHop: boolean;
  readonly speed: number;
  readonly active: boolean;
}

function stepCrumbPhysics(state: CrumbPhysicsState, targetScroll: number, dt: number): CrumbPose {
  const diff = targetScroll - state.currentScroll;
  state.scrollVel = (state.scrollVel + diff * 0.16 * dt) * 0.72 ** dt;
  state.currentScroll += state.scrollVel * dt;
  const speed = Math.abs(state.scrollVel);

  if (speed > 0.35) {
    state.scrollDir = state.scrollVel >= 0 ? 1 : -1;
    state.airEnergy = Math.min(1, state.airEnergy + 0.18 * dt);
  } else {
    state.airEnergy = Math.max(0, state.airEnergy - 0.11 * dt);
  }

  if (state.clickBounce > 0 || Math.abs(state.clickVel) > 0.08) {
    state.clickVel -= 1.05 * dt;
    state.clickBounce += state.clickVel * dt;
    if (state.clickBounce <= 0) {
      state.clickBounce = 0;
      state.clickVel = 0;
      state.landingSquash = Math.max(state.landingSquash, 0.9);
    }
  }

  const hopIndex = Math.floor(Math.max(0, state.currentScroll) / CRUMB_HOP_STRIDE);
  const crossedHop = hopIndex !== state.lastHopIndex;
  if (crossedHop) {
    state.lastHopIndex = hopIndex;
    state.landingSquash = Math.max(state.landingSquash, 0.75);
  }

  state.landingSquash *= 0.82 ** dt;
  const hopPhase =
    (((state.currentScroll % CRUMB_HOP_STRIDE) + CRUMB_HOP_STRIDE) % CRUMB_HOP_STRIDE) /
    CRUMB_HOP_STRIDE;
  const scrollHop = Math.sin(hopPhase * Math.PI) * 22 * state.airEnergy;
  const hopHeight = Math.max(scrollHop, state.clickBounce);
  const airStretch = Math.min(1, hopHeight / 24);
  const sx = 1 - 0.08 * airStretch + 0.15 * state.landingSquash;
  const sy = 1 + 0.11 * airStretch - 0.13 * state.landingSquash;
  const clickTilt = state.clickBounce > 0 ? Math.sin(state.clickBounce * 0.28) * 9 : 0;
  const rotDeg = Math.cos(hopPhase * Math.PI) * 11 * state.scrollDir * state.airEnergy + clickTilt;
  const active =
    Math.abs(diff) > 0.4 ||
    speed > 0.15 ||
    state.airEnergy > 0.01 ||
    state.landingSquash > 0.02 ||
    state.clickBounce > 0.05;

  return { hopHeight, rotDeg, sx, sy, crossedHop, speed, active };
}

function initTravelingCrumb(): CrumbCompanion {
  const traveler = document.getElementById('crumb-traveler');
  const actor = document.getElementById('crumb-actor');
  const svgEl = document.getElementById('crumb-svg');
  const shadowEl = document.getElementById('crumb-shadow');
  const anchorEl = document.getElementById('crumb-home-anchor');
  const eyeEl = traveler?.querySelector<SVGGElement>('[data-crumb-eyes="true"]') ?? null;
  const specks = Array.from(document.querySelectorAll<HTMLElement>('[data-crumb-speck]'));

  if (
    traveler === null ||
    actor === null ||
    svgEl === null ||
    shadowEl === null ||
    anchorEl === null
  ) {
    return { hop: () => {}, dispose: () => {} };
  }

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = window.matchMedia('(hover: none), (pointer: coarse)').matches;

  let anchor = measureCrumbAnchor(anchorEl);
  let targetScroll = window.scrollY;
  const physics: CrumbPhysicsState = {
    currentScroll: targetScroll,
    scrollVel: 0,
    scrollDir: 1,
    airEnergy: 0,
    landingSquash: 0,
    clickBounce: 0,
    clickVel: 0,
    lastHopIndex: Math.floor(targetScroll / CRUMB_HOP_STRIDE),
  };
  let speckCursor = 0;
  let rafId: number | null = null;
  let lastFrameMs = 0;
  let celebrateTimer: number | null = null;
  let currentX = anchor.docX;
  let currentY = anchor.docY - targetScroll;

  const spawnSpeck = (x: number, y: number, dir: number): void => {
    const speck = specks[speckCursor % specks.length];
    if (speck === undefined) {
      return;
    }
    speckCursor += 1;
    speck.style.setProperty('--sx', `${(x + 22).toFixed(1)}px`);
    speck.style.setProperty('--sy', `${(y + 42).toFixed(1)}px`);
    speck.style.setProperty(
      '--dx',
      `${(-dir * 12 + (speckCursor % 2 === 0 ? -5 : 4)).toFixed(1)}px`,
    );
    speck.classList.remove('is-popping');
    void speck.offsetWidth;
    speck.classList.add('is-popping');
  };

  const renderStatic = (): void => {
    const coords = computeCrumbCoords(window.scrollY, anchor);
    currentX = coords.x;
    currentY = coords.y;
    actor.style.transform = `translate3d(${coords.x.toFixed(1)}px, ${coords.y.toFixed(1)}px, 0) scale(${coords.scale})`;
    svgEl.style.transform = 'translate3d(0, 0, 0) rotate(0deg) scale(1, 1)';
    shadowEl.style.transform = 'scaleX(0.95)';
    shadowEl.style.opacity = '0.65';
  };

  const applyFrame = (
    x: number,
    y: number,
    scale: number,
    hopHeight: number,
    rotDeg: number,
    sx: number,
    sy: number,
  ): void => {
    currentX = x;
    currentY = y;
    actor.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale})`;
    svgEl.style.transform = `translate3d(0, ${(-hopHeight).toFixed(2)}px, 0) rotate(${rotDeg.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
    const heightRatio = Math.min(1, hopHeight / 26);
    shadowEl.style.transform = `scaleX(${(1 - heightRatio * 0.44).toFixed(3)})`;
    shadowEl.style.opacity = (0.72 - heightRatio * 0.45).toFixed(2);
  };

  const updateGaze = (gazeX: number, gazeY: number): void => {
    eyeEl?.setAttribute('transform', `translate(${gazeX.toFixed(2)} ${gazeY.toFixed(2)})`);
  };

  const tick = (now: number): void => {
    rafId = null;
    const dt = lastFrameMs === 0 ? 1 : Math.min(2, (now - lastFrameMs) / 16.667);
    lastFrameMs = now;

    const pose = stepCrumbPhysics(physics, targetScroll, dt);
    const coords = computeCrumbCoords(Math.max(0, physics.currentScroll), anchor);

    if (pose.crossedHop && coords.detachT > 0.15) {
      spawnSpeck(coords.x, coords.y, physics.scrollDir);
    }

    applyFrame(coords.x, coords.y, coords.scale, pose.hopHeight, pose.rotDeg, pose.sx, pose.sy);
    if (pose.speed > 0.5) {
      updateGaze(physics.scrollDir * 0.8, physics.scrollDir * 1.9);
    }

    if (pose.active) {
      rafId = window.requestAnimationFrame(tick);
      return;
    }
    physics.currentScroll = targetScroll;
    lastFrameMs = 0;
    applyFrame(coords.x, coords.y, coords.scale, 0, 0, 1, 1);
  };

  const scheduleTick = (): void => {
    if (reduced || rafId !== null) {
      return;
    }
    lastFrameMs = 0;
    rafId = window.requestAnimationFrame(tick);
  };

  const triggerCelebration = (): void => {
    if (reduced) {
      return;
    }
    physics.clickVel = 8.4;
    physics.clickBounce = 0.5;
    actor.classList.add('is-celebrating');
    spawnSpeck(currentX, currentY, physics.scrollDir);
    if (celebrateTimer !== null) {
      window.clearTimeout(celebrateTimer);
    }
    celebrateTimer = window.setTimeout(() => {
      actor.classList.remove('is-celebrating');
      celebrateTimer = null;
    }, 420);
    scheduleTick();
  };

  const onScroll = (): void => {
    targetScroll = window.scrollY;
    if (reduced) {
      renderStatic();
      return;
    }
    scheduleTick();
  };

  const onResize = (): void => {
    anchor = measureCrumbAnchor(anchorEl);
    targetScroll = window.scrollY;
    if (reduced) {
      renderStatic();
      return;
    }
    scheduleTick();
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (reduced || coarse || eyeEl === null || physics.airEnergy > 0.2) {
      return;
    }
    const dx = event.clientX - (currentX + 28);
    const dy = event.clientY - (currentY + 26);
    const dist = Math.hypot(dx, dy) || 1;
    const clamp = Math.min(2.4, dist / 95);
    updateGaze((dx / dist) * clamp, (dy / dist) * clamp);
  };

  renderStatic();
  traveler.classList.add('is-ready');

  void document.fonts?.ready.then(() => {
    anchor = measureCrumbAnchor(anchorEl);
    if (reduced) {
      renderStatic();
    } else {
      scheduleTick();
    }
  });

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });
  if (!reduced && !coarse) {
    window.addEventListener('pointermove', onPointerMove, { passive: true });
  }
  actor.addEventListener('click', triggerCelebration);

  return {
    hop: triggerCelebration,
    dispose() {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      if (celebrateTimer !== null) {
        window.clearTimeout(celebrateTimer);
      }
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      actor.removeEventListener('click', triggerCelebration);
    },
  };
}

function initHeroProof(onCelebrate: () => void): void {
  const proof = document.getElementById('hero-proof');
  const beforeBtn = document.getElementById('hero-btn-before');
  const afterBtn = document.getElementById('hero-btn-after');
  const filterBtn = document.getElementById('hero-filter-btn');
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
    if (state === 'after') {
      proof.classList.remove('is-drawing');
      void proof.getBoundingClientRect();
      proof.classList.add('is-drawing');
      onCelebrate();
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

function initShowcase(): void {
  const copier = createClipboardCopier();
  const crumb = initTravelingCrumb();
  initHeroProof(() => crumb.hop());
  initDocsSnippets(copier);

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
    // Capture fresh baseline in current theme, viewport, and loaded web fonts.
    applyMutationState(refs, BASELINE_MUTATIONS, false, false);
    const baseline = miga.capture();
    applyMutationState(refs, mutations, false, false);
    const after = miga.capture();
    currentDiff = miga.compare(baseline, after, { settleReason: 'manual' });
    applyMutationState(refs, mutations, true, !hudOpen);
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
    crumb.hop();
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
    refs.checkoutBtn.classList.add('is-noise-hover');
    refs.noteInput.focus({ preventScroll: true });
    const after = miga.capture();
    refs.checkoutBtn.classList.remove('is-noise-hover');
    const noiseDiff = miga.compare(before, after, { settleReason: 'manual' });
    statusEl.textContent =
      noiseDiff.summary.total === 0
        ? 'Noise check: 0 changes detected. Ignored [data-clock] and hover/focus produced zero false positives.'
        : `Noise check: ${noiseDiff.summary.total} changes detected.`;
    if (!hasActiveMutation(mutations)) {
      currentDiff = noiseDiff;
      flaggedIds.clear();
      refreshChangesUI();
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
    applyMutationState(refs, mutations, true, !hudOpen);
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
  });

  copyJsonBtn.addEventListener('click', () => {
    if (currentDiff === null) return;
    const json = JSON.stringify(miga.export(currentDiff), null, 2);
    copier.copy(copyJsonBtn, json, 'Copied JSON', 'Copy JSON');
  });

  refreshChangesUI();

  window.addEventListener('beforeunload', () => {
    window.clearInterval(clockTimer);
    copier.dispose();
    crumb.dispose();
    miga.dispose();
  });
}

initShowcase();
