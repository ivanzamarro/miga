// Pure element-grouped diff projection and observable uniform-shift folding.
import type {
  Change,
  ChangeKind,
  Diff,
  MatchConfidence,
  NodeRecord,
  StyleDelta,
  StyleProp,
  WhitelistedStyleProp,
} from './types';

export interface ElementDiffGroup {
  readonly id: string;
  readonly label: string;
  readonly selector: string;
  readonly tag: string;
  readonly primaryKind: ChangeKind;
  readonly kinds: readonly ChangeKind[];
  readonly changeIds: readonly string[];
  readonly confidence: MatchConfidence | 'none';
  readonly ambiguous: boolean;
  readonly before: NodeRecord | null;
  readonly after: NodeRecord | null;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
  readonly styleDeltas: readonly StyleDelta[];
  readonly summaryChips: readonly string[];
}

export interface UniformShiftCluster {
  readonly id: string;
  readonly dx: number;
  readonly dy: number;
  readonly label: string;
  readonly items: readonly ElementDiffGroup[];
}

export interface GroupedDiff {
  readonly primary: readonly ElementDiffGroup[];
  readonly uniformShifts: readonly UniformShiftCluster[];
  readonly totalElements: number;
}

export interface GroupDiffOptions {
  readonly shiftTolerancePx?: number;
  readonly minUniformClusterSize?: number;
}

const REDACTED = '[redacted]';
const DEFAULT_SHIFT_TOLERANCE_PX = 1;
const DEFAULT_MIN_CLUSTER_SIZE = 3;

const PRIMARY_KIND_PRIORITY: Readonly<Record<ChangeKind, number>> = {
  added: 0,
  removed: 1,
  'style-changed': 2,
  resized: 3,
  moved: 4,
};

const SORT_KIND_ORDER: Readonly<Record<ChangeKind, number>> = {
  removed: 0,
  added: 1,
  'style-changed': 2,
  resized: 3,
  moved: 4,
};

interface GroupBucket {
  readonly selector: string;
  readonly tag: string;
  readonly kinds: Set<ChangeKind>;
  readonly changeIds: string[];
  confidence: MatchConfidence | 'none';
  ambiguous: boolean;
  before: NodeRecord | null;
  after: NodeRecord | null;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  readonly styleDeltas: StyleDelta[];
}

function isReadableToken(value: string | null): value is string {
  return value !== null && value.length > 0 && value !== REDACTED;
}

function pickReadableClass(classes: readonly string[]): string | null {
  let fallback: string | null = null;
  for (const name of classes) {
    if (!isReadableToken(name)) {
      continue;
    }
    if (!/[:[\]]/.test(name)) {
      return name;
    }
    if (fallback === null) {
      fallback = name;
    }
  }
  return fallback;
}

function buildBaseLabel(node: NodeRecord | null, tag: string): string {
  if (node !== null) {
    if (isReadableToken(node.migaKey)) {
      return node.migaKey;
    }
    if (isReadableToken(node.domId)) {
      return `#${node.domId}`;
    }
    const readableClass = pickReadableClass(node.classes);
    if (readableClass !== null) {
      return `${tag}.${readableClass}`;
    }
    if (isReadableToken(node.role)) {
      return `${tag}[${node.role}]`;
    }
  }
  return tag;
}

function cleanParentSegment(segment: string): string {
  const keyMatch = /^\[data-miga-key="([^"]+)"\]$/.exec(segment);
  if (keyMatch?.[1] !== undefined) {
    return keyMatch[1];
  }
  return segment;
}

function extractParentHint(selector: string, node: NodeRecord | null): string | null {
  const selectorParts = selector.split(' > ');
  if (selectorParts.length >= 2) {
    const parent = selectorParts[selectorParts.length - 2];
    if (parent !== undefined && parent.length > 0 && parent !== REDACTED) {
      return cleanParentSegment(parent);
    }
  }
  if (node === null) {
    return null;
  }
  const pathMatch = /^path=([^|]+)/.exec(node.structuralSignature);
  const pathParts = pathMatch?.[1]?.split('>') ?? [];
  if (pathParts.length >= 2) {
    const parentTag = pathParts[pathParts.length - 2];
    if (parentTag !== undefined && parentTag.length > 0) {
      return parentTag;
    }
  }
  return null;
}

