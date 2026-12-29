// Pure geometry transforms and safe Shadow DOM mark/SVG arrow renderer.
import type { Change, ChangeKind, Diff, Rect } from '../core/types';

const SVG_NS = 'http://www.w3.org/2000/svg';
// Wide offscreen margin lets GPU translate3d handle full-screen scrolls with zero DOM rebuilds.
const OFFSCREEN_MARGIN_PX = 640;
const BADGE_PADDING_PX = 8;
const BADGE_HEIGHT_ESTIMATE_PX = 24;
const ARROW_HEAD_LENGTH_PX = 7;
const ARROW_HEAD_HALF_WIDTH_PX = 3.5;

export interface RenderMarksState {
  readonly visible: boolean;
  readonly activeKinds: ReadonlySet<ChangeKind>;
  readonly comparable?: boolean;
  readonly selectedId: string | null;
  readonly selectedChangeIds?: ReadonlySet<string>;
  readonly historicalMode?: boolean;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export function docRectToViewport(docRect: Rect, scrollX: number, scrollY: number): Rect {
  return {
    x: docRect.x - scrollX,
    y: docRect.y - scrollY,
    width: docRect.width,
    height: docRect.height,
  };
}

export function symbolForKind(kind: ChangeKind): string {
  switch (kind) {
    case 'added':
      return '+';
    case 'removed':
      return '−';
    case 'moved':
      return '→';
    case 'resized':
      return '⤢';
    case 'style-changed':
      return '~';
  }
}

function formatNumber(value: number): string {
  const normalized = Object.is(value, -0) ? 0 : value;
  return Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(1);
}

function formatSigned(value: number): string {
  const formatted = formatNumber(value);
  return value > 0 ? `+${formatted}` : formatted;
}

const BADGE_GAP_PX = 4;
const PADDING_PROPS = new Set(['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']);

function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width + BADGE_GAP_PX &&
    a.x + a.width + BADGE_GAP_PX > b.x &&
    a.y < b.y + b.height + BADGE_GAP_PX &&
    a.y + a.height + BADGE_GAP_PX > b.y
  );
}

function estimateBadgeWidth(label: string): number {
  return Math.min(240, Math.max(58, label.length * 7 + 22));
}

function placeBadgeRect(
  anchor: Rect,
  badgeWidth: number,
  state: RenderMarksState,
  placed: readonly Rect[],
  forceShow: boolean,
): Rect | null {
  const maxX = Math.max(BADGE_PADDING_PX, state.viewportWidth - badgeWidth - BADGE_PADDING_PX);
  const maxY = Math.max(BADGE_PADDING_PX, state.viewportHeight - BADGE_HEIGHT_ESTIMATE_PX - 4);
  const baseX = clamp(anchor.x, BADGE_PADDING_PX, maxX);
  const aboveY = clamp(anchor.y - BADGE_HEIGHT_ESTIMATE_PX - 2, BADGE_PADDING_PX, maxY);
  const insideY = clamp(anchor.y + 4, BADGE_PADDING_PX, maxY);
  const belowY = clamp(anchor.y + anchor.height + 4, BADGE_PADDING_PX, maxY);
  const rightX = clamp(anchor.x + anchor.width - badgeWidth, BADGE_PADDING_PX, maxX);
  const candidates: readonly Rect[] = [
    { x: baseX, y: aboveY, width: badgeWidth, height: BADGE_HEIGHT_ESTIMATE_PX },
    { x: rightX, y: aboveY, width: badgeWidth, height: BADGE_HEIGHT_ESTIMATE_PX },
    { x: baseX, y: belowY, width: badgeWidth, height: BADGE_HEIGHT_ESTIMATE_PX },
    { x: baseX, y: insideY, width: badgeWidth, height: BADGE_HEIGHT_ESTIMATE_PX },
  ];
  for (const candidate of candidates) {
    if (!placed.some((existing) => rectsOverlap(candidate, existing))) {
      return candidate;
    }
  }
  return forceShow ? (candidates[0] ?? null) : null;
}

export function formatChangeBadge(change: Change): string {
  const symbol = symbolForKind(change.kind);
  switch (change.kind) {
    case 'added':
    case 'removed':
      return `${symbol} ${change.tag}`;
    case 'moved':
      return `${symbol} ${formatSigned(change.dx)}, ${formatSigned(change.dy)}`;
    case 'resized':
      return `${symbol} ${formatSigned(change.dw)}×${formatNumber(change.dh)}`;
    case 'style-changed': {
      const first = change.styleDeltas[0];
      if (first === undefined) {
        return `${symbol} ${change.tag}`;
      }
      if (
        change.styleDeltas.length === 4 &&
        change.styleDeltas.every(
          (d) =>
            PADDING_PROPS.has(d.property) && d.before === first.before && d.after === first.after,
        )
      ) {
        return `${symbol} padding ${first.before}→${first.after}`;
      }
      const extra = change.styleDeltas.length > 1 ? ` +${change.styleDeltas.length - 1}` : '';
      return `${symbol} ${first.property}${extra}`;
    }
  }
}

