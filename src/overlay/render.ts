// Pure geometry transforms and safe Shadow DOM mark/SVG arrow renderer.
import {
  type ElementDiffGroup,
  formatStyleRows,
  type GroupedDiff,
  groupDiffForReview,
  type StyleDisplayRow,
} from '../core/group';
import type { ChangeKind, Diff, NodeRecord, Rect } from '../core/types';

const SVG_NS = 'http://www.w3.org/2000/svg';
// Wide offscreen margin lets GPU translate3d handle full-screen scrolls with zero DOM rebuilds.
const OFFSCREEN_MARGIN_PX = 640;
const BADGE_PADDING_PX = 8;
const BADGE_HEIGHT_PX = 24;
const PIP_SIZE_PX = 18;
const BADGE_GAP_PX = 4;
const MAX_AMBIENT_ARROWS = 3;
const ARROW_HEAD_LENGTH_PX = 7;
const ARROW_HEAD_HALF_WIDTH_PX = 3.5;

export interface RenderMarksState {
  readonly visible: boolean;
  readonly activeKinds: ReadonlySet<ChangeKind>;
  readonly comparable?: boolean;
  readonly grouped?: GroupedDiff | null;
  readonly selectedId: string | null;
  readonly selectedGroupIds?: ReadonlySet<string>;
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

function moveDirectionSymbol(dx: number, dy: number): string {
  if (Math.abs(dy) >= Math.abs(dx) && dy !== 0) {
    return dy > 0 ? '↓' : '↑';
  }
  return dx < 0 ? '←' : '→';
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(1);
}

function formatSignedPx(value: number): string {
  const formatted = formatNumber(value);
  return value > 0 ? `+${formatted}px` : `${formatted}px`;
}

function formatMoveClause(dx: number, dy: number): string {
  const parts: string[] = [];
  if (dx !== 0) {
    parts.push(`${dx > 0 ? '→' : '←'} ${formatNumber(Math.abs(dx))}px`);
  }
  if (dy !== 0) {
    parts.push(`${dy > 0 ? '↓' : '↑'} ${formatNumber(Math.abs(dy))}px`);
  }
  return parts.join(', ');
}

function formatResizeClause(dw: number, dh: number): string {
  if (dw !== 0 && dh === 0) {
    return `Width ${formatSignedPx(dw)}`;
  }
  if (dh !== 0 && dw === 0) {
    return `Height ${formatSignedPx(dh)}`;
  }
  return `${formatSignedPx(dw)}×${formatNumber(dh)}px`;
}

const MAX_BADGE_VALUES = 24;

// Colors and long values (shadows, gradients) only read well in the panel.
function formatStyleClause(row: StyleDisplayRow): string {
  const values = `${row.before}→${row.after}`;
  return row.isColor || values.length > MAX_BADGE_VALUES ? row.label : `${row.label} ${values}`;
}

export function formatGroupBadge(group: ElementDiffGroup): string {
  if (group.primaryKind === 'added' || group.primaryKind === 'removed') {
    return `${symbolForKind(group.primaryKind)} ${group.label}`;
  }
  const clauses: string[] = [];
  for (const row of formatStyleRows(group.styleDeltas)) {
    clauses.push(formatStyleClause(row));
    if (clauses.length >= 2) {
      break;
    }
  }
  if (clauses.length < 2 && (group.dx !== 0 || group.dy !== 0)) {
    clauses.push(formatMoveClause(group.dx, group.dy));
  }
  if (clauses.length < 2 && (group.dw !== 0 || group.dh !== 0)) {
    clauses.push(formatResizeClause(group.dw, group.dh));
  }
  if (clauses.length === 0) {
    return `${symbolForKind(group.primaryKind)} ${group.label}`;
  }
  const joined = clauses.join(' · ');
  if (group.primaryKind === 'moved') {
    return joined;
  }
  return `${symbolForKind(group.primaryKind)} ${joined}`;
}

function primaryNodeOf(group: ElementDiffGroup): NodeRecord | null {
  return group.primaryKind === 'removed' ? group.before : (group.after ?? group.before);
}

function groupMatchesActive(
  group: ElementDiffGroup,
  activeKinds: ReadonlySet<ChangeKind>,
  comparable: boolean,
): boolean {
  if (!comparable && group.primaryKind === 'removed') {
    return false;
  }
  return group.kinds.some((kind) => activeKinds.has(kind));
}

function isHeightWrapperEcho(
  group: ElementDiffGroup,
  ancestorNodeIds: ReadonlySet<string>,
): boolean {
  if (group.kinds.length !== 1 || group.kinds[0] !== 'resized' || group.dw !== 0) {
    return false;
  }
  const node = primaryNodeOf(group);
  return node !== null && ancestorNodeIds.has(node.id);
}

function isGeometryOnly(group: ElementDiffGroup): boolean {
  if (group.styleDeltas.length > 0) {
    return false;
  }
  return group.kinds.every((kind) => kind === 'moved' || kind === 'resized');
}

function hasSurvivingAncestor(
  group: ElementDiffGroup,
  survivingNodeIds: ReadonlySet<string>,
  parentByNodeId: ReadonlyMap<string, string | null>,
): boolean {
  let cursor = primaryNodeOf(group)?.parentId ?? null;
  let guard = 0;
  while (cursor !== null && guard < 32) {
    if (survivingNodeIds.has(cursor)) {
      return true;
    }
    cursor = parentByNodeId.get(cursor) ?? null;
    guard += 1;
  }
  return false;
}

function isPositionOnlyMove(group: ElementDiffGroup): boolean {
  return group.kinds.length === 1 && group.kinds[0] === 'moved';
}

function isSiblingFlowShift(
  group: ElementDiffGroup,
  candidates: readonly ElementDiffGroup[],
  mutatedParents: ReadonlySet<string>,
): boolean {
  if (!isPositionOnlyMove(group)) {
    return false;
  }
  const node = primaryNodeOf(group);
  if (node === null || node.parentId === null || !mutatedParents.has(node.parentId)) {
    return false;
  }
  let matchingMovedPeers = 0;
  for (const peer of candidates) {
    const peerNode = primaryNodeOf(peer);
    if (peerNode?.parentId !== node.parentId) {
      continue;
    }
    if (
      isPositionOnlyMove(peer) &&
      Math.abs(peer.dx - group.dx) <= 1 &&
      Math.abs(peer.dy - group.dy) <= 1
    ) {
      matchingMovedPeers += 1;
    }
    if (
      group.dx === 0 &&
      peer.id !== group.id &&
      peerNode.siblingIndex < node.siblingIndex &&
      (peer.kinds.includes('added') ||
        peer.kinds.includes('removed') ||
        (peer.kinds.includes('resized') && Math.abs(peer.dh - group.dy) <= 2))
    ) {
      return true;
    }
  }
  return matchingMovedPeers >= 2;
}

function buildParentMap(groups: readonly ElementDiffGroup[]): Map<string, string | null> {
  const parentByNodeId = new Map<string, string | null>();
  for (const group of groups) {
    const node = primaryNodeOf(group);
    if (node !== null) {
      parentByNodeId.set(node.id, node.parentId);
    }
  }
  return parentByNodeId;
}

function collectAncestorNodeIds(
  groups: readonly ElementDiffGroup[],
  parentByNodeId: ReadonlyMap<string, string | null>,
): Set<string> {
  const ancestorNodeIds = new Set<string>();
  for (const group of groups) {
    let cursor = primaryNodeOf(group)?.parentId ?? null;
    for (let depth = 0; cursor !== null && depth < 32; depth += 1) {
      ancestorNodeIds.add(cursor);
      cursor = parentByNodeId.get(cursor) ?? null;
    }
  }
  return ancestorNodeIds;
}

function collectMutatedParents(groups: readonly ElementDiffGroup[]): Set<string> {
  const mutatedParents = new Set<string>();
  for (const group of groups) {
    const parentId = primaryNodeOf(group)?.parentId ?? null;
    const changesLayout =
      group.kinds.includes('added') ||
      group.kinds.includes('removed') ||
      group.kinds.includes('resized');
    if (parentId !== null && changesLayout) {
      mutatedParents.add(parentId);
    }
  }
  return mutatedParents;
}

export function selectCanvasGroups(
  grouped: GroupedDiff,
  activeKinds: ReadonlySet<ChangeKind>,
  comparable: boolean,
  selectedGroupIds: ReadonlySet<string>,
): readonly ElementDiffGroup[] {
  const allGroups = [
    ...grouped.primary,
    ...grouped.uniformShifts.flatMap((cluster) => cluster.items),
  ];
  const matchingAll = allGroups.filter((g) => groupMatchesActive(g, activeKinds, comparable));
  const matchingPrimary = grouped.primary.filter((g) =>
    groupMatchesActive(g, activeKinds, comparable),
  );
  const parentByNodeId = buildParentMap(allGroups);
  const ancestorNodeIds = collectAncestorNodeIds(matchingAll, parentByNodeId);
  const nonWrappers = matchingPrimary.filter((g) => !isHeightWrapperEcho(g, ancestorNodeIds));
  const nonWrapperIds = new Set(
    nonWrappers.map((g) => primaryNodeOf(g)?.id).filter((id): id is string => id !== undefined),
  );
  const withoutNestedReflow = nonWrappers.filter(
    (g) => !(isGeometryOnly(g) && hasSurvivingAncestor(g, nonWrapperIds, parentByNodeId)),
  );
  const mutatedParents = collectMutatedParents(withoutNestedReflow);
  const rootCause = withoutNestedReflow.filter(
    (g) => !isSiblingFlowShift(g, withoutNestedReflow, mutatedParents),
  );

  const base =
    rootCause.length > 0 ? rootCause : nonWrappers.length > 0 ? nonWrappers : matchingAll;
  if (selectedGroupIds.size === 0) {
    return base;
  }
  const seen = new Set(base.map((g) => g.id));
  const extra = matchingAll.filter((g) => selectedGroupIds.has(g.id) && !seen.has(g.id));
  return [...extra, ...base];
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width + BADGE_GAP_PX &&
    a.x + a.width + BADGE_GAP_PX > b.x &&
    a.y < b.y + b.height + BADGE_GAP_PX &&
    a.y + a.height + BADGE_GAP_PX > b.y
  );
}

