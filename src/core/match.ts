// Four-tier deterministic node matcher (explicit-key -> unique-id -> node-ref -> heuristic).
import { buildIdentityIndex } from './identity';
import type { MatchConfidence, NodeRecord, Rect } from './types';

export interface MatchedPair {
  readonly before: NodeRecord;
  readonly after: NodeRecord;
  readonly confidence: MatchConfidence;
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
): void {
  state.matched.push({ before, after, confidence });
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

function groupByKey(
  nodes: readonly NodeRecord[],
  getKey: (node: NodeRecord) => string,
  skipIds?: ReadonlySet<string>,
): Map<string, NodeRecord[]> {
  const groups = new Map<string, NodeRecord[]>();
  for (const node of nodes) {
    if (skipIds?.has(node.id)) {
      continue;
    }
    const key = getKey(node);
    const bucket = groups.get(key);
    if (bucket !== undefined) {
      bucket.push(node);
    } else {
      groups.set(key, [node]);
    }
  }
  return groups;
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
  before: NodeRecord,
  after: NodeRecord,
  beforeClasses: ReadonlySet<string>,
  afterClasses: ReadonlySet<string>,
  beforeToAfterId: ReadonlyMap<string, string>,
): number {
  const signatureBonus =
    before.structuralSignature.length > 0 &&
    before.structuralSignature === after.structuralSignature
      ? 0.1
      : 0;
  return (
    scoreParent(before, after, beforeToAfterId) +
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
      const score = scoreCandidate(
        beforeNode,
        afterNode,
        beforeClasses,
        afterClasses,
        state.beforeToAfterId,
      );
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
      // shortcut: skip O(n^2) matrix above MAX_HEURISTIC_PAIRS identical-structure pairs, upgrade to spatial bucketing if huge unkeyed lists need heuristic matching.
      for (const node of beforeBucket) {
        state.ambiguousBeforeIds.add(node.id);
      }
      for (const node of afterBucket) {
        state.ambiguousAfterIds.add(node.id);
      }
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

export function matchNodes(
  beforeNodes: readonly NodeRecord[],
  afterNodes: readonly NodeRecord[],
): MatchResult {
  const state: MatchState = {
    matched: [],
    matchedBeforeIds: new Set<string>(),
    matchedAfterIds: new Set<string>(),
    beforeToAfterId: new Map<string, string>(),
    ambiguousBeforeIds: new Set<string>(),
    ambiguousAfterIds: new Set<string>(),
  };
  const beforeIndex = buildIdentityIndex(beforeNodes);
  const afterIndex = buildIdentityIndex(afterNodes);
  matchByUniqueMap(state, beforeIndex.migaKeys, afterIndex.migaKeys, 'explicit-key');
  matchByUniqueMap(state, beforeIndex.domIds, afterIndex.domIds, 'unique-id');
  matchByUniqueMap(state, beforeIndex.nodeRefs, afterIndex.nodeRefs, 'node-ref');
  const beforeByTag = groupByKey(beforeNodes, (node) => node.tag, state.matchedBeforeIds);
  const afterByTag = groupByKey(afterNodes, (node) => node.tag, state.matchedAfterIds);
  for (const [tag, beforeGroup] of beforeByTag) {
    const afterGroup = afterByTag.get(tag);
    if (afterGroup !== undefined && afterGroup.length > 0) {
      resolveTagGroup(state, beforeGroup, afterGroup);
    }
  }
  return {
    matched: state.matched,
    unmatchedBefore: beforeNodes.filter((node) => !state.matchedBeforeIds.has(node.id)),
    unmatchedAfter: afterNodes.filter((node) => !state.matchedAfterIds.has(node.id)),
    ambiguousBeforeIds: state.ambiguousBeforeIds,
    ambiguousAfterIds: state.ambiguousAfterIds,
  };
}
