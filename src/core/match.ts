// Deterministic node matcher: explicit-key -> unique-id -> node-ref -> sibling sequence -> heuristic.
import { alignSiblingLists } from './align';
import { buildIdentityIndex } from './identity';
import type { MatchConfidence, NodeRecord, Rect } from './types';

export interface MatchedPair {
  readonly before: NodeRecord;
  readonly after: NodeRecord;
  readonly confidence: MatchConfidence;
  /** An identical sibling could be the real counterpart. */
  readonly ambiguous: boolean;
}

export interface MatchResult {
  readonly matched: readonly MatchedPair[];
  readonly unmatchedBefore: readonly NodeRecord[];
  readonly unmatchedAfter: readonly NodeRecord[];
  readonly ambiguousBeforeIds: ReadonlySet<string>;
  readonly ambiguousAfterIds: ReadonlySet<string>;
}

interface MatchState {
  readonly matched: MatchedPair[];
  readonly matchedBeforeIds: Set<string>;
  readonly matchedAfterIds: Set<string>;
  readonly beforeToAfterId: Map<string, string>;
  readonly ambiguousPairIds: Set<string>;
  readonly alignedParentIds: Set<string>;
  readonly slots: Map<NodeRecord, Slot>;
  readonly ambiguousBeforeIds: Set<string>;
  readonly ambiguousAfterIds: Set<string>;
}

const MIN_HEURISTIC_SCORE = 0.55;
const MIN_SCORE_MARGIN = 0.1;
const PROXIMITY_HALF_LIFE_PX = 40;
const MAX_HEURISTIC_PAIRS = 10_000;

function recordMatch(
  state: MatchState,
  before: NodeRecord,
  after: NodeRecord,
  confidence: MatchConfidence,
  ambiguous = false,
): void {
  state.matched.push({ before, after, confidence, ambiguous });
  if (ambiguous) {
    state.ambiguousPairIds.add(before.id);
  }
  state.matchedBeforeIds.add(before.id);
  state.matchedAfterIds.add(after.id);
  state.beforeToAfterId.set(before.id, after.id);
}

function matchByUniqueMap<K>(
  state: MatchState,
  beforeMap: ReadonlyMap<K, NodeRecord>,
  afterMap: ReadonlyMap<K, NodeRecord>,
  confidence: MatchConfidence,
): void {
  for (const [key, beforeNode] of beforeMap) {
    if (state.matchedBeforeIds.has(beforeNode.id)) {
      continue;
    }
    const afterNode = afterMap.get(key);
    if (afterNode === undefined || state.matchedAfterIds.has(afterNode.id)) {
      continue;
    }
    recordMatch(state, beforeNode, afterNode, confidence);
  }
}

// A key of undefined leaves the node out of every group.
function groupByKey(
  nodes: readonly NodeRecord[],
  getKey: (node: NodeRecord) => string | undefined,
): Map<string, NodeRecord[]> {
  const groups = new Map<string, NodeRecord[]>();
  for (const node of nodes) {
    const key = getKey(node);
    if (key === undefined) {
      continue;
    }
    const bucket = groups.get(key);
    if (bucket !== undefined) {
      bucket.push(node);
    } else {
      groups.set(key, [node]);
    }
  }
  return groups;
}

function markAmbiguous(ids: Set<string>, nodes: readonly NodeRecord[]): void {
  for (const node of nodes) {
    ids.add(node.id);
  }
}