function buildStableBaseId(node: NodeRecord | null, selector: string, tag: string): string {
  if (node !== null) {
    if (isReadableToken(node.migaKey)) {
      return `key:${node.migaKey}`;
    }
    if (isReadableToken(node.domId)) {
      return `id:${node.domId}`;
    }
  }
  return selector.length > 0 ? `sel:${selector}` : `tag:${tag}`;
}

function formatSigned(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

function formatShiftVector(dx: number, dy: number): string {
  const parts: string[] = [];
  if (dx !== 0) {
    parts.push(dx > 0 ? `→ ${dx}px` : `← ${Math.abs(dx)}px`);
  }
  if (dy !== 0) {
    parts.push(dy > 0 ? `↓ ${dy}px` : `↑ ${Math.abs(dy)}px`);
  }
  return parts.join(', ');
}

export interface StyleDisplayRow {
  readonly label: string;
  readonly before: string;
  readonly after: string;
  readonly isColor: boolean;
}

function collectBoxStyleRows(
  byProp: ReadonlyMap<StyleProp, StyleDelta>,
  props: readonly [
    WhitelistedStyleProp,
    WhitelistedStyleProp,
    WhitelistedStyleProp,
    WhitelistedStyleProp,
  ],
  title: 'Padding' | 'Margin',
): StyleDisplayRow[] {
  const top = byProp.get(props[0]);
  const right = byProp.get(props[1]);
  const bottom = byProp.get(props[2]);
  const left = byProp.get(props[3]);
  if (
    top !== undefined &&
    right !== undefined &&
    bottom !== undefined &&
    left !== undefined &&
    top.before === right.before &&
    top.before === bottom.before &&
    top.before === left.before &&
    top.after === right.after &&
    top.after === bottom.after &&
    top.after === left.after
  ) {
    return [{ label: title, before: top.before, after: top.after, isColor: false }];
  }
  const rows: StyleDisplayRow[] = [];
  const sides: readonly [string, StyleDelta | undefined][] = [
    ['top', top],
    ['right', right],
    ['bottom', bottom],
    ['left', left],
  ];
  for (const [side, delta] of sides) {
    if (delta !== undefined) {
      rows.push({
        label: `${title} ${side}`,
        before: delta.before,
        after: delta.after,
        isColor: false,
      });
    }
  }
  return rows;
}

const STYLE_LABELS: Readonly<Record<string, string>> = {
  backgroundColor: 'background',
  borderRadius: 'radius',
  textDecorationLine: 'text decoration',
  zIndex: 'z-index',
};

function labelStyle(property: StyleProp): string {
  const name = property.replace(/^::\w+ /, '');
  const words =
    STYLE_LABELS[name] ?? name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
  return name === property
    ? words.charAt(0).toUpperCase() + words.slice(1)
    : property.replace(name, words);
}

export function formatStyleRows(styleDeltas: readonly StyleDelta[]): StyleDisplayRow[] {
  if (styleDeltas.length === 0) {
    return [];
  }
  const byProp = new Map<StyleProp, StyleDelta>();
  for (const delta of styleDeltas) {
    byProp.set(delta.property, delta);
  }
  const rows: StyleDisplayRow[] = [
    ...collectBoxStyleRows(
      byProp,
      ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
      'Padding',
    ),
    ...collectBoxStyleRows(
      byProp,
      ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'],
      'Margin',
    ),
  ];
  for (const { property, before, after } of byProp.values()) {
    if (!/^(?:padding|margin)/.test(property)) {
      rows.push({
        label: labelStyle(property),
        before,
        after,
        isColor: /(?:^|\s)(?:color|backgroundColor|fill|stroke)$/.test(property),
      });
    }
  }
  return rows;
}

function formatStyleChips(styleDeltas: readonly StyleDelta[]): string[] {
  return formatStyleRows(styleDeltas).map((row) => `${row.label} ${row.before} → ${row.after}`);
}

function formatResizeChip(dw: number, dh: number): string | null {
  if (dw !== 0 && dh !== 0) {
    const hPart = dw > 0 && dh > 0 ? `${dh}` : formatSigned(dh);
    return `Size ${formatSigned(dw)}×${hPart}px`;
  }
  if (dw !== 0) {
    return `Width ${formatSigned(dw)}px`;
  }
  if (dh !== 0) {
    return `Height ${formatSigned(dh)}px`;
  }
  return null;
}

function buildSummaryChips(bucket: GroupBucket, primaryKind: ChangeKind): readonly string[] {
  const node = bucket.after ?? bucket.before;
  const noun = node !== null && isReadableToken(node.role) ? node.role : bucket.tag;
  if (primaryKind === 'added') {
    return [`Added ${noun}`];
  }
  if (primaryKind === 'removed') {
    return [`Removed ${noun}`];
  }
  const chips = formatStyleChips(bucket.styleDeltas);
  const resizeChip = formatResizeChip(bucket.dw, bucket.dh);
  if (resizeChip !== null) {
    chips.push(resizeChip);
  }
  const moveVector = formatShiftVector(bucket.dx, bucket.dy);
  if (moveVector.length > 0) {
    chips.push(`Moved ${moveVector}`);
  }
  return chips;
}

function bucketKeyForChange(change: Change): string {
  if (change.after !== null) {
    return `after:${change.after.id}`;
  }
  if (change.before !== null) {
    return `before:${change.before.id}`;
  }
  return `change:${change.id}`;
}

function createBucket(change: Change): GroupBucket {
  return {
    selector: change.selector,
    tag: change.tag,
    kinds: new Set<ChangeKind>(),
    changeIds: [],
    confidence: change.confidence,
    ambiguous: change.ambiguous,
    before: change.before,
    after: change.after,
    dx: 0,
    dy: 0,
    dw: 0,
    dh: 0,
    styleDeltas: [],
  };
}

function applyChangeToBucket(bucket: GroupBucket, change: Change): void {
  bucket.kinds.add(change.kind);
  bucket.changeIds.push(change.id);
  bucket.ambiguous = bucket.ambiguous || change.ambiguous;
  if (bucket.confidence === 'none' && change.confidence !== 'none') {
    bucket.confidence = change.confidence;
  }
  if (bucket.before === null && change.before !== null) {
    bucket.before = change.before;
  }
  if (bucket.after === null && change.after !== null) {
    bucket.after = change.after;
  }
  if (change.kind === 'moved') {
    bucket.dx = change.dx;
    bucket.dy = change.dy;
  } else if (change.kind === 'resized') {
    bucket.dw = change.dw;
    bucket.dh = change.dh;
  } else if (change.kind === 'style-changed') {
    bucket.styleDeltas.push(...change.styleDeltas);
  }
}

function collectBuckets(changes: readonly Change[]): GroupBucket[] {
  const buckets = new Map<string, GroupBucket>();
  for (const change of changes) {
    if (change.derivedFromAncestorId !== null) {
      continue;
    }
    const key = bucketKeyForChange(change);
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = createBucket(change);
      buckets.set(key, bucket);
    }
    applyChangeToBucket(bucket, change);
  }
  return [...buckets.values()];
}

