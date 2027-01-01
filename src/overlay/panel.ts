// Keyboard-accessible, draggable, resizable 4K-ready floating inspector built with safe DOM APIs.
import {
  type ElementDiffGroup,
  formatStyleRows,
  type GroupedDiff,
  type UniformShiftCluster,
} from '../core/group';
import type { ChangeKind, Diff, Rect, TruncationReport } from '../core/types';
import { symbolForKind } from './render';

const SVG_NS = 'http://www.w3.org/2000/svg';
const COPY_FLASH_MS = 1400;
const SCALE_MIN = 0.9;
const SCALE_MAX = 1.35;
const SCALE_STEP = 0.1;
const MIN_DRAWER_WIDTH = 340;
const MAX_DRAWER_WIDTH = 760;
const MIN_DRAWER_HEIGHT = 300;
const MIN_DETAIL_HEIGHT = 96;
const MIN_LIST_HEIGHT = 76;
const VIEWPORT_MARGIN = 8;

const KIND_META: readonly { readonly kind: ChangeKind; readonly label: string }[] = [
  { kind: 'added', label: 'Added' },
  { kind: 'removed', label: 'Removed' },
  { kind: 'style-changed', label: 'Style' },
  { kind: 'resized', label: 'Resized' },
  { kind: 'moved', label: 'Moved' },
];

const KIND_LABELS: Readonly<Record<ChangeKind, string>> = {
  added: 'Added',
  removed: 'Removed',
  'style-changed': 'Style',
  resized: 'Resized',
  moved: 'Moved',
};

export interface PanelHistoryState {
  readonly count: number;
  readonly currentIndex: number;
  readonly currentStepNumber: number;
  readonly isHistorical: boolean;
  readonly hasPinnedBaseline: boolean;
  readonly comparingToBaseline: boolean;
}

export interface PanelCallbacks {
  readonly onToggleMarks: () => void;
  readonly onSetFilter: (filter: ChangeKind | 'all') => void;
  readonly onSelectGroup: (groupId: string | null) => void;
  readonly onHoverGroup: (groupId: string | readonly string[] | null) => void;
  readonly onToggleFlag: (groupId: string) => void;
  readonly onCopyAgentPrompt: () => void;
  readonly onCopyJson: () => void;
  readonly onClose: () => void;
  readonly onTogglePanel: () => void;
  readonly onStepHistory?: (delta: -1 | 1) => void;
  readonly onJumpLatest?: () => void;
  readonly onToggleBaseline?: () => void;
}

export interface PanelViewState {
  readonly diff: Diff | null;
  readonly grouped: GroupedDiff | null;
  readonly marksVisible: boolean;
  readonly open: boolean;
  readonly activeKinds: ReadonlySet<ChangeKind>;
  readonly selectedGroupId: string | null;
  readonly flaggedGroupIds: ReadonlySet<string>;
  readonly history?: PanelHistoryState | null;
}

export interface InspectorPanel {
  readonly root: HTMLElement;
  update(state: PanelViewState): void;
  flashCopyStatus(target: 'agent' | 'json', label: string): void;
  focusDrawer(): void;
  dispose(): void;
}

type ResizeMode = 'drag' | 'left' | 'top' | 'corner';

function createEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function createBtn(doc: Document, className: string, text?: string): HTMLButtonElement {
  const btn = createEl(doc, 'button', className, text);
  btn.type = 'button';
  return btn;
}

function setAttrs(el: Element, attrs: Readonly<Record<string, string>>): void {
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, value);
  }
}

function createEmblemSvg(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  setAttrs(svg, { viewBox: '0 0 28 24', 'aria-hidden': 'true', class: 'miga-emblem' });
  const body = doc.createElementNS(SVG_NS, 'path');
  setAttrs(body, {
    d: 'M4 18 C2 12 5 6 12 4 C19 2 25 6 26 12 C27 18 22 22 15 22 C9 22 5 21 4 18 Z',
    fill: '#f7cd64',
    stroke: '#252820',
    'stroke-width': '2',
    'stroke-linejoin': 'round',
  });
  const leftEye = doc.createElementNS(SVG_NS, 'circle');
  setAttrs(leftEye, { cx: '12', cy: '12.5', r: '1.5', fill: '#252820' });
  const rightEye = doc.createElementNS(SVG_NS, 'circle');
  setAttrs(rightEye, { cx: '18', cy: '12', r: '1.5', fill: '#252820' });
  svg.append(body, leftEye, rightEye);
  return svg;
}