function alignSiblings(
  state: MatchState,
  before: readonly NodeRecord[],
  after: readonly NodeRecord[],
  parentAmbiguous: boolean,
): void {
  const { pairs, unsureBefore, unsureAfter } = alignSiblingLists(before, after);
  const isSmall = before.length * after.length <= MAX_HEURISTIC_PAIRS;
  const offsetOf = (pair: readonly [number, number] | undefined): string => {
    const [a, b] = [before[pair?.[0] ?? -1]?.docRect, after[pair?.[1] ?? -1]?.docRect];
    return a !== undefined && b !== undefined ? `${b.x - a.x},${b.y - a.y}` : '';
  };
  let flow = '0,0';
  pairs.forEach((pair, index) => {
    const [beforeNode, afterNode] = [before[pair[0]], after[pair[1]]];
    const offset = offsetOf(pair);
    const unsure = unsureBefore.has(pair[0]) || unsureAfter.has(pair[1]);
    // An unsure pair may stay put or move along with its neighbors. That it moved on its own would
    // be a guess, so geometry decides that one.
    const followsFlow = ['0,0', flow, offsetOf(pairs[index + 1])].includes(offset);
    if (
      beforeNode !== undefined &&
      afterNode !== undefined &&
      (followsFlow || !(unsure && isSmall))
    ) {
      flow = offset;
      recordMatch(state, beforeNode, afterNode, 'heuristic', parentAmbiguous || unsure);
    }
  });
  markAmbiguous(
    state.ambiguousBeforeIds,
    before.filter((node, index) => unsureBefore.has(index) && !state.matchedBeforeIds.has(node.id)),
  );
  markAmbiguous(
    state.ambiguousAfterIds,
    after.filter((node, index) => unsureAfter.has(index) && !state.matchedAfterIds.has(node.id)),
  );
}

// Remounted trees have no keys or refs, but their structure still pairs them in linear time: alike
// unmatched children of a matched parent, in order. Parents come first in document order, so each
// new pair cascades to its children. A parent with a child that is still the same DOM element did
// not remount: its unmatched children are real additions and removals, left to the heuristic.
function matchChildrenInOrder(
  state: MatchState,
  beforeNodes: readonly NodeRecord[],
  afterNodes: readonly NodeRecord[],
): void {
  if (state.matched.length === beforeNodes.length || state.matched.length === afterNodes.length) {
    return;
  }
  const keptParentIds = new Set(
    state.matched
      .filter(
        (pair) => pair.before.nodeRefId !== null && pair.before.nodeRefId === pair.after.nodeRefId,
      )
      .map((pair) => pair.before.parentId),
  );
  const unmatchedChildren = (nodes: readonly NodeRecord[], matchedIds: ReadonlySet<string>) =>
    groupByKey(nodes, (node) =>
      matchedIds.has(node.id) ? undefined : (node.parentId ?? undefined),
    );
  const afterChildren = unmatchedChildren(afterNodes, state.matchedAfterIds);
  for (const [parentId, beforeSiblings] of unmatchedChildren(beforeNodes, state.matchedBeforeIds)) {
    const afterSiblings = afterChildren.get(state.beforeToAfterId.get(parentId) ?? '');
    // What a first pass left over differs for a reason: a second one must not pair it.
    if (
      afterSiblings !== undefined &&
      !keptParentIds.has(parentId) &&
      !state.alignedParentIds.has(parentId)
    ) {
      state.alignedParentIds.add(parentId);
      alignSiblings(state, beforeSiblings, afterSiblings, state.ambiguousPairIds.has(parentId));
    }
  }
}

// Where an unpaired node sits: its closest paired ancestor, and the paired child just before it there.
interface Slot {
  readonly anchorId: string;
  readonly afterId: string;
  /** No sibling looks like it, so it can be recognized anywhere in the list. */
  readonly unique: boolean;
}

function collectSlots(
  slots: Map<NodeRecord, Slot>,
  nodes: readonly NodeRecord[],
  toAfterId: (id: string) => string | undefined,
): void {
  const kindOf = (node: NodeRecord): string => `${node.parentId}|${node.structuralSignature}`;
  const kindCounts = new Map<string, number>();
  for (const node of nodes) {
    kindCounts.set(kindOf(node), (kindCounts.get(kindOf(node)) ?? 0) + 1);
  }
  const previous = new Map<string, string>();
  const slotById = new Map<string, Slot>();
  for (const node of nodes) {
    const parentId = node.parentId ?? '';
    const afterId = toAfterId(node.id);
    if (afterId !== undefined) {
      previous.set(parentId, afterId);
      continue;
    }
    const slot = slotById.get(parentId) ?? {
      anchorId: toAfterId(parentId) ?? '',
      afterId: previous.get(parentId) ?? '',
      unique: kindCounts.get(kindOf(node)) === 1,
    };
    slotById.set(node.id, slot);
    slots.set(node, slot);
  }
}

