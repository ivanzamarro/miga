// Pure deterministic snapshot diffing with tolerance, viewport checks, and ancestor shift grouping.
import type { MatchedPair } from './match';
import { matchNodes } from './match';
import type {
  Change,
  Diff,
  DiffOptions,
  DiffSummary,
  IncomparableReason,
  NodeRecord,
  Snapshot,
  StyleDelta,
} from './types';
import { SCHEMA_VERSION, WHITELISTED_STYLE_PROPS } from './types';

const DEFAULT_GEOMETRY_TOLERANCE_PX = 1;
const DEFAULT_VIEWPORT_TOLERANCE_PX = 2;

const EMPTY_SUMMARY: DiffSummary = {
  added: 0,
  removed: 0,
  moved: 0,
  resized: 0,
  styleChanged: 0,
  derivedShifts: 0,
  total: 0,
};

interface MoveRecord {
  readonly changeId: string;
  readonly rawDx: number;
  readonly rawDy: number;
  readonly dx: number;
  readonly dy: number;
}

interface AncestorContext {
  readonly beforeById: ReadonlyMap<string, NodeRecord>;
  readonly afterById: ReadonlyMap<string, NodeRecord>;
  readonly pairByAfterId: ReadonlyMap<string, MatchedPair>;
  readonly moveByAfterId: ReadonlyMap<string, MoveRecord>;
  readonly tolerancePx: number;
  readonly cache: Map<string, string | null>;
}