export function filterVisibleChanges(
  changes: readonly Change[],
  activeKinds: ReadonlySet<ChangeKind>,
  comparable: boolean,
): readonly Change[] {
  return changes.filter((change) => {
    if (!activeKinds.has(change.kind)) {
      return false;
    }
    if (change.derivedFromAncestorId !== null) {
      return false;
    }
    if (!comparable && change.kind === 'removed') {
      return false;
    }
    return true;
  });
}

function isChangeSelected(changeId: string, state: RenderMarksState): boolean {
  if (state.selectedChangeIds !== undefined && state.selectedChangeIds.size > 0) {
    return state.selectedChangeIds.has(changeId);
  }
  return state.selectedId !== null && state.selectedId === changeId;
}

function isRectNearViewport(rect: Rect, width: number, height: number): boolean {
  return (
    rect.x + rect.width >= -OFFSCREEN_MARGIN_PX &&
    rect.x <= width + OFFSCREEN_MARGIN_PX &&
    rect.y + rect.height >= -OFFSCREEN_MARGIN_PX &&
    rect.y <= height + OFFSCREEN_MARGIN_PX
  );
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

function createBoxElement(
  doc: Document,
  rect: Rect,
  className: string,
  changeId: string,
): HTMLDivElement {
  const el = doc.createElement('div');
  el.className = className;
  el.dataset.migaChangeId = changeId;
  el.style.left = `${rect.x}px`;
  el.style.top = `${rect.y}px`;
  el.style.width = `${Math.max(rect.width, 2)}px`;
  el.style.height = `${Math.max(rect.height, 2)}px`;
  return el;
}

function isRectInViewport(rect: Rect, viewportWidth: number, viewportHeight: number): boolean {
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return true;
  }
  return (
    rect.x + rect.width > 0 &&
    rect.y + rect.height > 0 &&
    rect.x < viewportWidth &&
    rect.y < viewportHeight
  );
}

function createBadgeElement(
  doc: Document,
  change: Change,
  rect: Rect,
  state: RenderMarksState,
  selected: boolean,
  placedBadges: Rect[],
): HTMLDivElement | null {
  const fullLabel = formatChangeBadge(change);
  const badgeRect = placeBadgeRect(
    rect,
    estimateBadgeWidth(fullLabel),
    state,
    placedBadges,
    selected,
  );
  if (badgeRect === null) {
    return null;
  }
  placedBadges.push(badgeRect);
  const badge = doc.createElement('div');
  const selectedClass = selected ? ' miga-badge-selected' : '';
  badge.className = `miga-badge miga-badge-${change.kind}${selectedClass}`;
  badge.dataset.migaChangeId = change.id;
  const symbol = symbolForKind(change.kind);
  const symSpan = doc.createElement('span');
  symSpan.className = 'miga-badge-sym';
  symSpan.textContent = symbol;
  const textSpan = doc.createElement('span');
  textSpan.className = 'miga-badge-text';
  textSpan.textContent = fullLabel.slice(symbol.length).trimStart();
  badge.append(symSpan, textSpan);
  badge.style.left = `${badgeRect.x}px`;
  badge.style.top = `${badgeRect.y}px`;
  return badge;
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Readonly<Record<string, string>>,
): SVGElementTagNameMap[K] {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, value);
  }
  return el;
}