// Two lookalikes in different slots of the same ancestor are a removal and an addition.
function haveDifferentSlots(state: MatchState, before: NodeRecord, after: NodeRecord): boolean {
  const [a, b] = [state.slots.get(before), state.slots.get(after)];
  return a?.anchorId === b?.anchorId && a?.afterId !== b?.afterId && !(a?.unique && b?.unique);
}

function scoreParent(
  before: NodeRecord,
  after: NodeRecord,
  beforeToAfterId: ReadonlyMap<string, string>,
): number {
  if (before.parentId === null && after.parentId === null) {
    return 0.2;
  }
  if (before.parentId !== null && beforeToAfterId.get(before.parentId) === after.parentId) {
    return 0.25;
  }
  return 0;
}

function scoreRole(beforeRole: string | null, afterRole: string | null): number {
  if (beforeRole === null && afterRole === null) {
    return 0;
  }
  if (beforeRole !== null && afterRole !== null) {
    return beforeRole === afterRole ? 0.2 : -0.15;
  }
  return -0.05;
}

function scoreClasses(
  beforeClasses: ReadonlySet<string>,
  afterClasses: ReadonlySet<string>,
): number {
  if (beforeClasses.size === 0 && afterClasses.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const className of beforeClasses) {
    if (afterClasses.has(className)) {
      intersection += 1;
    }
  }
  const union = beforeClasses.size + afterClasses.size - intersection;
  return union > 0 ? 0.35 * (intersection / union) : 0;
}

function scoreGeometry(beforeRect: Rect, afterRect: Rect): number {
  const beforeCenterX = beforeRect.x + beforeRect.width / 2;
  const beforeCenterY = beforeRect.y + beforeRect.height / 2;
  const afterCenterX = afterRect.x + afterRect.width / 2;
  const afterCenterY = afterRect.y + afterRect.height / 2;
  const distance = Math.hypot(afterCenterX - beforeCenterX, afterCenterY - beforeCenterY);
  const proximity = 0.25 / (1 + distance / PROXIMITY_HALF_LIFE_PX);
  const maxWidth = Math.max(beforeRect.width, afterRect.width, 1);
  const maxHeight = Math.max(beforeRect.height, afterRect.height, 1);
  const widthSim = 1 - Math.abs(beforeRect.width - afterRect.width) / maxWidth;
  const heightSim = 1 - Math.abs(beforeRect.height - afterRect.height) / maxHeight;
  return proximity + 0.05 * ((widthSim + heightSim) / 2);
}

function scoreCandidate(
  state: MatchState,
  before: NodeRecord,
  after: NodeRecord,
  beforeClasses: ReadonlySet<string>,
  afterClasses: ReadonlySet<string>,
): number {
  if (haveDifferentSlots(state, before, after)) {
    return 0;
  }
  const signatureBonus =
    before.structuralSignature.length > 0 &&
    before.structuralSignature === after.structuralSignature
      ? 0.1
      : 0;
  return (
    scoreParent(before, after, state.beforeToAfterId) +
    scoreRole(before.role, after.role) +
    scoreClasses(beforeClasses, afterClasses) +
    signatureBonus +
    scoreGeometry(before.docRect, after.docRect)
  );
}

interface TopTwo {
  bestScore: number;
  bestIndex: number;
  secondScore: number;
}

function updateTopTwo(entry: TopTwo, score: number, index: number): void {
  if (score > entry.bestScore) {
    entry.secondScore = entry.bestScore;
    entry.bestScore = score;
    entry.bestIndex = index;
    return;
  }
  if (score > entry.secondScore) {
    entry.secondScore = score;
  }
}