function roundDelta(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function collectStyleDeltas(before: NodeRecord, after: NodeRecord): StyleDelta[] {
  const deltas: StyleDelta[] = [];
  for (const property of WHITELISTED_STYLE_PROPS) {
    const beforeValue = before.styles[property];
    const afterValue = after.styles[property];
    if (beforeValue !== afterValue) {
      deltas.push({ property, before: beforeValue, after: afterValue });
    }
  }
  return deltas;
}

function collectAncestorIds(
  node: NodeRecord,
  nodeById: ReadonlyMap<string, NodeRecord>,
): ReadonlySet<string> {
  const ancestors = new Set<string>();
  let currentId = node.parentId;
  while (currentId !== null && !ancestors.has(currentId)) {
    ancestors.add(currentId);
    const parent = nodeById.get(currentId);
    currentId = parent !== undefined ? parent.parentId : null;
  }
  return ancestors;
}

function resolveDerivedAncestorId(
  pair: MatchedPair,
  context: AncestorContext,
  visiting: Set<string>,
): string | null {
  const afterId = pair.after.id;
  const cached = context.cache.get(afterId);
  if (cached !== undefined) {
    return cached;
  }
  if (visiting.has(afterId)) {
    return null;
  }
  const ownMove = context.moveByAfterId.get(afterId);
  if (ownMove === undefined) {
    context.cache.set(afterId, null);
    return null;
  }
  visiting.add(afterId);
  const result = findMatchingMovedAncestor(pair, ownMove, context, visiting);
  visiting.delete(afterId);
  context.cache.set(afterId, result);
  return result;
}

function findMatchingMovedAncestor(
  pair: MatchedPair,
  ownMove: MoveRecord,
  context: AncestorContext,
  visiting: Set<string>,
): string | null {
  const beforeAncestors = collectAncestorIds(pair.before, context.beforeById);
  const visitedAfter = new Set<string>();
  let currentId = pair.after.parentId;
  while (currentId !== null && !visitedAfter.has(currentId)) {
    visitedAfter.add(currentId);
    const ancestorPair = context.pairByAfterId.get(currentId);
    if (ancestorPair !== undefined && beforeAncestors.has(ancestorPair.before.id)) {
      const ancestorMove = context.moveByAfterId.get(ancestorPair.after.id);
      if (ancestorMove === undefined) {
        return null;
      }
      const sameShift =
        Math.abs(ownMove.rawDx - ancestorMove.rawDx) <= context.tolerancePx &&
        Math.abs(ownMove.rawDy - ancestorMove.rawDy) <= context.tolerancePx;
      if (!sameShift) {
        return null;
      }
      const rootAncestorId = resolveDerivedAncestorId(ancestorPair, context, visiting);
      return rootAncestorId ?? ancestorMove.changeId;
    }
    const parent = context.afterById.get(currentId);
    currentId = parent !== undefined ? parent.parentId : null;
  }
  return null;
}

function summarizeChanges(changes: readonly Change[]): DiffSummary {
  let added = 0;
  let removed = 0;
  let moved = 0;
  let resized = 0;
  let styleChanged = 0;
  let derivedShifts = 0;
  for (const change of changes) {
    switch (change.kind) {
      case 'added':
        added += 1;
        break;
      case 'removed':
        removed += 1;
        break;
      case 'moved':
        if (change.derivedFromAncestorId !== null) {
          derivedShifts += 1;
        } else {
          moved += 1;
        }
        break;
      case 'resized':
        resized += 1;
        break;
      case 'style-changed':
        styleChanged += 1;
        break;
    }
  }
  return {
    added,
    removed,
    moved,
    resized,
    styleChanged,
    derivedShifts,
    total: added + removed + moved + resized + styleChanged,
  };
}

function buildMoveMap(
  matched: readonly MatchedPair[],
  tolerancePx: number,
): Map<string, MoveRecord> {
  const moveByAfterId = new Map<string, MoveRecord>();
  for (const pair of matched) {
    const rawDx = pair.after.docRect.x - pair.before.docRect.x;
    const rawDy = pair.after.docRect.y - pair.before.docRect.y;
    if (Math.abs(rawDx) > tolerancePx || Math.abs(rawDy) > tolerancePx) {
      const dx = roundDelta(rawDx);
      const dy = roundDelta(rawDy);
      if (dx !== 0 || dy !== 0) {
        moveByAfterId.set(pair.after.id, {
          changeId: `moved:${pair.before.id}->${pair.after.id}`,
          rawDx,
          rawDy,
          dx,
          dy,
        });
      }
    }
  }
  return moveByAfterId;
}

function appendMatchedChanges(
  changes: Change[],
  pair: MatchedPair,
  context: AncestorContext,
  compareGeometry: boolean,
): void {
  if (compareGeometry) {
    const move = context.moveByAfterId.get(pair.after.id);
    if (move !== undefined) {
      changes.push({
        id: move.changeId,
        kind: 'moved',
        selector: pair.after.selector,
        tag: pair.after.tag,
        confidence: pair.confidence,
        before: pair.before,
        after: pair.after,
        dx: move.dx,
        dy: move.dy,
        dw: 0,
        dh: 0,
        styleDeltas: [],
        derivedFromAncestorId: resolveDerivedAncestorId(pair, context, new Set<string>()),
        ambiguous: false,
      });
    }
    const rawDw = pair.after.docRect.width - pair.before.docRect.width;
    const rawDh = pair.after.docRect.height - pair.before.docRect.height;
    if (Math.abs(rawDw) > context.tolerancePx || Math.abs(rawDh) > context.tolerancePx) {
      const dw = roundDelta(rawDw);
      const dh = roundDelta(rawDh);
      if (dw !== 0 || dh !== 0) {
        changes.push({
          id: `resized:${pair.before.id}->${pair.after.id}`,
          kind: 'resized',
          selector: pair.after.selector,
          tag: pair.after.tag,
          confidence: pair.confidence,
          before: pair.before,
          after: pair.after,
          dx: 0,
          dy: 0,
          dw,
          dh,
          styleDeltas: [],
          derivedFromAncestorId: null,
          ambiguous: false,
        });
      }
    }
  }
  const styleDeltas = collectStyleDeltas(pair.before, pair.after);
  if (styleDeltas.length > 0) {
    changes.push({
      id: `style-changed:${pair.before.id}->${pair.after.id}`,
      kind: 'style-changed',
      selector: pair.after.selector,
      tag: pair.after.tag,
      confidence: pair.confidence,
      before: pair.before,
      after: pair.after,
      dx: 0,
      dy: 0,
      dw: 0,
      dh: 0,
      styleDeltas,
      derivedFromAncestorId: null,
      ambiguous: false,
    });
  }
}

export function compareSnapshots(before: Snapshot, after: Snapshot, options?: DiffOptions): Diff {
  const settleReason = options?.settleReason ?? 'manual';
  const geometryTolerancePx = options?.geometryTolerancePx ?? DEFAULT_GEOMETRY_TOLERANCE_PX;
  const viewportTolerancePx = options?.viewportTolerancePx ?? DEFAULT_VIEWPORT_TOLERANCE_PX;
  if (settleReason === 'full-reload') {
    return {
      schemaVersion: SCHEMA_VERSION,
      settleReason,
      comparable: false,
      incomparableReason: 'full-reload',
      beforeViewport: before.viewport,
      afterViewport: after.viewport,
      beforeTruncation: before.truncation,
      afterTruncation: after.truncation,
      changes: [],
      summary: EMPTY_SUMMARY,
    };
  }
  const viewportChanged =
    Math.abs(after.viewport.width - before.viewport.width) > viewportTolerancePx ||
    Math.abs(after.viewport.height - before.viewport.height) > viewportTolerancePx;
  const comparable = !viewportChanged;
  const incomparableReason: IncomparableReason | null = viewportChanged ? 'viewport-changed' : null;
  const matchResult = matchNodes(before.nodes, after.nodes);
  const beforeById = new Map(before.nodes.map((node) => [node.id, node]));
  const afterById = new Map(after.nodes.map((node) => [node.id, node]));
  const pairByAfterId = new Map(matchResult.matched.map((pair) => [pair.after.id, pair]));
  const moveByAfterId = comparable
    ? buildMoveMap(matchResult.matched, geometryTolerancePx)
    : new Map<string, MoveRecord>();
  const ancestorContext: AncestorContext = {
    beforeById,
    afterById,
    pairByAfterId,
    moveByAfterId,
    tolerancePx: geometryTolerancePx,
    cache: new Map<string, string | null>(),
  };
  const changes: Change[] = [];
  for (const node of matchResult.unmatchedBefore) {
    changes.push({
      id: `removed:${node.id}`,
      kind: 'removed',
      selector: node.selector,
      tag: node.tag,
      confidence: 'none',
      before: node,
      after: null,
      dx: 0,
      dy: 0,
      dw: 0,
      dh: 0,
      styleDeltas: [],
      derivedFromAncestorId: null,
      ambiguous: matchResult.ambiguousBeforeIds.has(node.id),
    });
  }
  for (const node of matchResult.unmatchedAfter) {
    changes.push({
      id: `added:${node.id}`,
      kind: 'added',
      selector: node.selector,
      tag: node.tag,
      confidence: 'none',
      before: null,
      after: node,
      dx: 0,
      dy: 0,
      dw: 0,
      dh: 0,
      styleDeltas: [],
      derivedFromAncestorId: null,
      ambiguous: matchResult.ambiguousAfterIds.has(node.id),
    });
  }
  for (const pair of matchResult.matched) {
    appendMatchedChanges(changes, pair, ancestorContext, comparable);
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    settleReason,
    comparable,
    incomparableReason,
    beforeViewport: before.viewport,
    afterViewport: after.viewport,
    beforeTruncation: before.truncation,
    afterTruncation: after.truncation,
    changes,
    summary: summarizeChanges(changes),
  };
}