function buildMoveArrow(
  doc: Document,
  origin: Rect,
  target: Rect,
  selected: boolean,
): SVGGElement | null {
  const ox = origin.x + origin.width / 2;
  const oy = origin.y + origin.height / 2;
  const tx = target.x + target.width / 2;
  const ty = target.y + target.height / 2;
  const dx = tx - ox;
  const dy = ty - oy;
  const distance = Math.hypot(dx, dy);
  if (distance < 4) {
    return null;
  }
  const group = createSvgEl(doc, 'g', {
    class: selected ? 'miga-arrow miga-arrow-selected' : 'miga-arrow',
  });
  const bow = distance > 24 ? Math.min(18, distance * 0.14) : 0;
  const cx = (ox + tx) / 2 - (dy / distance) * bow;
  const cy = (oy + ty) / 2 + (dx / distance) * bow;
  const tangentX = tx - cx;
  const tangentY = ty - cy;
  const tangentLen = Math.hypot(tangentX, tangentY) || 1;
  const ux = tangentX / tangentLen;
  const uy = tangentY / tangentLen;
  const tipBackX = tx - ux * ARROW_HEAD_LENGTH_PX;
  const tipBackY = ty - uy * ARROW_HEAD_LENGTH_PX;
  const px = -uy * ARROW_HEAD_HALF_WIDTH_PX;
  const py = ux * ARROW_HEAD_HALF_WIDTH_PX;
  group.append(
    createSvgEl(doc, 'path', {
      class: 'miga-arrow-line',
      d: `M ${ox} ${oy} Q ${cx} ${cy} ${tipBackX} ${tipBackY}`,
    }),
    createSvgEl(doc, 'circle', {
      class: 'miga-arrow-dot',
      cx: String(ox),
      cy: String(oy),
      r: selected ? '3.5' : '2.75',
    }),
    createSvgEl(doc, 'polygon', {
      class: 'miga-arrow-head',
      points: `${tx},${ty} ${tipBackX + px},${tipBackY + py} ${tipBackX - px},${tipBackY - py}`,
    }),
  );
  return group;
}

function maybeAppendBadge(
  doc: Document,
  layer: HTMLElement,
  change: Change,
  primaryRect: Rect,
  state: RenderMarksState,
  selected: boolean,
  placedBadges: Rect[],
): void {
  if (!isRectInViewport(primaryRect, state.viewportWidth, state.viewportHeight)) {
    return;
  }
  const badge = createBadgeElement(doc, change, primaryRect, state, selected, placedBadges);
  if (badge !== null) {
    layer.append(badge);
  }
}

function renderSingleChange(
  doc: Document,
  layer: HTMLElement,
  svg: SVGSVGElement,
  change: Change,
  comparable: boolean,
  state: RenderMarksState,
  placedBadges: Rect[],
): void {
  const primaryNode = change.kind === 'removed' ? change.before : change.after;
  if (primaryNode === null) {
    return;
  }
  const primaryRect = docRectToViewport(primaryNode.docRect, state.scrollX, state.scrollY);
  const originRect =
    change.kind === 'moved' && comparable && change.before !== null
      ? docRectToViewport(change.before.docRect, state.scrollX, state.scrollY)
      : null;
  const primaryVisible = isRectNearViewport(primaryRect, state.viewportWidth, state.viewportHeight);
  const originVisible =
    originRect !== null &&
    isRectNearViewport(originRect, state.viewportWidth, state.viewportHeight);
  if (!primaryVisible && !originVisible) {
    return;
  }
  const selected = isChangeSelected(change.id, state);
  if (originRect !== null) {
    const originClass = selected
      ? 'miga-box miga-box-origin miga-box-origin-selected'
      : 'miga-box miga-box-origin';
    layer.append(createBoxElement(doc, originRect, originClass, change.id));
    const arrow = buildMoveArrow(doc, originRect, primaryRect, selected);
    if (arrow !== null) {
      svg.append(arrow);
    }
  }
  const boxClass = selected
    ? `miga-box miga-box-${change.kind} miga-box-selected`
    : `miga-box miga-box-${change.kind}`;
  layer.append(createBoxElement(doc, primaryRect, boxClass, change.id));
  maybeAppendBadge(doc, layer, change, primaryRect, state, selected, placedBadges);
}

export function renderMarksLayer(
  layer: HTMLElement,
  svg: SVGSVGElement,
  diff: Diff,
  state: RenderMarksState,
): void {
  layer.replaceChildren();
  svg.replaceChildren();
  if (!state.visible || state.historicalMode === true) {
    layer.hidden = true;
    svg.style.display = 'none';
    return;
  }
  layer.hidden = false;
  svg.style.display = '';
  svg.setAttribute('viewBox', `0 0 ${state.viewportWidth} ${state.viewportHeight}`);
  const comparable = state.comparable ?? diff.comparable;
  const visibleChanges = filterVisibleChanges(diff.changes, state.activeKinds, comparable);
  const hasSelection = visibleChanges.some((change) => isChangeSelected(change.id, state));
  layer.classList.toggle('miga-marks-has-selection', hasSelection);
  svg.classList.toggle('miga-arrows-has-selection', hasSelection);
  const doc = layer.ownerDocument;
  const ordered = hasSelection
    ? [
        ...visibleChanges.filter((item) => isChangeSelected(item.id, state)),
        ...visibleChanges.filter((item) => !isChangeSelected(item.id, state)),
      ]
    : visibleChanges;
  const placedBadges: Rect[] = [];
  for (const change of ordered) {
    renderSingleChange(doc, layer, svg, change, comparable, state, placedBadges);
  }
}