function estimateBadgeWidth(label: string): number {
  return Math.min(260, Math.max(64, label.length * 7 + 22));
}

function placeFullBadgeRect(
  anchor: Rect,
  badgeWidth: number,
  state: RenderMarksState,
  placed: readonly Rect[],
  preferBelow: boolean,
): Rect | null {
  const maxX = Math.max(BADGE_PADDING_PX, state.viewportWidth - badgeWidth - BADGE_PADDING_PX);
  const maxY = Math.max(BADGE_PADDING_PX, state.viewportHeight - BADGE_HEIGHT_PX - 4);
  const rightX = clamp(anchor.x + anchor.width - badgeWidth, BADGE_PADDING_PX, maxX);
  const leftX = clamp(anchor.x, BADGE_PADDING_PX, maxX);
  const aboveY = clamp(anchor.y - BADGE_HEIGHT_PX - 4, BADGE_PADDING_PX, maxY);
  const belowY = clamp(anchor.y + anchor.height + 4, BADGE_PADDING_PX, maxY);
  const insideY = clamp(anchor.y + 4, BADGE_PADDING_PX, maxY);
  const firstY = preferBelow ? belowY : aboveY;
  const secondY = preferBelow ? aboveY : belowY;
  const candidates: readonly Rect[] = [
    { x: rightX, y: firstY, width: badgeWidth, height: BADGE_HEIGHT_PX },
    { x: leftX, y: firstY, width: badgeWidth, height: BADGE_HEIGHT_PX },
    { x: rightX, y: secondY, width: badgeWidth, height: BADGE_HEIGHT_PX },
    { x: leftX, y: secondY, width: badgeWidth, height: BADGE_HEIGHT_PX },
    { x: rightX, y: insideY, width: badgeWidth, height: BADGE_HEIGHT_PX },
  ];
  for (const candidate of candidates) {
    if (!placed.some((existing) => rectsOverlap(candidate, existing))) {
      return candidate;
    }
  }
  return candidates[0] ?? null;
}