function finalizeGroups(buckets: readonly GroupBucket[]): ElementDiffGroup[] {
  const baseLabelCounts = new Map<string, number>();
  const baseLabels = buckets.map((bucket) => {
    const label = buildBaseLabel(bucket.after ?? bucket.before, bucket.tag);
    baseLabelCounts.set(label, (baseLabelCounts.get(label) ?? 0) + 1);
    return label;
  });

  const seenIds = new Map<string, number>();
  return buckets.map((bucket, idx) => {
    const node = bucket.after ?? bucket.before;
    const kinds = [...bucket.kinds].sort(
      (a, b) => PRIMARY_KIND_PRIORITY[a] - PRIMARY_KIND_PRIORITY[b],
    );
    const primaryKind = kinds[0] ?? 'moved';
    const baseLabel = baseLabels[idx] ?? bucket.tag;
    const hasCollision = (baseLabelCounts.get(baseLabel) ?? 0) > 1;
    const parentHint = hasCollision ? extractParentHint(bucket.selector, node) : null;
    const label = parentHint !== null ? `${baseLabel} in ${parentHint}` : baseLabel;

    const baseId = buildStableBaseId(node, bucket.selector, bucket.tag);
    const idCount = seenIds.get(baseId) ?? 0;
    seenIds.set(baseId, idCount + 1);
    const id = idCount === 0 ? baseId : `${baseId}#${idCount + 1}`;

    return {
      id,
      label,
      selector: bucket.selector,
      tag: bucket.tag,
      primaryKind,
      kinds,
      changeIds: bucket.changeIds,
      confidence: bucket.confidence,
      ambiguous: bucket.ambiguous,
      before: bucket.before,
      after: bucket.after,
      dx: bucket.dx,
      dy: bucket.dy,
      dw: bucket.dw,
      dh: bucket.dh,
      styleDeltas: bucket.styleDeltas,
      summaryChips: buildSummaryChips(bucket, primaryKind),
    };
  });
}