function createTopTwoList(length: number): TopTwo[] {
  return Array.from({ length }, () => ({
    bestScore: Number.NEGATIVE_INFINITY,
    bestIndex: -1,
    secondScore: Number.NEGATIVE_INFINITY,
  }));
}

function resolveHeuristicBucket(
  state: MatchState,
  beforeGroup: readonly NodeRecord[],
  afterGroup: readonly NodeRecord[],
): void {
  const rows = beforeGroup.length;
  const cols = afterGroup.length;
  const scores = new Float64Array(rows * cols);
  const rowTop = createTopTwoList(rows);
  const colTop = createTopTwoList(cols);
  const beforeClassSets = beforeGroup.map((node) => new Set(node.classes));
  const afterClassSets = afterGroup.map((node) => new Set(node.classes));
  for (let i = 0; i < rows; i += 1) {
    const beforeNode = beforeGroup[i];
    const beforeClasses = beforeClassSets[i];
    const rowEntry = rowTop[i];
    if (beforeNode === undefined || beforeClasses === undefined || rowEntry === undefined) {
      continue;
    }
    for (let j = 0; j < cols; j += 1) {
      const afterNode = afterGroup[j];
      const afterClasses = afterClassSets[j];
      const colEntry = colTop[j];
      if (afterNode === undefined || afterClasses === undefined || colEntry === undefined) {
        continue;
      }
      const score = scoreCandidate(state, beforeNode, afterNode, beforeClasses, afterClasses);
      scores[i * cols + j] = score;
      updateTopTwo(rowEntry, score, j);
      updateTopTwo(colEntry, score, i);
    }
  }
  acceptMutualBestPairs(state, beforeGroup, afterGroup, rowTop, colTop);
  flagAmbiguousCandidates(state, beforeGroup, afterGroup, scores);
}

function resolveTagGroup(
  state: MatchState,
  beforeGroup: readonly NodeRecord[],
  afterGroup: readonly NodeRecord[],
): void {
  if (beforeGroup.length * afterGroup.length <= MAX_HEURISTIC_PAIRS) {
    resolveHeuristicBucket(state, beforeGroup, afterGroup);
    return;
  }
  const beforeBySig = groupByKey(beforeGroup, (node) => node.structuralSignature);
  const afterBySig = groupByKey(afterGroup, (node) => node.structuralSignature);
  for (const [signature, beforeBucket] of beforeBySig) {
    const afterBucket = afterBySig.get(signature);
    if (afterBucket === undefined || afterBucket.length === 0) {
      continue;
    }
    if (beforeBucket.length * afterBucket.length > MAX_HEURISTIC_PAIRS) {
      // No O(n^2) matrix for huge alike buckets; sibling order already paired what structure can.
      markAmbiguous(state.ambiguousBeforeIds, beforeBucket);
      markAmbiguous(state.ambiguousAfterIds, afterBucket);
      continue;
    }
    resolveHeuristicBucket(state, beforeBucket, afterBucket);
  }
}

function acceptMutualBestPairs(
  state: MatchState,
  beforeGroup: readonly NodeRecord[],
  afterGroup: readonly NodeRecord[],
  rowTop: readonly TopTwo[],
  colTop: readonly TopTwo[],
): void {
  for (let i = 0; i < beforeGroup.length; i += 1) {
    const rowEntry = rowTop[i];
    if (rowEntry === undefined || rowEntry.bestScore < MIN_HEURISTIC_SCORE) {
      continue;
    }
    if (rowEntry.bestScore - rowEntry.secondScore < MIN_SCORE_MARGIN) {
      continue;
    }
    const j = rowEntry.bestIndex;
    const colEntry = colTop[j];
    if (colEntry === undefined || colEntry.bestIndex !== i) {
      continue;
    }
    if (colEntry.bestScore - colEntry.secondScore < MIN_SCORE_MARGIN) {
      continue;
    }
    const beforeNode = beforeGroup[i];
    const afterNode = afterGroup[j];
    if (beforeNode !== undefined && afterNode !== undefined) {
      // Sibling order already left these in doubt; being the closest does not settle it.
      const isUnsure =
        state.ambiguousBeforeIds.has(beforeNode.id) || state.ambiguousAfterIds.has(afterNode.id);
      recordMatch(state, beforeNode, afterNode, 'heuristic', isUnsure);
    }
  }
}