function formatNum(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function formatSignedPx(value: number): string {
  const text = formatNum(value);
  return value > 0 ? `+${text}px` : `${text}px`;
}

function formatMoveVector(dx: number, dy: number): string {
  const parts: string[] = [];
  if (dx !== 0) {
    parts.push(dx > 0 ? `→ ${formatNum(dx)}px` : `← ${formatNum(Math.abs(dx))}px`);
  }
  if (dy !== 0) {
    parts.push(dy > 0 ? `↓ ${formatNum(dy)}px` : `↑ ${formatNum(Math.abs(dy))}px`);
  }
  return parts.join(', ');
}

function formatElementSummary(total: number): string {
  if (total === 0) {
    return 'No changes';
  }
  return total === 1 ? '1 element changed' : `${total} elements changed`;
}

function formatAgentCtaLabel(flaggedCount: number): string {
  return flaggedCount > 0 ? `Copy for Agent (${flaggedCount} flagged)` : 'Copy for Agent';
}

function formatTruncationNotice(label: string, report: TruncationReport): string | null {
  if (!report.truncated) {
    return null;
  }
  if (report.reason === 'max-nodes') {
    return `${label} snapshot hit max nodes (${report.capturedNodes}/${report.maxNodes})`;
  }
  if (report.reason === 'max-time') {
    return `${label} snapshot hit time budget (${report.elapsedMs}ms)`;
  }
  return `${label} snapshot hit max depth (${report.maxDepth})`;
}

function buildNotices(diff: Diff | null): readonly string[] {
  if (diff === null) {
    return [];
  }
  const notices: string[] = [];
  if (!diff.comparable) {
    notices.push(
      `Incomparable diff (${diff.incomparableReason ?? 'unknown'}): removed ghosts hidden.`,
    );
  }
  if (diff.settleReason === 'timeout') {
    notices.push('Settle timed out: DOM may still be changing.');
  }
  const beforeTrunc = formatTruncationNotice('Before', diff.beforeTruncation);
  const afterTrunc = formatTruncationNotice('After', diff.afterTruncation);
  if (beforeTrunc !== null) {
    notices.push(beforeTrunc);
  }
  if (afterTrunc !== null) {
    notices.push(afterTrunc);
  }
  return notices;
}

export function groupMatchesFilter(
  group: ElementDiffGroup,
  activeKinds: ReadonlySet<ChangeKind>,
  comparable: boolean,
): boolean {
  if (!comparable && group.primaryKind === 'removed') {
    return false;
  }
  return group.kinds.some((kind) => activeKinds.has(kind));
}

export function findGroupById(
  grouped: GroupedDiff | null,
  groupId: string | null,
): ElementDiffGroup | null {
  if (grouped === null || groupId === null) {
    return null;
  }
  const primaryHit = grouped.primary.find((item) => item.id === groupId);
  if (primaryHit !== undefined) {
    return primaryHit;
  }
  for (const cluster of grouped.uniformShifts) {
    const hit = cluster.items.find((item) => item.id === groupId);
    if (hit !== undefined) {
      return hit;
    }
  }
  return null;
}

function collectAllGroups(grouped: GroupedDiff | null, comparable: boolean): ElementDiffGroup[] {
  if (grouped === null) {
    return [];
  }
  const all = [...grouped.primary, ...grouped.uniformShifts.flatMap((cluster) => cluster.items)];
  return comparable ? all : all.filter((group) => group.primaryKind !== 'removed');
}

function countGroupsByKind(groups: readonly ElementDiffGroup[]): ReadonlyMap<ChangeKind, number> {
  const counts = new Map<ChangeKind, number>();
  for (const group of groups) {
    for (const kind of group.kinds) {
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
  }
  return counts;
}

function createValueChip(
  doc: Document,
  className: string,
  value: string,
  isColor: boolean,
): HTMLSpanElement {
  const chip = createEl(doc, 'span', className);
  if (isColor) {
    const swatch = createEl(doc, 'span', 'miga-swatch');
    const fill = createEl(doc, 'span', 'miga-swatch-fill');
    fill.style.backgroundColor = value;
    swatch.append(fill);
    chip.append(swatch);
  }
  chip.append(doc.createTextNode(value));
  return chip;
}

function appendDeltaRow(
  doc: Document,
  list: HTMLElement,
  name: string,
  nodes: readonly Node[],
): void {
  const row = createEl(doc, 'div', 'miga-delta-row');
  const val = createEl(doc, 'div', 'miga-delta-val');
  val.append(...nodes);
  row.append(createEl(doc, 'span', 'miga-delta-name', name), val);
  list.append(row);
}

function appendDimensionDelta(
  doc: Document,
  list: HTMLElement,
  label: string,
  beforeVal: number,
  afterVal: number,
  deltaVal: number,
): void {
  appendDeltaRow(doc, list, label, [
    createValueChip(doc, 'miga-val-before', `${formatNum(beforeVal)}px`, false),
    createEl(doc, 'span', 'miga-val-arrow', '→'),
    createValueChip(doc, 'miga-val-after', `${formatNum(afterVal)}px`, false),
    createEl(doc, 'span', 'miga-val-diff', `(${formatSignedPx(deltaVal)})`),
  ]);
}

function renderDeltaRows(doc: Document, group: ElementDiffGroup): HTMLDivElement {
  const list = createEl(doc, 'div', 'miga-delta-list');
  if (group.primaryKind === 'added' || group.primaryKind === 'removed') {
    const rect = group.primaryKind === 'added' ? group.after?.docRect : group.before?.docRect;
    if (rect !== undefined) {
      appendDeltaRow(doc, list, 'Size', [
        doc.createTextNode(`${formatNum(rect.width)}px × ${formatNum(rect.height)}px`),
      ]);
      appendDeltaRow(doc, list, 'Position', [
        doc.createTextNode(`(${formatNum(rect.x)}px, ${formatNum(rect.y)}px)`),
      ]);
    }
    return list;
  }
  for (const row of formatStyleRows(group.styleDeltas)) {
    appendDeltaRow(doc, list, row.label, [
      createValueChip(doc, 'miga-val-before', row.before, row.isColor),
      createEl(doc, 'span', 'miga-val-arrow', '→'),
      createValueChip(doc, 'miga-val-after', row.after, row.isColor),
    ]);
  }
  const bRect: Rect | null = group.before?.docRect ?? null;
  const aRect: Rect | null = group.after?.docRect ?? null;
  if (group.dw !== 0 && bRect !== null && aRect !== null) {
    appendDimensionDelta(doc, list, 'Width', bRect.width, aRect.width, group.dw);
  }
  if (group.dh !== 0 && bRect !== null && aRect !== null) {
    appendDimensionDelta(doc, list, 'Height', bRect.height, aRect.height, group.dh);
  }
  if (group.dx !== 0 || group.dy !== 0) {
    appendDeltaRow(doc, list, 'Position', [
      doc.createTextNode(formatMoveVector(group.dx, group.dy)),
    ]);
  }
  return list;
}

function formatRectLine(prefix: string, rect: Rect | null): string {
  if (rect === null) {
    return `${prefix}: —`;
  }
  return `${prefix}: (${formatNum(rect.x)}, ${formatNum(rect.y)}) · ${formatNum(rect.width)}×${formatNum(rect.height)}px`;
}

function renderTechnicalDetails(
  doc: Document,
  group: ElementDiffGroup,
  techOpen: boolean,
  onToggleTech: (open: boolean) => void,
  onCopyJson: () => void,
): HTMLDetailsElement {
  const details = createEl(doc, 'details', 'miga-tech');
  details.open = techOpen;
  details.addEventListener('toggle', () => onToggleTech(details.open));
  details.append(createEl(doc, 'summary', undefined, 'Technical details'));
  const body = createEl(doc, 'div', 'miga-tech-body');
  const code = createEl(doc, 'div', 'miga-tech-code', group.selector);
  code.title = group.selector;
  const tags = createEl(doc, 'div', 'miga-tags');
  tags.append(createEl(doc, 'span', 'miga-meta-tag', `match: ${group.confidence}`));
  if (group.ambiguous) {
    tags.append(createEl(doc, 'span', 'miga-meta-tag miga-meta-warn', 'ambiguous match'));
  }
  const rectInfo = createEl(
    doc,
    'div',
    'miga-tech-code',
    `${formatRectLine('Before', group.before?.docRect ?? null)} · ${formatRectLine('After', group.after?.docRect ?? null)}`,
  );
  const copyBtn = createBtn(doc, 'miga-btn miga-btn-quiet', 'Copy JSON');
  copyBtn.addEventListener('click', onCopyJson);
  body.append(code, tags, rectInfo, copyBtn);
  details.append(body);
  return details;
}

function renderDetailPane(
  doc: Document,
  container: HTMLElement,
  group: ElementDiffGroup | null,
  flagged: boolean,
  techOpen: boolean,
  onToggleFlag: (groupId: string) => void,
  onToggleTech: (open: boolean) => void,
  onCopyJson: () => void,
): void {
  container.replaceChildren();
  if (group === null) {
    container.append(
      createEl(doc, 'div', 'miga-empty', 'Select an element to inspect what changed.'),
    );
    return;
  }
  const head = createEl(doc, 'div', 'miga-detail-head');
  const idWrap = createEl(doc, 'div', 'miga-detail-id');
  const kindPill = createEl(
    doc,
    'span',
    `miga-kind-pill miga-count-${group.primaryKind}`,
    `${symbolForKind(group.primaryKind)} ${KIND_LABELS[group.primaryKind]}`,
  );
  const title = createEl(doc, 'span', 'miga-detail-title', group.label);
  title.title = group.selector;
  idWrap.append(kindPill, title);
  const flagBtn = createBtn(doc, 'miga-btn miga-flag-btn', flagged ? 'Flagged' : 'Flag for agent');
  setAttrs(flagBtn, {
    'aria-pressed': String(flagged),
    'aria-label': `${flagged ? 'Unflag' : 'Flag'} ${group.label} for agent`,
  });
  flagBtn.addEventListener('click', () => onToggleFlag(group.id));
  head.append(idWrap, flagBtn);
  container.append(
    head,
    renderDeltaRows(doc, group),
    renderTechnicalDetails(doc, group, techOpen, onToggleTech, onCopyJson),
  );
}

interface FocusedDrawerTarget {
  readonly kind: 'row' | 'flag' | 'detail-flag' | 'chip' | 'shift';
  readonly key: string;
}

function getFocusedDrawerTarget(
  root: HTMLElement,
  drawer: HTMLElement,
): FocusedDrawerTarget | null {
  const rootNode = root.getRootNode();
  const activeEl =
    'activeElement' in rootNode ? (rootNode as ShadowRoot | Document).activeElement : null;
  if (!(activeEl instanceof HTMLElement) || !drawer.contains(activeEl)) {
    return null;
  }
  if (activeEl.classList.contains('miga-chip')) {
    return { kind: 'chip', key: activeEl.dataset.kind ?? 'all' };
  }
  if (activeEl.classList.contains('miga-shift-toggle')) {
    return { kind: 'shift', key: activeEl.dataset.clusterId ?? '' };
  }
  if (activeEl.classList.contains('miga-flag-btn') && activeEl.dataset.groupId === undefined) {
    return { kind: 'detail-flag', key: '' };
  }
  const groupId = activeEl.dataset.groupId;
  if (groupId === undefined) {
    return null;
  }
  return {
    kind: activeEl.classList.contains('miga-flag-btn') ? 'flag' : 'row',
    key: groupId,
  };
}

function focusMatchingButton(
  drawer: HTMLElement,
  selector: string,
  predicate: (btn: HTMLButtonElement) => boolean,
): boolean {
  for (const btn of drawer.querySelectorAll<HTMLButtonElement>(selector)) {
    if (predicate(btn)) {
      btn.focus({ preventScroll: true });
      return true;
    }
  }
  return false;
}

function restoreDrawerFocus(
  drawer: HTMLElement,
  target: FocusedDrawerTarget | null,
  selectedGroupId: string | null,
): void {
  if (target === null) {
    return;
  }
  if (target.kind === 'chip') {
    if (
      !focusMatchingButton(drawer, '.miga-chip', (c) => (c.dataset.kind ?? 'all') === target.key)
    ) {
      drawer.querySelector<HTMLButtonElement>('.miga-chip')?.focus({ preventScroll: true });
    }
    return;
  }
  if (target.kind === 'shift') {
    focusMatchingButton(drawer, '.miga-shift-toggle', (t) => t.dataset.clusterId === target.key);
    return;
  }
  if (target.kind === 'detail-flag') {
    drawer.querySelector<HTMLButtonElement>('.miga-detail .miga-flag-btn')?.focus({
      preventScroll: true,
    });
    return;
  }
  const selector = target.kind === 'flag' ? '.miga-list .miga-flag-btn' : '.miga-list .miga-row';
  if (
    !focusMatchingButton(drawer, selector, (b) => b.dataset.groupId === target.key) &&
    selectedGroupId !== null
  ) {
    drawer
      .querySelector<HTMLButtonElement>('.miga-list .miga-row[aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }
}

function resolveNextGroupIndex(
  rows: readonly GroupRow[],
  currentId: string | null,
  direction: 1 | -1,
): number {
  const index = rows.findIndex((item) => item.group.id === currentId);
  if (index === -1) {
    return direction === 1 ? 0 : rows.length - 1;
  }
  return (index + direction + rows.length) % rows.length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

interface FloatingSession {
  readonly mode: ResizeMode;
  readonly pointerId: number;
  readonly target: HTMLElement;
  readonly startX: number;
  readonly startY: number;
  readonly startRight: number;
  readonly startBottom: number;
  readonly startWidth: number;
  readonly startHeight: number;
}

function applyDragSession(
  drawer: HTMLElement,
  session: FloatingSession,
  clientX: number,
  clientY: number,
  vw: number,
  vh: number,
): void {
  const dx = clientX - session.startX;
  const dy = clientY - session.startY;
  const maxRight = Math.max(VIEWPORT_MARGIN, vw - session.startWidth - VIEWPORT_MARGIN);
  const maxBottom = Math.max(VIEWPORT_MARGIN, vh - session.startHeight - VIEWPORT_MARGIN);
  drawer.style.right = `${clamp(session.startRight - dx, VIEWPORT_MARGIN, maxRight)}px`;
  drawer.style.bottom = `${clamp(session.startBottom - dy, VIEWPORT_MARGIN, maxBottom)}px`;
}

function applyResizeSession(
  drawer: HTMLElement,
  session: FloatingSession,
  clientX: number,
  clientY: number,
  vw: number,
  vh: number,
): void {
  const dx = clientX - session.startX;
  const dy = clientY - session.startY;
  if (session.mode === 'left' || session.mode === 'corner') {
    const maxWidth = Math.min(MAX_DRAWER_WIDTH, vw - session.startRight - VIEWPORT_MARGIN);
    const nextWidth = clamp(session.startWidth - dx, MIN_DRAWER_WIDTH, maxWidth);
    drawer.style.width = `${nextWidth}px`;
  }
  if (session.mode === 'top' || session.mode === 'corner') {
    const maxHeight = Math.min(Math.floor(vh * 0.88), vh - session.startBottom - VIEWPORT_MARGIN);
    const nextHeight = clamp(session.startHeight - dy, MIN_DRAWER_HEIGHT, maxHeight);
    drawer.style.maxHeight = `${nextHeight}px`;
    drawer.style.height = `${nextHeight}px`;
  }
}

const POINTER_END_EVENTS = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;

function listenPointerEnd(el: HTMLElement, fn: () => void): () => void {
  for (const ev of POINTER_END_EVENTS) {
    el.addEventListener(ev, fn);
  }
  return () => {
    for (const ev of POINTER_END_EVENTS) {
      el.removeEventListener(ev, fn);
    }
  };
}

function attachDrawerInteractions(
  drawer: HTMLElement,
  header: HTMLElement,
  handles: readonly { readonly el: HTMLElement; readonly mode: ResizeMode }[],
  win: Window | null,
): () => void {
  let session: FloatingSession | null = null;
  let moveRafId: number | null = null;
  let pendingClientX = 0;
  let pendingClientY = 0;

  const cancelMoveFrame = (): void => {
    if (moveRafId !== null && win !== null) {
      win.cancelAnimationFrame(moveRafId);
      moveRafId = null;
    }
  };

  const endSession = (): void => {
    cancelMoveFrame();
    if (session === null) {
      return;
    }
    try {
      session.target.releasePointerCapture(session.pointerId);
    } catch {
      // Ignore if pointer capture already ended.
    }
    drawer.classList.remove('miga-drawer-dragging');
    session = null;
  };

  const startSession = (event: PointerEvent, mode: ResizeMode, target: HTMLElement): void => {
    if (win === null || event.button !== 0 || win.innerWidth <= 640) {
      return;
    }
    if (
      mode === 'drag' &&
      event.target instanceof Element &&
      event.target.closest('button') !== null
    ) {
      return;
    }
    const rect = drawer.getBoundingClientRect();
    const startRight = Math.max(VIEWPORT_MARGIN, win.innerWidth - rect.right);
    const startBottom = Math.max(VIEWPORT_MARGIN, win.innerHeight - rect.bottom);
    drawer.classList.add('miga-drawer-floating');
    drawer.style.right = `${startRight}px`;
    drawer.style.bottom = `${startBottom}px`;
    drawer.style.width = `${rect.width}px`;
    drawer.classList.add('miga-drawer-dragging');
    session = {
      mode,
      pointerId: event.pointerId,
      target,
      startX: event.clientX,
      startY: event.clientY,
      startRight,
      startBottom,
      startWidth: rect.width,
      startHeight: rect.height,
    };
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // Fallback safely in environments without pointer capture support.
    }
    event.preventDefault();
  };

  const flushMove = (): void => {
    moveRafId = null;
    if (session === null || win === null) {
      return;
    }
    if (session.mode === 'drag') {
      applyDragSession(
        drawer,
        session,
        pendingClientX,
        pendingClientY,
        win.innerWidth,
        win.innerHeight,
      );
      return;
    }
    applyResizeSession(
      drawer,
      session,
      pendingClientX,
      pendingClientY,
      win.innerWidth,
      win.innerHeight,
    );
  };

  const onMove = (event: PointerEvent): void => {
    if (session === null || win === null || event.pointerId !== session.pointerId) {
      return;
    }
    pendingClientX = event.clientX;
    pendingClientY = event.clientY;
    if (moveRafId === null) {
      moveRafId = win.requestAnimationFrame(flushMove);
    }
  };

  const clampFloatingToViewport = (): void => {
    if (win === null || !drawer.classList.contains('miga-drawer-floating')) {
      return;
    }
    if (win.innerWidth <= 640) {
      drawer.classList.remove('miga-drawer-floating');
      drawer.style.right = '';
      drawer.style.bottom = '';
      drawer.style.width = '';
      drawer.style.maxHeight = '';
      return;
    }
    const maxWidth = Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, win.innerWidth - 16));
    const currentWidth = clamp(drawer.getBoundingClientRect().width, MIN_DRAWER_WIDTH, maxWidth);
    const currentRight = Number.parseFloat(drawer.style.right) || VIEWPORT_MARGIN;
    const currentBottom = Number.parseFloat(drawer.style.bottom) || VIEWPORT_MARGIN;
    const maxRight = Math.max(VIEWPORT_MARGIN, win.innerWidth - currentWidth - VIEWPORT_MARGIN);
    const maxBottom = Math.max(VIEWPORT_MARGIN, win.innerHeight - 80);
    drawer.style.width = `${Math.round(currentWidth)}px`;
    drawer.style.right = `${Math.round(clamp(currentRight, VIEWPORT_MARGIN, maxRight))}px`;
    drawer.style.bottom = `${Math.round(clamp(currentBottom, VIEWPORT_MARGIN, maxBottom))}px`;
  };

  const onHeaderDown = (event: PointerEvent): void => startSession(event, 'drag', header);
  const unbindTargets: (() => void)[] = [];
  const bindTarget = (el: HTMLElement, onDown: (event: PointerEvent) => void): void => {
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    const unbindEnd = listenPointerEnd(el, endSession);
    unbindTargets.push(() => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      unbindEnd();
    });
  };
  bindTarget(header, onHeaderDown);
  for (const { el, mode } of handles) {
    bindTarget(el, (event) => startSession(event, mode, el));
  }
  win?.addEventListener('resize', clampFloatingToViewport, { passive: true });
  win?.addEventListener('pointerup', endSession);

  return () => {
    endSession();
    win?.removeEventListener('resize', clampFloatingToViewport);
    win?.removeEventListener('pointerup', endSession);
    for (const cleanup of unbindTargets) {
      cleanup();
    }
  };
}

function attachDetailSplitter(
  drawer: HTMLElement,
  listEl: HTMLElement,
  detailEl: HTMLElement,
  splitter: HTMLElement,
  win: Window | null,
): () => void {
  let pointerId: number | null = null;
  let startY = 0;
  let startH = 0;
  let maxH = MIN_DETAIL_HEIGHT;

  const computeMaxH = (): number => {
    const drawerH = drawer.getBoundingClientRect().height;
    const listH = listEl.getBoundingClientRect().height;
    const detailH = detailEl.getBoundingClientRect().height;
    const viewportCap =
      win !== null
        ? Math.min(
            win.innerHeight - VIEWPORT_MARGIN * 2,
            Math.max(drawerH, Math.round(win.innerHeight * 0.76)),
          )
        : drawerH;
    const chromeH = Math.max(0, drawerH - listH - detailH);
    return Math.max(MIN_DETAIL_HEIGHT, viewportCap - chromeH - MIN_LIST_HEIGHT);
  };

  const applyHeight = (nextH: number): void => {
    const clamped = Math.round(clamp(nextH, MIN_DETAIL_HEIGHT, maxH));
    detailEl.classList.add('miga-detail-resized');
    detailEl.style.height = `${clamped}px`;
  };

  const resetHeight = (): void => {
    detailEl.classList.remove('miga-detail-resized');
    detailEl.style.height = '';
  };

  const end = (): void => {
    if (pointerId === null) {
      return;
    }
    try {
      splitter.releasePointerCapture(pointerId);
    } catch {
      // Ignore if pointer capture is already released.
    }
    pointerId = null;
    splitter.classList.remove('miga-splitter-active');
  };

  const onDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    pointerId = event.pointerId;
    startY = event.clientY;
    startH = detailEl.getBoundingClientRect().height;
    maxH = computeMaxH();
    splitter.classList.add('miga-splitter-active');
    try {
      splitter.setPointerCapture(event.pointerId);
    } catch {
      // Fallback safely without pointer capture.
    }
    event.preventDefault();
  };

  const onMove = (event: PointerEvent): void => {
    if (pointerId === null || event.pointerId !== pointerId) {
      return;
    }
    applyHeight(startH + (startY - event.clientY));
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const delta = event.key === 'ArrowUp' ? 24 : event.key === 'ArrowDown' ? -24 : 0;
    if (delta === 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    maxH = computeMaxH();
    applyHeight(detailEl.getBoundingClientRect().height + delta);
  };

  splitter.addEventListener('pointerdown', onDown);
  splitter.addEventListener('pointermove', onMove);
  splitter.addEventListener('dblclick', resetHeight);
  splitter.addEventListener('keydown', onKeyDown);
  const unbindEnd = listenPointerEnd(splitter, end);
  win?.addEventListener('pointerup', end);

  return () => {
    end();
    splitter.removeEventListener('pointerdown', onDown);
    splitter.removeEventListener('pointermove', onMove);
    splitter.removeEventListener('dblclick', resetHeight);
    splitter.removeEventListener('keydown', onKeyDown);
    unbindEnd();
    win?.removeEventListener('pointerup', end);
  };
}

interface GroupRow {
  readonly group: ElementDiffGroup;
  readonly wrap: HTMLDivElement;
  readonly row: HTMLButtonElement;
  readonly flagBtn: HTMLButtonElement;
}

// Built once per group and diff; later updates only repaint the state that changed.
function createGroupRow(
  doc: Document,
  group: ElementDiffGroup,
  callbacks: PanelCallbacks,
): GroupRow {
  const wrap = createEl(doc, 'div', 'miga-row-wrap');
  const row = createBtn(doc, 'miga-row');
  setAttrs(row, { role: 'option' });
  row.dataset.groupId = group.id;
  const sym = createEl(
    doc,
    'span',
    `miga-row-sym miga-count-${group.primaryKind}`,
    symbolForKind(group.primaryKind),
  );
  const body = createEl(doc, 'span', 'miga-row-body');
  const head = createEl(doc, 'span', 'miga-row-head');
  const label = createEl(doc, 'span', 'miga-row-label', group.label);
  label.title = group.selector;
  head.append(label);
  if (group.label !== group.tag) {
    head.append(createEl(doc, 'span', 'miga-row-tag', `<${group.tag}>`));
  }
  const chips = createEl(doc, 'span', 'miga-row-chips', group.summaryChips.join(' · '));
  body.append(head, chips);
  row.append(sym, body);
  row.addEventListener('click', () => callbacks.onSelectGroup(group.id));
  row.addEventListener('mouseenter', () => callbacks.onHoverGroup(group.id));
  row.addEventListener('mouseleave', () => callbacks.onHoverGroup(null));

  const flagBtn = createBtn(doc, 'miga-btn miga-flag-btn');
  flagBtn.dataset.groupId = group.id;
  flagBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    callbacks.onToggleFlag(group.id);
  });

  wrap.append(row, flagBtn);
  return { group, wrap, row, flagBtn };
}