function foldUniformShifts(
  groups: readonly ElementDiffGroup[],
  tolerancePx: number,
  minClusterSize: number,
): {
  readonly primary: ElementDiffGroup[];
  readonly uniformShifts: UniformShiftCluster[];
} {
  const primary: ElementDiffGroup[] = [];
  const moveClusters: { dx: number; dy: number; items: ElementDiffGroup[] }[] = [];

  for (const group of groups) {
    const isPositionOnly = group.kinds.length === 1 && group.kinds[0] === 'moved';
    if (!isPositionOnly) {
      primary.push(group);
      continue;
    }
    const existing = moveClusters.find(
      (cluster) =>
        Math.abs(group.dx - cluster.dx) <= tolerancePx &&
        Math.abs(group.dy - cluster.dy) <= tolerancePx,
    );
    if (existing !== undefined) {
      existing.items.push(group);
    } else {
      moveClusters.push({ dx: group.dx, dy: group.dy, items: [group] });
    }
  }

  const uniformShifts: UniformShiftCluster[] = [];
  for (const cluster of moveClusters) {
    if (cluster.items.length < minClusterSize) {
      primary.push(...cluster.items);
      continue;
    }
    const vector = formatShiftVector(cluster.dx, cluster.dy);
    uniformShifts.push({
      id: `shift:${cluster.dx},${cluster.dy}`,
      dx: cluster.dx,
      dy: cluster.dy,
      label: `${cluster.items.length} elements shifted ${vector}`,
      items: cluster.items,
    });
  }

  primary.sort((a, b) => SORT_KIND_ORDER[a.primaryKind] - SORT_KIND_ORDER[b.primaryKind]);
  uniformShifts.sort((a, b) => b.items.length - a.items.length || a.dy - b.dy || a.dx - b.dx);
  return { primary, uniformShifts };
}

export function groupDiffForReview(diff: Diff, options?: GroupDiffOptions): GroupedDiff {
  const shiftTolerancePx = Math.max(0, options?.shiftTolerancePx ?? DEFAULT_SHIFT_TOLERANCE_PX);
  const minClusterSize = Math.max(2, options?.minUniformClusterSize ?? DEFAULT_MIN_CLUSTER_SIZE);
  const buckets = collectBuckets(diff.changes);
  const groups = finalizeGroups(buckets);
  const { primary, uniformShifts } = foldUniformShifts(groups, shiftTolerancePx, minClusterSize);
  return {
    primary,
    uniformShifts,
    totalElements: groups.length,
  };
}