function placePipRect(anchor: Rect, state: RenderMarksState, placed: readonly Rect[]): Rect | null {
  const maxX = Math.max(BADGE_PADDING_PX, state.viewportWidth - PIP_SIZE_PX - BADGE_PADDING_PX);
  const maxY = Math.max(BADGE_PADDING_PX, state.viewportHeight - PIP_SIZE_PX - 4);
  const x = clamp(anchor.x + anchor.width - PIP_SIZE_PX + 4, BADGE_PADDING_PX, maxX);
  const y = clamp(anchor.y - Math.round(PIP_SIZE_PX / 2), BADGE_PADDING_PX, maxY);
  const candidate: Rect = { x, y, width: PIP_SIZE_PX, height: PIP_SIZE_PX };
  if (!placed.some((existing) => rectsOverlap(candidate, existing))) {
    return candidate;
  }
  const shifted: Rect = {
    x: clamp(x - PIP_SIZE_PX - BADGE_GAP_PX, BADGE_PADDING_PX, maxX),
    y,
    width: PIP_SIZE_PX,
    height: PIP_SIZE_PX,
  };
  return placed.some((existing) => rectsOverlap(shifted, existing)) ? null : shifted;
}

function isRectNearViewport(rect: Rect, width: number, height: number): boolean {
  return (
    rect.x + rect.width >= -OFFSCREEN_MARGIN_PX &&
    rect.x <= width + OFFSCREEN_MARGIN_PX &&
    rect.y + rect.height >= -OFFSCREEN_MARGIN_PX &&
    rect.y <= height + OFFSCREEN_MARGIN_PX
  );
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

function createBoxElement(
  doc: Document,
  rect: Rect,
  className: string,
  group: ElementDiffGroup,
): HTMLDivElement {
  const el = doc.createElement('div');
  el.className = className;
  el.dataset.migaGroupId = group.id;
  if (group.changeIds[0] !== undefined) {
    el.dataset.migaChangeId = group.changeIds[0];
  }
  el.style.left = `${rect.x}px`;
  el.style.top = `${rect.y}px`;
  el.style.width = `${Math.max(rect.width, 2)}px`;
  el.style.height = `${Math.max(rect.height, 2)}px`;
  return el;
}

function createBadgeElement(
  doc: Document,
  group: ElementDiffGroup,
  rect: Rect,
  state: RenderMarksState,
  selected: boolean,
  preferBelow: boolean,
  placedBadges: Rect[],
): HTMLDivElement | null {
  const sym =
    group.primaryKind === 'moved'
      ? moveDirectionSymbol(group.dx, group.dy)
      : symbolForKind(group.primaryKind);

  if (!selected) {
    const pipRect = placePipRect(rect, state, placedBadges);
    if (pipRect === null) {
      return null;
    }
    placedBadges.push(pipRect);
    const pip = doc.createElement('div');
    pip.className = `miga-badge miga-badge-pip miga-badge-${group.primaryKind}`;
    pip.dataset.migaGroupId = group.id;
    const symSpan = doc.createElement('span');
    symSpan.className = 'miga-badge-sym';
    symSpan.textContent = sym;
    pip.append(symSpan);
    pip.style.left = `${pipRect.x}px`;
    pip.style.top = `${pipRect.y}px`;
    return pip;
  }

  const fullLabel = formatGroupBadge(group);
  const badgeRect = placeFullBadgeRect(
    rect,
    estimateBadgeWidth(fullLabel),
    state,
    placedBadges,
    preferBelow,
  );
  if (badgeRect === null) {
    return null;
  }
  placedBadges.push(badgeRect);
  const badge = doc.createElement('div');
  badge.className = `miga-badge miga-badge-${group.primaryKind} miga-badge-selected`;
  badge.dataset.migaGroupId = group.id;
  if (group.changeIds[0] !== undefined) {
    badge.dataset.migaChangeId = group.changeIds[0];
  }
  const symSpan = doc.createElement('span');
  symSpan.className = 'miga-badge-sym';
  symSpan.textContent = sym;
  const textSpan = doc.createElement('span');
  textSpan.className = 'miga-badge-text';
  textSpan.textContent = fullLabel.startsWith(sym)
    ? fullLabel.slice(sym.length).trimStart()
    : fullLabel;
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
  const arrowGroup = createSvgEl(doc, 'g', {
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
  arrowGroup.append(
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
  return arrowGroup;
}

function resolveSelectedGroupIds(
  grouped: GroupedDiff,
  state: RenderMarksState,
): ReadonlySet<string> {
  if (state.selectedGroupIds !== undefined && state.selectedGroupIds.size > 0) {
    return state.selectedGroupIds;
  }
  const changeIds = state.selectedChangeIds;
  const singleId = state.selectedId;
  if ((changeIds === undefined || changeIds.size === 0) && singleId === null) {
    return new Set();
  }
  const all = [...grouped.primary, ...grouped.uniformShifts.flatMap((c) => c.items)];
  const matched = all.filter((g) =>
    changeIds !== undefined && changeIds.size > 0
      ? g.changeIds.some((cid) => changeIds.has(cid))
      : g.id === singleId || (singleId !== null && g.changeIds.includes(singleId)),
  );
  return new Set(matched.map((g) => g.id));
}

function appendOriginAndArrow(
  doc: Document,
  layer: HTMLElement,
  svg: SVGSVGElement,
  group: ElementDiffGroup,
  originRect: Rect,
  primaryRect: Rect,
  selected: boolean,
): void {
  const originClass = selected
    ? 'miga-box miga-box-origin miga-box-origin-selected'
    : 'miga-box miga-box-origin';
  layer.append(createBoxElement(doc, originRect, originClass, group));
  const arrow = buildMoveArrow(doc, originRect, primaryRect, selected);
  if (arrow !== null) {
    svg.append(arrow);
  }
}

function renderSingleGroup(
  doc: Document,
  layer: HTMLElement,
  svg: SVGSVGElement,
  group: ElementDiffGroup,
  comparable: boolean,
  selected: boolean,
  showArrow: boolean,
  state: RenderMarksState,
  placedBadges: Rect[],
): void {
  const primaryNode = primaryNodeOf(group);
  if (primaryNode === null) {
    return;
  }
  const primaryRect = docRectToViewport(primaryNode.docRect, state.scrollX, state.scrollY);
  const originRect =
    showArrow && comparable && group.before !== null
      ? docRectToViewport(group.before.docRect, state.scrollX, state.scrollY)
      : null;
  const visible =
    isRectNearViewport(primaryRect, state.viewportWidth, state.viewportHeight) ||
    (originRect !== null &&
      isRectNearViewport(originRect, state.viewportWidth, state.viewportHeight));
  if (!visible) {
    return;
  }
  if (originRect !== null) {
    appendOriginAndArrow(doc, layer, svg, group, originRect, primaryRect, selected);
  }
  const boxClass = selected
    ? `miga-box miga-box-${group.primaryKind} miga-box-selected`
    : `miga-box miga-box-${group.primaryKind}`;
  layer.append(createBoxElement(doc, primaryRect, boxClass, group));
  if (isRectInViewport(primaryRect, state.viewportWidth, state.viewportHeight)) {
    const preferBelow = originRect !== null && originRect.y < primaryRect.y;
    const badge = createBadgeElement(
      doc,
      group,
      primaryRect,
      state,
      selected,
      preferBelow,
      placedBadges,
    );
    if (badge !== null) {
      layer.append(badge);
    }
  }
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
  const grouped = state.grouped ?? groupDiffForReview(diff);
  const selectedGroupIds = resolveSelectedGroupIds(grouped, state);
  const canvasGroups = selectCanvasGroups(grouped, state.activeKinds, comparable, selectedGroupIds);
  const hasSelection = canvasGroups.some((g) => selectedGroupIds.has(g.id));
  layer.classList.toggle('miga-marks-has-selection', hasSelection);
  svg.classList.toggle('miga-arrows-has-selection', hasSelection);
  const doc = layer.ownerDocument;
  const ordered = hasSelection
    ? [
        ...canvasGroups.filter((g) => selectedGroupIds.has(g.id)),
        ...canvasGroups.filter((g) => !selectedGroupIds.has(g.id)),
      ]
    : canvasGroups;
  const placedBadges: Rect[] = [];
  let ambientArrows = 0;
  for (const group of ordered) {
    const selected = selectedGroupIds.has(group.id);
    const canMove = group.kinds.includes('moved') && group.before !== null;
    const allowAmbient =
      !hasSelection && group.primaryKind === 'moved' && ambientArrows < MAX_AMBIENT_ARROWS;
    const showArrow = canMove && (selected || allowAmbient);
    if (showArrow && !selected) {
      ambientArrows += 1;
    }
    renderSingleGroup(doc, layer, svg, group, comparable, selected, showArrow, state, placedBadges);
  }
}