// Writes only on change: rewriting 1000 unchanged rows would dirty style and layout for all.
function paintGroupRow({ group, wrap, row, flagBtn }: GroupRow, state: PanelViewState): void {
  const selected = group.id === state.selectedGroupId;
  const flagged = state.flaggedGroupIds.has(group.id);
  if (row.getAttribute('aria-selected') !== String(selected)) {
    wrap.classList.toggle('miga-row-wrap-selected', selected);
    row.setAttribute('aria-selected', String(selected));
  }
  const flagText = flagged ? 'Flagged' : 'Flag';
  if (flagBtn.textContent !== flagText) {
    flagBtn.textContent = flagText;
    setAttrs(flagBtn, {
      'aria-pressed': String(flagged),
      'aria-label': `${flagged ? 'Unflag' : 'Flag'} ${group.label}`,
    });
  }
}

export function createInspectorPanel(doc: Document, callbacks: PanelCallbacks): InspectorPanel {
  const root = createEl(doc, 'aside', 'miga-dock');
  setAttrs(root, { role: 'region', 'aria-label': 'Miga DOM diff inspector' });

  const drawer = createEl(doc, 'section', 'miga-drawer');
  drawer.hidden = true;
  const resizeLeft = createEl(doc, 'div', 'miga-resize-handle miga-resize-left');
  const resizeTop = createEl(doc, 'div', 'miga-resize-handle miga-resize-top');
  const resizeCorner = createEl(doc, 'div', 'miga-resize-handle miga-resize-corner');

  const header = createEl(doc, 'header', 'miga-header');
  const headerLeft = createEl(doc, 'div', 'miga-header-left');
  const headerTitle = createEl(doc, 'span', 'miga-title', 'No changes');
  const settleLabel = createEl(doc, 'span', 'miga-settle-label');
  const settleDot = createEl(doc, 'span', 'miga-dot');
  const settleText = createEl(doc, 'span', undefined, 'idle');
  settleLabel.append(settleDot, settleText);
  headerLeft.append(createEmblemSvg(doc), headerTitle, settleLabel);

  const headerTools = createEl(doc, 'div', 'miga-header-tools');
  const scaleDownBtn = createBtn(doc, 'miga-btn miga-btn-icon miga-scale-btn', 'A−');
  scaleDownBtn.setAttribute('aria-label', 'Decrease text size');
  const scaleUpBtn = createBtn(doc, 'miga-btn miga-btn-icon miga-scale-btn', 'A+');
  scaleUpBtn.setAttribute('aria-label', 'Increase text size');
  const closeBtn = createBtn(doc, 'miga-btn miga-btn-icon', '×');
  closeBtn.setAttribute('aria-label', 'Close inspector');
  headerTools.append(scaleDownBtn, scaleUpBtn, closeBtn);
  header.append(headerLeft, headerTools);

  const historyBar = createEl(doc, 'div', 'miga-history-bar');
  historyBar.hidden = true;
  const historyStepper = createEl(doc, 'div', 'miga-history-stepper');
  const prevEditBtn = createBtn(doc, 'miga-btn miga-btn-icon', '‹');
  prevEditBtn.setAttribute('aria-label', 'Previous edit');
  const historyStepLabel = createEl(doc, 'span', 'miga-history-step', 'Edit 1 / 1');
  const nextEditBtn = createBtn(doc, 'miga-btn miga-btn-icon', '›');
  nextEditBtn.setAttribute('aria-label', 'Next edit');
  historyStepper.append(prevEditBtn, historyStepLabel, nextEditBtn);
  const baselineBtn = createBtn(doc, 'miga-btn miga-btn-quiet miga-baseline-btn', 'Pin baseline');
  baselineBtn.setAttribute('aria-pressed', 'false');
  historyBar.append(historyStepper, baselineBtn);

  const historyBanner = createEl(doc, 'div', 'miga-history-banner');
  historyBanner.hidden = true;
  const historyBannerText = createEl(doc, 'span');
  const latestBtn = createBtn(doc, 'miga-btn', 'Latest');
  historyBanner.append(historyBannerText, latestBtn);

  const noticesEl = createEl(doc, 'div', 'miga-notices');
  noticesEl.hidden = true;

  const filtersEl = createEl(doc, 'div', 'miga-filters');
  setAttrs(filtersEl, { role: 'group', 'aria-label': 'Filter changes by kind' });

  const listEl = createEl(doc, 'div', 'miga-list');
  setAttrs(listEl, { role: 'listbox', 'aria-label': 'Changed elements' });

  const detailSplitter = createEl(doc, 'div', 'miga-detail-splitter');
  setAttrs(detailSplitter, {
    role: 'separator',
    'aria-orientation': 'horizontal',
    'aria-label': 'Resize details panel (double-click to reset)',
    tabindex: '0',
    title: 'Drag to resize details · double-click to reset',
  });

  const detailEl = createEl(doc, 'div', 'miga-detail');

  const footer = createEl(doc, 'footer', 'miga-footer');
  const footerActions = createEl(doc, 'div', 'miga-footer-actions');
  const copyAgentBtn = createBtn(doc, 'miga-btn miga-cta-agent', 'Copy for Agent');
  const copyJsonBtn = createBtn(doc, 'miga-btn miga-btn-quiet', 'Copy JSON');
  footerActions.append(copyAgentBtn, copyJsonBtn);
  footer.append(footerActions, createEl(doc, 'span', 'miga-kbd-hint', '↑↓ · Esc'));

  drawer.append(
    resizeLeft,
    resizeTop,
    resizeCorner,
    header,
    historyBar,
    historyBanner,
    noticesEl,
    filtersEl,
    listEl,
    detailSplitter,
    detailEl,
    footer,
  );

  const pill = createEl(doc, 'div', 'miga-pill');
  const pillBrand = createEl(doc, 'span', 'miga-brand');
  const pillDot = createEl(doc, 'span', 'miga-dot');
  const pillTotal = createEl(doc, 'span', 'miga-pill-total', 'No changes');
  pillBrand.append(createEmblemSvg(doc), pillDot, pillTotal);
  const pillCounts = createEl(doc, 'span', 'miga-pill-counts');
  const sep = createEl(doc, 'span', 'miga-sep');
  sep.setAttribute('aria-hidden', 'true');
  const marksBtn = createBtn(doc, 'miga-btn', 'Hide');
  marksBtn.setAttribute('aria-pressed', 'true');
  const inspectBtn = createBtn(doc, 'miga-btn miga-btn-primary', 'Inspect');
  inspectBtn.setAttribute('aria-expanded', 'false');
  pill.append(pillBrand, pillCounts, sep, marksBtn, inspectBtn);
  root.append(drawer, pill);

  const win = doc.defaultView;
  let scale = 1;
  let techOpen = false;
  let lastState: PanelViewState | null = null;
  // One row per group object, built on first open and dropped with its diff.
  const rows = new WeakMap<ElementDiffGroup, GroupRow>();
  let visibleRows: GroupRow[] = [];
  let rowsGrouped: GroupedDiff | null = null;
  let listKey = '';
  let currentSelectedGroupId: string | null = null;
  let currentFlaggedCount = 0;
  const expandedClusters = new Set<string>();
  const copyTimers = new Map<'agent' | 'json', number>();

  const updateScale = (next: number): void => {
    scale = Math.round(clamp(next, SCALE_MIN, SCALE_MAX) * 100) / 100;
    root.style.setProperty('--miga-scale', String(scale));
    scaleDownBtn.disabled = scale <= SCALE_MIN;
    scaleUpBtn.disabled = scale >= SCALE_MAX;
  };
  updateScale(1);

  const disposeDragResize = attachDrawerInteractions(
    drawer,
    header,
    [
      { el: resizeLeft, mode: 'left' },
      { el: resizeTop, mode: 'top' },
      { el: resizeCorner, mode: 'corner' },
    ],
    win,
  );
  const disposeDetailSplitter = attachDetailSplitter(drawer, listEl, detailEl, detailSplitter, win);

  const clearCopyTimers = (): void => {
    if (win !== null) {
      for (const id of copyTimers.values()) {
        win.clearTimeout(id);
      }
    }
    copyTimers.clear();
  };

  const renderFilters = (
    grouped: GroupedDiff | null,
    activeKinds: ReadonlySet<ChangeKind>,
    comparable: boolean,
  ): void => {
    filtersEl.replaceChildren();
    const allGroups = collectAllGroups(grouped, comparable);
    const kindCounts = countGroupsByKind(allGroups);
    const allActive = activeKinds.size === KIND_META.length;

    const allChip = createBtn(doc, 'miga-chip', `All ${allGroups.length}`);
    setAttrs(allChip, { 'aria-pressed': String(allActive), 'aria-label': 'Show all changes' });
    allChip.addEventListener('click', () => callbacks.onSetFilter('all'));
    filtersEl.append(allChip);

    for (const meta of KIND_META) {
      const count = kindCounts.get(meta.kind) ?? 0;
      if (count === 0) {
        continue;
      }
      const isIsolated = !allActive && activeKinds.has(meta.kind);
      const chip = createBtn(doc, 'miga-chip');
      chip.dataset.kind = meta.kind;
      setAttrs(chip, {
        'aria-pressed': String(isIsolated),
        'aria-label': `Filter ${meta.label} changes`,
      });
      chip.append(
        createEl(doc, 'span', `miga-count-${meta.kind}`, symbolForKind(meta.kind)),
        doc.createTextNode(`${meta.label} ${count}`),
      );
      chip.addEventListener('click', () => callbacks.onSetFilter(meta.kind));
      filtersEl.append(chip);
    }
  };

  const renderHistoryControls = (history: PanelHistoryState | null | undefined): void => {
    if (history === null || history === undefined || history.count < 1) {
      historyBar.hidden = true;
      historyBanner.hidden = true;
      return;
    }
    historyBar.hidden = false;
    prevEditBtn.disabled = history.comparingToBaseline || history.currentIndex <= 0;
    nextEditBtn.disabled = history.comparingToBaseline || history.currentIndex >= history.count - 1;
    historyStepLabel.textContent = history.comparingToBaseline
      ? `Since baseline (${history.count})`
      : `Edit ${history.currentIndex + 1} / ${history.count}`;
    baselineBtn.textContent =
      history.comparingToBaseline || history.hasPinnedBaseline ? 'Since baseline' : 'Pin baseline';
    baselineBtn.setAttribute('aria-pressed', String(history.comparingToBaseline));

    const showHistorical = history.isHistorical && !history.comparingToBaseline;
    historyBanner.hidden = !showHistorical;
    if (showHistorical) {
      historyBannerText.textContent = `Viewing historical Edit ${history.currentIndex + 1}/${history.count} · live page highlights paused`;
    }
  };

  const getRow = (group: ElementDiffGroup): HTMLDivElement => {
    const row = rows.get(group) ?? createGroupRow(doc, group, callbacks);
    rows.set(group, row);
    visibleRows.push(row);
    return row.wrap;
  };

  const renderShiftCluster = (cluster: UniformShiftCluster): HTMLDivElement => {
    const expanded = expandedClusters.has(cluster.id);
    const wrap = createEl(doc, 'div', 'miga-shift-group');
    const toggle = createBtn(doc, 'miga-shift-toggle', `${expanded ? '▾' : '▸'} ${cluster.label}`);
    toggle.dataset.clusterId = cluster.id;
    toggle.setAttribute('aria-expanded', String(expanded));
    const clusterIds = cluster.items.map((item) => item.id);
    toggle.addEventListener('mouseenter', () => callbacks.onHoverGroup(clusterIds));
    toggle.addEventListener('mouseleave', () => callbacks.onHoverGroup(null));
    toggle.addEventListener('click', () => {
      if (expandedClusters.has(cluster.id)) {
        expandedClusters.delete(cluster.id);
      } else {
        expandedClusters.add(cluster.id);
      }
      if (lastState !== null) {
        update(lastState);
      }
    });
    wrap.append(toggle);
    if (expanded) {
      const itemsWrap = createEl(doc, 'div', 'miga-shift-items');
      for (const item of cluster.items) {
        itemsWrap.append(getRow(item));
      }
      wrap.append(itemsWrap);
    }
    return wrap;
  };

  const fillList = (state: PanelViewState): void => {
    const comparable = state.diff?.comparable ?? true;
    const primary =
      state.grouped?.primary.filter((g) => groupMatchesFilter(g, state.activeKinds, comparable)) ??
      [];
    const shifts = (state.activeKinds.has('moved') && state.grouped?.uniformShifts) || [];
    if (primary.length === 0 && shifts.length === 0) {
      listEl.append(createEl(doc, 'div', 'miga-empty', 'No changes match active filters.'));
    }
    for (const group of primary) {
      listEl.append(getRow(group));
    }
    for (const cluster of shifts) {
      listEl.append(renderShiftCluster(cluster));
    }
  };

  // The list holds rows only while open; reopening or refiltering reuses them from `rows`.
  // `grouped` is derived from `diff`, so its identity also covers `diff.comparable`.
  const updateList = (state: PanelViewState): void => {
    const key = `${state.open}${[...state.activeKinds]}${[...expandedClusters]}`;
    if (key !== listKey || state.grouped !== rowsGrouped) {
      listKey = key;
      rowsGrouped = state.grouped;
      listEl.replaceChildren();
      visibleRows = [];
      if (state.open) {
        fillList(state);
      }
    }
    for (const row of visibleRows) {
      paintGroupRow(row, state);
    }
  };

  const updatePillAndHeader = (state: PanelViewState): void => {
    const comparable = state.diff?.comparable ?? true;
    const allGroups = collectAllGroups(state.grouped, comparable);
    const headline = formatElementSummary(allGroups.length);
    pillTotal.textContent = headline;
    headerTitle.textContent = headline;
    const settle = state.diff !== null ? state.diff.settleReason : 'manual';
    pillDot.className = `miga-dot miga-dot-${settle}`;
    pillDot.title = `Settle: ${settle}`;
    settleDot.className = `miga-dot miga-dot-${settle}`;
    settleText.textContent = settle;
    pillCounts.replaceChildren();
    const kindCounts = countGroupsByKind(allGroups);
    for (const meta of KIND_META) {
      const count = kindCounts.get(meta.kind) ?? 0;
      if (count > 0) {
        pillCounts.append(
          createEl(doc, 'span', `miga-count-${meta.kind}`, `${symbolForKind(meta.kind)}${count}`),
        );
      }
    }
    marksBtn.textContent = state.marksVisible ? 'Hide' : 'Show';
    marksBtn.setAttribute('aria-pressed', String(state.marksVisible));
    inspectBtn.textContent = state.open ? 'Close' : 'Inspect';
    inspectBtn.setAttribute('aria-expanded', String(state.open));
  };

  const onDrawerKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      callbacks.onClose();
      inspectBtn.focus();
      return;
    }
    if (visibleRows.length === 0) {
      return;
    }
    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : null;
    if (direction === null) {
      return;
    }
    event.preventDefault();
    const next = visibleRows[resolveNextGroupIndex(visibleRows, currentSelectedGroupId, direction)];
    if (next === undefined) {
      return;
    }
    callbacks.onSelectGroup(next.group.id);
    next.row.focus();
  };

  scaleDownBtn.addEventListener('click', () => updateScale(scale - SCALE_STEP));
  scaleUpBtn.addEventListener('click', () => updateScale(scale + SCALE_STEP));
  closeBtn.addEventListener('click', () => {
    callbacks.onClose();
    inspectBtn.focus();
  });
  prevEditBtn.addEventListener('click', () => callbacks.onStepHistory?.(-1));
  nextEditBtn.addEventListener('click', () => callbacks.onStepHistory?.(1));
  latestBtn.addEventListener('click', () => callbacks.onJumpLatest?.());
  baselineBtn.addEventListener('click', () => callbacks.onToggleBaseline?.());
  marksBtn.addEventListener('click', callbacks.onToggleMarks);
  inspectBtn.addEventListener('click', callbacks.onTogglePanel);
  copyAgentBtn.addEventListener('click', callbacks.onCopyAgentPrompt);
  copyJsonBtn.addEventListener('click', callbacks.onCopyJson);
  drawer.addEventListener('keydown', onDrawerKeyDown);

  const update = (state: PanelViewState): void => {
    const focused = state.open ? getFocusedDrawerTarget(root, drawer) : null;
    lastState = state;
    currentSelectedGroupId = state.selectedGroupId;
    currentFlaggedCount = state.flaggedGroupIds.size;
    drawer.hidden = !state.open;
    updatePillAndHeader(state);
    renderHistoryControls(state.history);

    const notices = buildNotices(state.diff);
    noticesEl.replaceChildren();
    noticesEl.hidden = notices.length === 0;
    for (const text of notices) {
      noticesEl.append(createEl(doc, 'div', undefined, text));
    }

    renderFilters(state.grouped, state.activeKinds, state.diff?.comparable ?? true);
    updateList(state);

    const selectedGroup = findGroupById(state.grouped, state.selectedGroupId);
    renderDetailPane(
      doc,
      detailEl,
      selectedGroup,
      selectedGroup !== null && state.flaggedGroupIds.has(selectedGroup.id),
      techOpen,
      callbacks.onToggleFlag,
      (nextOpen) => {
        techOpen = nextOpen;
      },
      callbacks.onCopyJson,
    );
    if (state.open) {
      restoreDrawerFocus(drawer, focused, state.selectedGroupId);
    }

    if (!copyTimers.has('agent')) {
      copyAgentBtn.textContent = formatAgentCtaLabel(currentFlaggedCount);
    }
    copyAgentBtn.disabled = state.diff === null;
    copyJsonBtn.disabled = state.diff === null;
  };

  const flashCopyStatus = (target: 'agent' | 'json', label: string): void => {
    const button = target === 'agent' ? copyAgentBtn : copyJsonBtn;
    button.textContent = label;
    if (win !== null) {
      const existing = copyTimers.get(target);
      if (existing !== undefined) {
        win.clearTimeout(existing);
      }
      const id = win.setTimeout(() => {
        copyTimers.delete(target);
        button.textContent =
          target === 'agent' ? formatAgentCtaLabel(currentFlaggedCount) : 'Copy JSON';
      }, COPY_FLASH_MS);
      copyTimers.set(target, id);
    }
  };

  const focusDrawer = (): void => {
    (visibleRows[0]?.row ?? closeBtn).focus();
  };

  const dispose = (): void => {
    clearCopyTimers();
    disposeDragResize();
    disposeDetailSplitter();
    drawer.removeEventListener('keydown', onDrawerKeyDown);
  };

  return { root, update, flashCopyStatus, focusDrawer, dispose };
}