function flagAmbiguousCandidates(
  state: MatchState,
  beforeGroup: readonly NodeRecord[],
  afterGroup: readonly NodeRecord[],
  scores: Float64Array,
): void {
  const cols = afterGroup.length;
  for (let i = 0; i < beforeGroup.length; i += 1) {
    const beforeNode = beforeGroup[i];
    if (beforeNode === undefined || state.matchedBeforeIds.has(beforeNode.id)) {
      continue;
    }
    for (let j = 0; j < cols; j += 1) {
      const afterNode = afterGroup[j];
      if (afterNode === undefined || state.matchedAfterIds.has(afterNode.id)) {
        continue;
      }
      const score = scores[i * cols + j] ?? Number.NEGATIVE_INFINITY;
      if (score >= MIN_HEURISTIC_SCORE) {
        state.ambiguousBeforeIds.add(beforeNode.id);
        state.ambiguousAfterIds.add(afterNode.id);
      }
    }
  }
}

export function matchNodes(
  beforeNodes: readonly NodeRecord[],
  afterNodes: readonly NodeRecord[],
): MatchResult {
  const state: MatchState = {
    matched: [],
    matchedBeforeIds: new Set<string>(),
    matchedAfterIds: new Set<string>(),
    beforeToAfterId: new Map<string, string>(),
    ambiguousPairIds: new Set<string>(),
    alignedParentIds: new Set<string>(),
    slots: new Map<NodeRecord, Slot>(),
    ambiguousBeforeIds: new Set<string>(),
    ambiguousAfterIds: new Set<string>(),
  };
  const beforeIndex = buildIdentityIndex(beforeNodes);
  const afterIndex = buildIdentityIndex(afterNodes);
  matchByUniqueMap(state, beforeIndex.migaKeys, afterIndex.migaKeys, 'explicit-key');
  matchByUniqueMap(state, beforeIndex.domIds, afterIndex.domIds, 'unique-id');
  matchByUniqueMap(state, beforeIndex.nodeRefs, afterIndex.nodeRefs, 'node-ref');
  matchChildrenInOrder(state, beforeNodes, afterNodes);
  collectSlots(state.slots, beforeNodes, (id) => state.beforeToAfterId.get(id));
  collectSlots(state.slots, afterNodes, (id) => (state.matchedAfterIds.has(id) ? id : undefined));
  const beforeByTag = groupByKey(beforeNodes, (node) =>
    state.matchedBeforeIds.has(node.id) ? undefined : node.tag,
  );
  const afterByTag = groupByKey(afterNodes, (node) =>
    state.matchedAfterIds.has(node.id) ? undefined : node.tag,
  );
  for (const [tag, beforeGroup] of beforeByTag) {
    const afterGroup = afterByTag.get(tag);
    if (afterGroup !== undefined && afterGroup.length > 0) {
      resolveTagGroup(state, beforeGroup, afterGroup);
    }
  }
  // Parents the heuristic just paired pass sibling order down to their children.
  matchChildrenInOrder(state, beforeNodes, afterNodes);
  return {
    matched: state.matched,
    unmatchedBefore: beforeNodes.filter((node) => !state.matchedBeforeIds.has(node.id)),
    unmatchedAfter: afterNodes.filter((node) => !state.matchedAfterIds.has(node.id)),
    ambiguousBeforeIds: state.ambiguousBeforeIds,
    ambiguousAfterIds: state.ambiguousAfterIds,
  };
}
