// Deterministic node matcher: explicit-key -> unique-id -> node-ref -> root and sibling sequence ->
// moved or wrapped -> heuristic.
import { alignSiblingLists, createDescriber, type Likeness } from './align';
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
  /** By the id of the after node. */
  readonly ambiguousPairIds: Set<string>;
  readonly alignedParentIds: Set<string>;
  readonly slots: Map<NodeRecord, Slot>;
  readonly ambiguousBeforeIds: Set<string>;
  readonly ambiguousAfterIds: Set<string>;
  readonly describe: (node: NodeRecord) => Likeness;
}

/** Who hangs from whom, and which parents of the before side kept a child that is still the same. */
interface Families {
  readonly before: ReadonlyMap<string, NodeRecord[]>;
  readonly after: ReadonlyMap<string, NodeRecord[]>;
  readonly keptParentIds: ReadonlySet<string | null>;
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
  isGuess = false,
): void {
  // Sibling order may have left these in doubt already; a later step does not settle it.
  const ambiguous =
    isGuess || state.ambiguousBeforeIds.has(before.id) || state.ambiguousAfterIds.has(after.id);
  state.matched.push({ before, after, confidence, ambiguous });
  if (ambiguous) {
    state.ambiguousPairIds.add(after.id);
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
  afterParentId: string,
): void {
  const describe = (node: NodeRecord, pairId: string | undefined): Likeness =>
    pairId === undefined ? state.describe(node) : { ...state.describe(node), pairId };
  const { pairs, unsureBefore, unsureAfter } = alignSiblingLists(
    before.map((node) => describe(node, state.beforeToAfterId.get(node.id))),
    after.map((node) => describe(node, state.matchedAfterIds.has(node.id) ? node.id : undefined)),
  );
  const isParentUnsure = state.ambiguousPairIds.has(afterParentId);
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
      !state.matchedBeforeIds.has(beforeNode.id) &&
      (followsFlow || !(unsure && isSmall))
    ) {
      flow = offset;
      recordMatch(state, beforeNode, afterNode, 'heuristic', isParentUnsure || unsure);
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

function collectFamilies(
  { matched }: MatchState,
  beforeNodes: readonly NodeRecord[],
  afterNodes: readonly NodeRecord[],
): Families {
  const childrenOf = (nodes: readonly NodeRecord[]) =>
    groupByKey(nodes, (node) => node.parentId ?? undefined);
  const kept = matched.filter(
    ({ before, after }) => before.nodeRefId !== null && before.nodeRefId === after.nodeRefId,
  );
  return {
    before: childrenOf(beforeNodes),
    after: childrenOf(afterNodes),
    keptParentIds: new Set(kept.map((pair) => pair.before.parentId)),
  };
}

// Remounted trees and other page loads have no refs in common, but their structure still pairs them
// in linear time: alike children of a matched parent, in order. Parents come first in document
// order, so each new pair cascades to its children. A parent with a child that is still the same DOM
// element did not remount: its unmatched children are real additions and removals, left to the
// heuristic.
function matchChildrenInOrder(state: MatchState, families: Families): void {
  for (const [parentId, beforeSiblings] of families.before) {
    // What a first pass left over differs for a reason: a second one must not pair it.
    if (families.keptParentIds.has(parentId) || state.alignedParentIds.has(parentId)) {
      continue;
    }
    const afterParentId = state.beforeToAfterId.get(parentId) ?? '';
    const afterSiblings = families.after.get(afterParentId);
    if (afterSiblings !== undefined) {
      state.alignedParentIds.add(parentId);
      alignSiblings(state, beforeSiblings, afterSiblings, afterParentId);
    }
  }
}

// Both captures were told to start here, so nothing else can be its counterpart.
function matchRoots(
  state: MatchState,
  beforeNodes: readonly NodeRecord[],
  afterNodes: readonly NodeRecord[],
): void {
  const [before, secondBefore] = beforeNodes.filter((node) => node.parentId === null);
  const [after, secondAfter] = afterNodes.filter((node) => node.parentId === null);
  if (
    before !== undefined &&
    after !== undefined &&
    secondBefore === undefined &&
    secondAfter === undefined &&
    before.tag === after.tag &&
    before.migaKey === after.migaKey &&
    !state.matchedBeforeIds.has(before.id) &&
    !state.matchedAfterIds.has(after.id)
  ) {
    recordMatch(state, before, after, 'heuristic');
  }
}

// Where an unpaired node sits: its closest paired ancestor, and the paired child just before it there.
interface Slot {
  readonly anchorId: string;
  readonly afterId: string;
  /** It hangs from that ancestor, not from another unpaired node. */
  readonly isChild: boolean;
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
    const parentSlot = slotById.get(parentId);
    const slot =
      parentSlot !== undefined
        ? { ...parentSlot, isChild: false }
        : {
            anchorId: toAfterId(parentId) ?? '',
            afterId: previous.get(parentId) ?? '',
            isChild: true,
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

const MOVED_KEYS: readonly ((slot: Slot, likeness: Likeness) => string)[] = [
  // What moved and kept its size, and what is in it.
  (_, { content, width, height }) => `${content}|${width}|${height}`,
  // What got a wrapper in place, or lost it.
  ({ afterId }, { shape }) => `${afterId}|${shape}`,
];

// Left over by sibling order, yet still there within the same closest paired ancestor. One of the
// two hangs from that ancestor: what two unrelated blocks hold inside proves nothing.
function matchMoved(
  state: MatchState,
  beforeNodes: readonly NodeRecord[],
  afterNodes: readonly NodeRecord[],
  { keptParentIds }: Families,
): void {
  const keptIds = new Set([...keptParentIds].map((id) => state.beforeToAfterId.get(id ?? '')));
  const isChild = (node: NodeRecord): boolean => state.slots.get(node)?.isChild === true;
  // The children of a pair found here are left to sibling order.
  const isLeft = (ids: ReadonlySet<string>) => (node: NodeRecord) =>
    !ids.has(node.id) && (isChild(node) || !ids.has(node.parentId ?? ''));
  for (const describe of MOVED_KEYS) {
    const keyOf = (node: NodeRecord): string | undefined => {
      const slot = state.slots.get(node);
      return !slot?.anchorId || keptIds.has(slot.anchorId)
        ? undefined
        : `${slot.anchorId}|${describe(slot, state.describe(node))}`;
    };
    const afterGroups = groupByKey(afterNodes, keyOf);
    for (const [key, group] of groupByKey(beforeNodes, keyOf)) {
      const before = group.filter(isLeft(state.matchedBeforeIds));
      const after = (afterGroups.get(key) ?? []).filter(isLeft(state.matchedAfterIds));
      const children = before.filter(isChild);
      const [from, to] = children.length > 0 ? [children, after] : [before, after.filter(isChild)];
      if (from[0] !== undefined && to.length > 0) {
        alignSiblings(state, from, to, state.slots.get(from[0])?.anchorId ?? '');
      }
    }
  }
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
      recordMatch(state, beforeNode, afterNode, 'heuristic');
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

function matchByLikeness(
  state: MatchState,
  beforeNodes: readonly NodeRecord[],
  afterNodes: readonly NodeRecord[],
): void {
  const families = collectFamilies(state, beforeNodes, afterNodes);
  matchChildrenInOrder(state, families);
  collectSlots(state.slots, beforeNodes, (id) => state.beforeToAfterId.get(id));
  collectSlots(state.slots, afterNodes, (id) => (state.matchedAfterIds.has(id) ? id : undefined));
  matchMoved(state, beforeNodes, afterNodes, families);
  matchChildrenInOrder(state, families);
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
  matchChildrenInOrder(state, families);
}

// If a parent may be another one, a child that came or went with it may be one left over on the
// other side.
function doubtChildrenOfGuesses(
  state: MatchState,
  unmatchedBefore: readonly NodeRecord[],
  unmatchedAfter: readonly NodeRecord[],
): void {
  const tagsOf = (nodes: readonly NodeRecord[]) => new Set(nodes.map((node) => node.tag));
  const [beforeTags, afterTags] = [tagsOf(unmatchedBefore), tagsOf(unmatchedAfter)];
  const isGuess = (afterId = ''): boolean => state.ambiguousPairIds.has(afterId);
  markAmbiguous(
    state.ambiguousBeforeIds,
    unmatchedBefore.filter(
      ({ tag, parentId }) =>
        afterTags.has(tag) && isGuess(state.beforeToAfterId.get(parentId ?? '')),
    ),
  );
  markAmbiguous(
    state.ambiguousAfterIds,
    unmatchedAfter.filter(({ tag, parentId }) => beforeTags.has(tag) && isGuess(parentId ?? '')),
  );
}

// What a block holds may live on in another one, e.g. when only the tag of the block changed. On a
// live page the references would have told.
function doubtSharedContents(
  state: MatchState,
  unmatchedBefore: readonly NodeRecord[],
  unmatchedAfter: readonly NodeRecord[],
): void {
  if (
    state.matched.some(
      ({ before, after }) => before.nodeRefId !== null && before.nodeRefId === after.nodeRefId,
    )
  ) {
    return;
  }
  const keyOf = (node: NodeRecord): string | undefined => {
    const slot = state.slots.get(node);
    if (slot === undefined || slot.isChild) {
      return undefined;
    }
    const { content, width, height } = state.describe(node);
    return `${slot.anchorId}|${content}|${width}|${height}`;
  };
  const afterGroups = groupByKey(unmatchedAfter, keyOf);
  for (const [key, group] of groupByKey(unmatchedBefore, keyOf)) {
    const others = afterGroups.get(key);
    if (others !== undefined) {
      markAmbiguous(state.ambiguousBeforeIds, group);
      markAmbiguous(state.ambiguousAfterIds, others);
    }
  }
}

export function matchNodes(
  beforeNodes: readonly NodeRecord[],
  afterNodes: readonly NodeRecord[],
): MatchResult {
  let describer: MatchState['describe'] | undefined;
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
    describe: (node) => {
      describer ??= createDescriber([beforeNodes, afterNodes]);
      return describer(node);
    },
  };
  const beforeIndex = buildIdentityIndex(beforeNodes);
  const afterIndex = buildIdentityIndex(afterNodes);
  matchByUniqueMap(state, beforeIndex.migaKeys, afterIndex.migaKeys, 'explicit-key');
  matchByUniqueMap(state, beforeIndex.domIds, afterIndex.domIds, 'unique-id');
  matchByUniqueMap(state, beforeIndex.nodeRefs, afterIndex.nodeRefs, 'node-ref');
  matchRoots(state, beforeNodes, afterNodes);
  const isLeftBefore = (node: NodeRecord): boolean => !state.matchedBeforeIds.has(node.id);
  const isLeftAfter = (node: NodeRecord): boolean => !state.matchedAfterIds.has(node.id);
  // Most updates leave nothing to pair on one side: what remains was added or removed.
  if (beforeNodes.some(isLeftBefore) && afterNodes.some(isLeftAfter)) {
    matchByLikeness(state, beforeNodes, afterNodes);
  }
  const unmatchedBefore = beforeNodes.filter(isLeftBefore);
  const unmatchedAfter = afterNodes.filter(isLeftAfter);
  doubtChildrenOfGuesses(state, unmatchedBefore, unmatchedAfter);
  doubtSharedContents(state, unmatchedBefore, unmatchedAfter);
  return {
    matched: state.matched,
    unmatchedBefore,
    unmatchedAfter,
    ambiguousBeforeIds: state.ambiguousBeforeIds,
    ambiguousAfterIds: state.ambiguousAfterIds,
  };
}
