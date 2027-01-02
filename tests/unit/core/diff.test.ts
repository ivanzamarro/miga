import { describe, expect, it } from 'vitest';
import { compareSnapshots } from '@/core/diff';
import { computeStructuralSignature } from '@/core/identity';
import type { NodeRecord, Snapshot, TruncationReason } from '@/core/types';
import { SCHEMA_VERSION } from '@/core/types';
import {
  createNode,
  createRect,
  createSnapshot,
  createStyles,
  createTruncation,
  DEFAULT_VIEWPORT,
} from './fixtures';

describe('compareSnapshots', () => {
  it('returns an empty comparable diff when snapshots are identical', () => {
    const node = createNode({ id: 'n1', migaKey: 'hero', docRect: createRect({ x: 10, y: 20 }) });
    const before = createSnapshot([node]);
    const after = createSnapshot([node]);

    const diff = compareSnapshots(before, after);

    expect(diff.schemaVersion).toBe(SCHEMA_VERSION);
    expect(diff.comparable).toBe(true);
    expect(diff.incomparableReason).toBeNull();
    expect(diff.settleReason).toBe('manual');
    expect(diff.changes).toEqual([]);
    expect(diff.summary).toEqual({
      added: 0,
      removed: 0,
      moved: 0,
      resized: 0,
      styleChanged: 0,
      derivedShifts: 0,
      derivedStyles: 0,
      total: 0,
    });
  });

  it('detects added and removed nodes and marks ambiguous heuristic ties', () => {
    const sig = computeStructuralSignature({
      tag: 'li',
      ancestorTags: ['ul'],
      role: null,
      classes: ['item'],
    });
    const parentBefore = createNode({ id: 'ul-b', tag: 'ul', migaKey: 'list' });
    const parentAfter = createNode({ id: 'ul-a', tag: 'ul', migaKey: 'list' });
    const before = createSnapshot([
      parentBefore,
      createNode({
        id: 'b1',
        tag: 'li',
        parentId: 'ul-b',
        classes: ['item'],
        docRect: createRect({ y: 0 }),
        structuralSignature: sig,
      }),
      createNode({
        id: 'b2',
        tag: 'li',
        parentId: 'ul-b',
        classes: ['item'],
        docRect: createRect({ y: 40 }),
        structuralSignature: sig,
      }),
      createNode({
        id: 'b-gone',
        tag: 'footer',
        migaKey: 'old-footer',
        docRect: createRect({ y: 500 }),
      }),
    ]);
    const after = createSnapshot([
      parentAfter,
      createNode({
        id: 'a1',
        tag: 'li',
        parentId: 'ul-a',
        classes: ['item'],
        docRect: createRect({ y: 20 }),
        structuralSignature: sig,
      }),
      createNode({
        id: 'a-new',
        tag: 'aside',
        migaKey: 'new-banner',
        docRect: createRect({ y: 600 }),
      }),
    ]);

    const diff = compareSnapshots(before, after);

    const bySelector = new Map(diff.changes.map((change) => [change.selector, change]));
    expect(bySelector.get('footer#b-gone')).toMatchObject({
      kind: 'removed',
      confidence: 'none',
      ambiguous: false,
    });
    expect(bySelector.get('aside#a-new')).toMatchObject({
      kind: 'added',
      confidence: 'none',
      ambiguous: false,
    });
    expect(bySelector.get('li#b1')).toMatchObject({ kind: 'removed', ambiguous: true });
    expect(bySelector.get('li#b2')).toMatchObject({ kind: 'removed', ambiguous: true });
    expect(bySelector.get('li#a1')).toMatchObject({ kind: 'added', ambiguous: true });
    expect(diff.summary.added).toBe(2);
    expect(diff.summary.removed).toBe(3);
  });

  it('emits distinct moved, resized, and style-changed records when a single node changes all three', () => {
    const before = createSnapshot([
      createNode({
        id: 'b1',
        migaKey: 'card',
        docRect: createRect({ x: 10, y: 20, width: 100, height: 50 }),
        styles: createStyles({ paddingTop: '8px', backgroundColor: 'rgb(255, 255, 255)' }),
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'a1',
        migaKey: 'card',
        docRect: createRect({ x: 25, y: 40, width: 140, height: 65 }),
        styles: createStyles({ paddingTop: '16px', backgroundColor: 'rgb(240, 240, 240)' }),
      }),
    ]);

    const diff = compareSnapshots(before, after);

    const kinds = diff.changes.map((change) => change.kind);
    expect(kinds).toEqual(['moved', 'resized', 'style-changed']);
    expect(diff.changes[0]).toMatchObject({
      kind: 'moved',
      confidence: 'explicit-key',
      dx: 15,
      dy: 20,
      dw: 0,
      dh: 0,
    });
    expect(diff.changes[1]).toMatchObject({
      kind: 'resized',
      confidence: 'explicit-key',
      dx: 0,
      dy: 0,
      dw: 40,
      dh: 15,
    });
    expect(diff.changes[2]).toMatchObject({
      kind: 'style-changed',
      confidence: 'explicit-key',
      styleDeltas: [
        { property: 'paddingTop', before: '8px', after: '16px' },
        {
          property: 'backgroundColor',
          before: 'rgb(255, 255, 255)',
          after: 'rgb(240, 240, 240)',
        },
      ],
    });
    expect(diff.summary).toMatchObject({ moved: 1, resized: 1, styleChanged: 1, total: 3 });
  });

  it('ignores sub-tolerance geometry deltas (<= 1px default) and detects deltas above tolerance', () => {
    const before = createSnapshot([
      createNode({
        id: 'b1',
        migaKey: 'within',
        docRect: createRect({ x: 10, y: 20, width: 100, height: 40 }),
      }),
      createNode({
        id: 'b2',
        migaKey: 'above',
        docRect: createRect({ x: 10, y: 80, width: 100, height: 40 }),
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'a1',
        migaKey: 'within',
        docRect: createRect({ x: 11, y: 19, width: 101, height: 39 }),
      }),
      createNode({
        id: 'a2',
        migaKey: 'above',
        docRect: createRect({ x: 11.5, y: 80, width: 100, height: 41.2 }),
      }),
    ]);

    const defaultDiff = compareSnapshots(before, after);
    const strictDiff = compareSnapshots(before, after, { geometryTolerancePx: 0.5 });

    expect(defaultDiff.changes.map((c) => `${c.kind}:${c.after?.migaKey}`)).toEqual([
      'moved:above',
      'resized:above',
    ]);
    expect(strictDiff.changes.map((c) => `${c.kind}:${c.after?.migaKey}`)).toEqual([
      'moved:within',
      'resized:within',
      'moved:above',
      'resized:above',
    ]);
  });

  it('produces zero moves when only page scroll changes because geometry uses docRect', () => {
    const before = createSnapshot(
      [
        createNode({
          id: 'b1',
          migaKey: 'article',
          docRect: createRect({ x: 20, y: 500, width: 300, height: 100 }),
          viewportRect: createRect({ x: 20, y: 500, width: 300, height: 100 }),
        }),
      ],
      { viewport: { ...DEFAULT_VIEWPORT, scrollY: 0 } },
    );
    const after = createSnapshot(
      [
        createNode({
          id: 'a1',
          migaKey: 'article',
          docRect: createRect({ x: 20, y: 500, width: 300, height: 100 }),
          viewportRect: createRect({ x: 20, y: 200, width: 300, height: 100 }),
        }),
      ],
      { viewport: { ...DEFAULT_VIEWPORT, scrollY: 300 } },
    );

    const diff = compareSnapshots(before, after);

    expect(diff.comparable).toBe(true);
    expect(diff.changes).toEqual([]);
  });

  it('marks full-reload diffs as incomparable with empty changes', () => {
    const before = createSnapshot([createNode({ id: 'b1', migaKey: 'a' })]);
    const after = createSnapshot([createNode({ id: 'a1', migaKey: 'b' })]);

    const diff = compareSnapshots(before, after, { settleReason: 'full-reload' });

    expect(diff.comparable).toBe(false);
    expect(diff.incomparableReason).toBe('full-reload');
    expect(diff.settleReason).toBe('full-reload');
    expect(diff.changes).toEqual([]);
    expect(diff.summary.total).toBe(0);
  });

  it('marks viewport dimension changes beyond tolerance incomparable and suppresses geometry noise', () => {
    const before = createSnapshot(
      [
        createNode({
          id: 'b1',
          migaKey: 'hero',
          docRect: createRect({ x: 0, y: 0, width: 600, height: 200 }),
          styles: createStyles({ fontSize: '16px' }),
        }),
      ],
      { viewport: { ...DEFAULT_VIEWPORT, width: 1280, height: 800 } },
    );
    const after = createSnapshot(
      [
        createNode({
          id: 'a1',
          migaKey: 'hero',
          docRect: createRect({ x: 0, y: 50, width: 320, height: 300 }),
          styles: createStyles({ fontSize: '14px' }),
        }),
      ],
      { viewport: { ...DEFAULT_VIEWPORT, width: 768, height: 800 } },
    );

    const diff = compareSnapshots(before, after);

    expect(diff.comparable).toBe(false);
    expect(diff.incomparableReason).toBe('viewport-changed');
    expect(diff.changes.map((change) => change.kind)).toEqual(['style-changed']);
    expect(diff.summary.moved).toBe(0);
    expect(diff.summary.resized).toBe(0);
    expect(diff.summary.styleChanged).toBe(1);
  });

  it('groups ancestor-driven shifts without hiding child resize, style changes, or independent moves', () => {
    const before = createSnapshot([
      createNode({
        id: 'p-b',
        migaKey: 'container',
        docRect: createRect({ x: 0, y: 100, width: 400, height: 200 }),
      }),
      createNode({
        id: 'c-shift-b',
        parentId: 'p-b',
        migaKey: 'child-shifted',
        docRect: createRect({ x: 20, y: 120, width: 100, height: 40 }),
        styles: createStyles({ paddingTop: '4px' }),
      }),
      createNode({
        id: 'gc-b',
        parentId: 'c-shift-b',
        migaKey: 'grandchild-shifted',
        docRect: createRect({ x: 24, y: 124, width: 50, height: 20 }),
      }),
      createNode({
        id: 'c-indep-b',
        parentId: 'p-b',
        migaKey: 'child-independent',
        docRect: createRect({ x: 20, y: 170, width: 100, height: 40 }),
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'p-a',
        migaKey: 'container',
        docRect: createRect({ x: 0, y: 140, width: 400, height: 200 }),
      }),
      createNode({
        id: 'c-shift-a',
        parentId: 'p-a',
        migaKey: 'child-shifted',
        docRect: createRect({ x: 20, y: 160, width: 130, height: 40 }),
        styles: createStyles({ paddingTop: '12px' }),
      }),
      createNode({
        id: 'gc-a',
        parentId: 'c-shift-a',
        migaKey: 'grandchild-shifted',
        docRect: createRect({ x: 24, y: 164, width: 50, height: 20 }),
      }),
      createNode({
        id: 'c-indep-a',
        parentId: 'p-a',
        migaKey: 'child-independent',
        docRect: createRect({ x: 45, y: 210, width: 100, height: 40 }),
      }),
    ]);

    const diff = compareSnapshots(before, after);

    const parentMove = diff.changes.find(
      (change) => change.kind === 'moved' && change.after?.migaKey === 'container',
    );
    const childShift = diff.changes.find(
      (change) => change.kind === 'moved' && change.after?.migaKey === 'child-shifted',
    );
    const grandchildShift = diff.changes.find(
      (change) => change.kind === 'moved' && change.after?.migaKey === 'grandchild-shifted',
    );
    const childIndependentMove = diff.changes.find(
      (change) => change.kind === 'moved' && change.after?.migaKey === 'child-independent',
    );
    const childResize = diff.changes.find(
      (change) => change.kind === 'resized' && change.after?.migaKey === 'child-shifted',
    );
    const childStyle = diff.changes.find(
      (change) => change.kind === 'style-changed' && change.after?.migaKey === 'child-shifted',
    );
    expect(parentMove?.derivedFromAncestorId).toBeNull();
    expect(childShift?.derivedFromAncestorId).toBe(parentMove?.id);
    expect(grandchildShift?.derivedFromAncestorId).toBe(parentMove?.id);
    expect(childIndependentMove?.derivedFromAncestorId).toBeNull();
    expect(childResize).toMatchObject({ dw: 30, dh: 0, derivedFromAncestorId: null });
    expect(childStyle?.styleDeltas).toEqual([
      { property: 'paddingTop', before: '4px', after: '12px' },
    ]);
    expect(diff.summary).toEqual({
      added: 0,
      removed: 0,
      moved: 2,
      resized: 1,
      styleChanged: 1,
      derivedShifts: 2,
      derivedStyles: 0,
      total: 4,
    });
  });

  it('never mutates deeply frozen input snapshots and preserves truncation metadata', () => {
    const before = createSnapshot([createNode({ id: 'b1', migaKey: 'x' })], {
      truncation: createTruncation(1, { truncated: true, reason: 'max-nodes', maxNodes: 1 }),
    });
    const after = createSnapshot(
      [createNode({ id: 'a1', migaKey: 'x', docRect: createRect({ x: 30 }) })],
      { truncation: createTruncation(1, { truncated: true, reason: 'max-time', elapsedMs: 60 }) },
    );
    Object.freeze(before);
    Object.freeze(before.nodes);
    Object.freeze(after);
    Object.freeze(after.nodes);

    const diff = compareSnapshots(before, after, { settleReason: 'timeout' });

    expect(diff.settleReason).toBe('timeout');
    expect(diff.beforeTruncation).toEqual(before.truncation);
    expect(diff.afterTruncation).toEqual(after.truncation);
    expect(diff.summary.moved).toBe(1);
  });

  it('remains comparable when viewport dimension jitter stays within viewportTolerancePx', () => {
    const before = createSnapshot(
      [createNode({ id: 'b1', migaKey: 'hero', docRect: createRect({ y: 10 }) })],
      { viewport: { ...DEFAULT_VIEWPORT, width: 1280, height: 800 } },
    );
    const after = createSnapshot(
      [createNode({ id: 'a1', migaKey: 'hero', docRect: createRect({ y: 30 }) })],
      { viewport: { ...DEFAULT_VIEWPORT, width: 1282, height: 798 } },
    );

    const diff = compareSnapshots(before, after);

    expect(diff.comparable).toBe(true);
    expect(diff.incomparableReason).toBeNull();
    expect(diff.summary.moved).toBe(1);
  });

  it('treats child move as independent when its nearest matched ancestor stayed still', () => {
    const before = createSnapshot([
      createNode({ id: 'g-b', migaKey: 'grandparent', docRect: createRect({ y: 0 }) }),
      createNode({
        id: 'm-b',
        parentId: 'g-b',
        migaKey: 'sticky-mid',
        docRect: createRect({ y: 50 }),
      }),
      createNode({
        id: 'c-b',
        parentId: 'm-b',
        migaKey: 'leaf',
        docRect: createRect({ y: 60 }),
      }),
    ]);
    const after = createSnapshot([
      createNode({ id: 'g-a', migaKey: 'grandparent', docRect: createRect({ y: 40 }) }),
      createNode({
        id: 'm-a',
        parentId: 'g-a',
        migaKey: 'sticky-mid',
        docRect: createRect({ y: 50 }),
      }),
      createNode({
        id: 'c-a',
        parentId: 'm-a',
        migaKey: 'leaf',
        docRect: createRect({ y: 100 }),
      }),
    ]);

    const diff = compareSnapshots(before, after);

    const leafMove = diff.changes.find(
      (change) => change.kind === 'moved' && change.after?.migaKey === 'leaf',
    );
    expect(leafMove?.derivedFromAncestorId).toBeNull();
    expect(diff.summary.moved).toBe(2);
    expect(diff.summary.derivedShifts).toBe(0);
  });
});

function rows(from: number, to: number): string[] {
  return Array.from({ length: to - from }, (_, index) => `r${from + index}`);
}

function listSnapshot(side: string, keys: readonly string[], reason: TruncationReason): Snapshot {
  const nodes = [
    createNode({ id: `${side}-main`, tag: 'main', migaKey: 'list' }),
    ...keys.map((key, index) =>
      createNode({
        id: `${side}-${key}`,
        tag: 'p',
        parentId: `${side}-main`,
        siblingIndex: index,
        migaKey: key,
        docRect: createRect({ y: index * 20, height: 20 }),
      }),
    ),
  ];
  return createSnapshot(nodes, {
    truncation: createTruncation(nodes.length, {
      truncated: reason !== 'none',
      reason,
      maxNodes: nodes.length,
    }),
  });
}

function idsOf(diff: ReturnType<typeof compareSnapshots>, kind: 'added' | 'removed'): string[] {
  return diff.changes
    .filter((change) => change.kind === kind)
    .map((change) => (change.before ?? change.after)?.id ?? '');
}

describe('compareSnapshots on truncated snapshots', () => {
  it.each<TruncationReason>(['max-nodes', 'max-time'])(
    'omits before nodes pushed past an after capture cut by %s',
    (reason) => {
      const before = listSnapshot('b', rows(0, 9), 'none');
      const after = listSnapshot('a', ['n0', 'n1', ...rows(0, 7)], reason);

      const diff = compareSnapshots(before, after);

      expect(idsOf(diff, 'removed')).toEqual([]);
      expect(idsOf(diff, 'added')).toEqual(['a-n0', 'a-n1']);
    },
  );

  it.each<TruncationReason>(['max-nodes', 'max-time'])(
    'omits after nodes that were past a before capture cut by %s',
    (reason) => {
      const before = listSnapshot('b', rows(0, 9), reason);
      const after = listSnapshot('a', rows(2, 15), 'none');

      const diff = compareSnapshots(before, after);

      expect(idsOf(diff, 'added')).toEqual([]);
      expect(idsOf(diff, 'removed')).toEqual(['b-r0', 'b-r1']);
    },
  );

  it('still reports a node deleted inside the range both truncated captures covered', () => {
    const before = listSnapshot('b', rows(0, 9), 'max-nodes');
    const after = listSnapshot('a', ['r0', 'r1', 'r2', ...rows(4, 10)], 'max-nodes');

    const diff = compareSnapshots(before, after);

    expect(idsOf(diff, 'removed')).toEqual(['b-r3']);
    expect(idsOf(diff, 'added')).toEqual([]);
    expect(diff.summary.removed).toBe(1);
  });

  it('does not treat a row moved above the cut as proof that later rows were covered', () => {
    const before = listSnapshot('b', rows(0, 9), 'none');
    const after = listSnapshot('a', ['n0', 'n1', 'r8', ...rows(0, 6)], 'max-nodes');

    const diff = compareSnapshots(before, after);

    expect(idsOf(diff, 'removed')).toEqual([]);
    expect(idsOf(diff, 'added')).toEqual(['a-n0', 'a-n1']);
  });

  it('flags rows before a cut row that may have moved up from the bottom as ambiguous', () => {
    const before = listSnapshot('b', rows(0, 10), 'none');
    const after = listSnapshot('a', ['r0', 'r1', 'r9'], 'max-nodes');

    const diff = compareSnapshots(before, after);

    const removed = diff.changes.filter((change) => change.kind === 'removed');
    expect(removed.map((change) => change.before?.id)).toEqual(rows(2, 9).map((row) => `b-${row}`));
    expect(removed.every((change) => change.ambiguous)).toBe(true);
  });

  it('reports a row deleted just above the last captured row, flagged ambiguous', () => {
    const before = listSnapshot('b', rows(0, 10), 'none');
    const after = listSnapshot('a', ['r0', 'r1', 'r2', 'r4'], 'max-nodes');

    const diff = compareSnapshots(before, after);

    expect(diff.changes.filter((change) => change.kind === 'removed')).toMatchObject([
      { before: { id: 'b-r3' }, ambiguous: true },
    ]);
  });

  it('reports a row added just above the last row a truncated before capture holds, flagged ambiguous', () => {
    const before = listSnapshot('b', rows(0, 5), 'max-nodes');
    const after = listSnapshot('a', [...rows(0, 4), 'n0', 'r4', 'r5'], 'none');

    const diff = compareSnapshots(before, after);

    expect(diff.changes.filter((change) => change.kind === 'added')).toMatchObject([
      { after: { id: 'a-n0' }, ambiguous: true },
    ]);
  });

  it('keeps reporting the last node removed under max-depth, which trims depth, not document order', () => {
    const before = listSnapshot('b', rows(0, 5), 'max-depth');
    const after = listSnapshot('a', rows(0, 4), 'max-depth');

    const diff = compareSnapshots(before, after);

    expect(idsOf(diff, 'removed')).toEqual(['b-r4']);
  });
});

const CARD_CHILD_TAGS = ['h3', 'p', 'span', 'button', 'div'] as const;

function cardKeys(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

// A remounted tree: every element is new, so only #root matches by id and the rest needs structure.
function cardTree(
  side: string,
  keys: readonly number[],
  heightOf: (key: number) => number = () => 120,
): NodeRecord[] {
  const root = createNode({
    id: `${side}-root`,
    tag: 'main',
    domId: 'root',
    docRect: createRect({ height: keys.reduce((sum, key) => sum + heightOf(key), 0) }),
  });
  let top = 0;
  const cardSignature = computeStructuralSignature({
    tag: 'section',
    ancestorTags: ['main'],
    role: null,
    classes: ['card'],
  });
  return keys.reduce<NodeRecord[]>(
    (nodes, key) => {
      const y = top;
      top += heightOf(key);
      const card = createNode({
        id: `${side}-card${key}`,
        tag: 'section',
        parentId: root.id,
        classes: ['card'],
        docRect: createRect({ y, height: heightOf(key) }),
        structuralSignature: cardSignature,
      });
      const children = CARD_CHILD_TAGS.map((tag, slot) =>
        createNode({
          id: `${card.id}-${tag}`,
          tag,
          parentId: card.id,
          classes: [`c-${tag}`],
          docRect: createRect({ y: y + slot * 24, height: 24 }),
          structuralSignature: computeStructuralSignature({
            tag,
            ancestorTags: ['main', 'section'],
            role: null,
            classes: [`c-${tag}`],
          }),
        }),
      );
      nodes.push(card, ...children);
      return nodes;
    },
    [root],
  );
}

function editNode(
  nodes: readonly NodeRecord[],
  id: string,
  edit: (node: NodeRecord) => NodeRecord,
): NodeRecord[] {
  return nodes.map((node) => (node.id === id ? edit(node) : node));
}

describe('compareSnapshots on remounted trees', () => {
  it.each([1000, 5000])(
    'reports no changes for an identical remounted tree of about %i nodes',
    (size) => {
      const keys = cardKeys(Math.floor(size / 6));
      const before = createSnapshot(cardTree('b', keys));
      const after = createSnapshot(cardTree('a', keys));

      const diff = compareSnapshots(before, after);

      expect(diff.changes).toEqual([]);
    },
  );

  it('reports one style edit inside a large remounted tree as that edit, with heuristic confidence', () => {
    const keys = cardKeys(166);
    const before = createSnapshot(cardTree('b', keys));
    const after = createSnapshot(
      editNode(cardTree('a', keys), 'a-card80-button', (node) => ({
        ...node,
        styles: createStyles({ color: 'rgb(255, 0, 0)' }),
      })),
    );

    const diff = compareSnapshots(before, after);

    expect(diff.summary).toMatchObject({ styleChanged: 1, total: 1 });
    expect(diff.changes[0]).toMatchObject({
      kind: 'style-changed',
      confidence: 'heuristic',
      selector: 'button#a-card80-button',
    });
  });

  it('matches a card whose classes changed inside a large remounted tree', () => {
    const keys = cardKeys(166);
    const before = createSnapshot(cardTree('b', keys));
    const after = createSnapshot(
      editNode(cardTree('a', keys), 'a-card80', (node) => ({
        ...node,
        classes: ['card', 'active'],
        structuralSignature: 'path=main>section|role=-|classes=active.card',
        styles: createStyles({ backgroundColor: 'rgb(0, 0, 255)' }),
      })),
    );

    const diff = compareSnapshots(before, after);

    expect(diff.summary).toMatchObject({ added: 0, removed: 0, styleChanged: 1, total: 1 });
  });

  it('reports one card removed from a large remounted list as one ambiguous removal', () => {
    const keys = cardKeys(166);
    const before = createSnapshot(cardTree('b', keys));
    const after = createSnapshot(
      cardTree(
        'a',
        keys.filter((key) => key !== 80),
      ),
    );

    const diff = compareSnapshots(before, after);

    expect(diff.summary).toMatchObject({ added: 0, removed: 1 + CARD_CHILD_TAGS.length, moved: 0 });
    const removedCard = diff.changes.find(
      (change) => change.kind === 'removed' && change.tag === 'section',
    );
    expect(removedCard?.ambiguous).toBe(true);
  });

  it('flags the children of an ambiguous removed card as ambiguous too', () => {
    const keys = cardKeys(166);
    const before = createSnapshot(cardTree('b', keys));
    const after = createSnapshot(
      cardTree(
        'a',
        keys.filter((key) => key !== 80),
      ),
    );

    const diff = compareSnapshots(before, after);

    const removed = diff.changes.filter((change) => change.kind === 'removed');
    expect(removed.map((change) => [change.tag, change.ambiguous])).toEqual([
      ['section', true],
      ...CARD_CHILD_TAGS.map((tag) => [tag, true]),
    ]);
  });

  it('doubts a child that came with a card, if the card may be the one that already had it', () => {
    const card = (id: string, index: number, tags: readonly string[]): NodeRecord[] => [
      createNode({
        id,
        tag: 'section',
        parentId: `${id[0]}-list`,
        siblingIndex: index,
        classes: ['card'],
        docRect: createRect({ y: index * 100, height: 90 }),
      }),
      ...tags.map((tag, child) =>
        createNode({ id: `${id}-${tag}`, tag, parentId: id, siblingIndex: child }),
      ),
    ];
    const list = (side: string, cards: readonly (readonly string[])[]): Snapshot =>
      createSnapshot([
        createNode({ id: `${side}-list`, tag: 'main', migaKey: 'list' }),
        ...cards.flatMap((tags, index) => card(`${side}-${index}`, index, tags)),
      ]);

    const diff = compareSnapshots(
      list('b', [
        ['h3', 'p'],
        ['h3', 'p', 'em'],
      ]),
      list('a', [['h3', 'em']]),
    );

    const isDoubted = (kind: string, tag: string): boolean | undefined =>
      diff.changes.find((change) => change.kind === kind && change.tag === tag)?.ambiguous;
    expect(isDoubted('added', 'em')).toBe(true);
    // No paragraph is left anywhere.
    expect(isDoubted('removed', 'p')).toBe(false);
  });

  it('keeps the cards after a removed one aligned when its neighbour has the same height', () => {
    const keys = cardKeys(200);
    const heightOf = (key: number): number => 50 + ((key === 21 ? 20 : key) % 7) * 10;
    const before = createSnapshot(cardTree('b', keys, heightOf));
    const after = createSnapshot(
      cardTree(
        'a',
        keys.filter((key) => key !== 20),
        heightOf,
      ),
    );

    const diff = compareSnapshots(before, after);

    // Cards 22-199 move up by the removed height; card 21 takes the removed slot unchanged.
    expect(diff.summary).toMatchObject({
      added: 0,
      removed: 1 + CARD_CHILD_TAGS.length,
      moved: 178,
      resized: 1,
    });
    const misaligned = diff.changes.filter(
      (change) =>
        change.kind === 'moved' && change.before?.id.slice(2) !== change.after?.id.slice(2),
    );
    expect(misaligned).toEqual([]);
  });

  it('pairs a few alike remounted rows in order when one is removed', () => {
    const keys = cardKeys(20);
    const before = createSnapshot(cardTree('b', keys, () => 24));
    const after = createSnapshot(
      cardTree(
        'a',
        keys.filter((key) => key !== 5),
        () => 24,
      ),
    );

    const diff = compareSnapshots(before, after);

    expect(diff.summary).toMatchObject({
      added: 0,
      removed: 1 + CARD_CHILD_TAGS.length,
      moved: 0,
    });
  });

  it.each([
    ['leaves', [0, 1, 2, 3], [0, 1, 3]],
    ['fills', [0, 1, 3], [0, 1, 2, 3]],
  ])(
    'never reports a certain move when a remounted row %s a fixed slot',
    (_, beforeKeys, afterKeys) => {
      const slots = (side: string, keys: readonly number[]): NodeRecord[] => [
        createNode({ id: `${side}-list`, tag: 'ul', domId: 'list' }),
        ...keys.map((key) =>
          createNode({
            id: `${side}-r${key}`,
            tag: 'li',
            parentId: `${side}-list`,
            docRect: createRect({ y: key * 20, height: 20 }),
            structuralSignature: 'path=ul>li|role=-|classes=',
          }),
        ),
      ];

      const diff = compareSnapshots(
        createSnapshot(slots('b', beforeKeys)),
        createSnapshot(slots('a', afterKeys)),
      );

      expect(diff.changes.filter((change) => !change.ambiguous)).toEqual([]);
    },
  );

  it('pins the removed card by size when remounted cards have different heights', () => {
    const keys = cardKeys(200);
    const heightOf = (key: number): number => 50 + (key % 7) * 10;
    const before = createSnapshot(cardTree('b', keys, heightOf));
    const after = createSnapshot(
      cardTree(
        'a',
        keys.filter((key) => key !== 20),
        heightOf,
      ),
    );

    const diff = compareSnapshots(before, after);

    expect(diff.summary).toMatchObject({
      added: 0,
      removed: 1 + CARD_CHILD_TAGS.length,
      resized: 1,
    });
    expect(idsOf(diff, 'removed')).toContain('b-card20');
  });

  it('matches a remounted page under a layout whose other children stayed the same elements', () => {
    const keys = cardKeys(166);
    const layout = (side: string): NodeRecord[] => {
      const [root, ...cards] = cardTree(side, keys);
      return [
        createNode({ id: `${side}-body`, tag: 'body', nodeRefId: 1 }),
        createNode({ id: `${side}-nav`, tag: 'nav', parentId: `${side}-body`, nodeRefId: 2 }),
        ...(root === undefined ? [] : [{ ...root, domId: null, parentId: `${side}-body` }]),
        ...cards,
      ];
    };

    const diff = compareSnapshots(createSnapshot(layout('b')), createSnapshot(layout('a')));

    expect(diff.changes).toEqual([]);
  });
});

describe('compareSnapshots on remounted lists with several alike rows inserted', () => {
  it('reports a child removed from a paired row as certain, away from the ambiguous insertion', () => {
    const list = (side: string, heights: readonly number[], iconRow: number): Snapshot => {
      let y = 0;
      const nodes = [createNode({ id: `${side}-ul`, tag: 'ul', migaKey: 'list' })];
      heights.forEach((height, index) => {
        nodes.push(
          createNode({
            id: `${side}-li${index}`,
            tag: 'li',
            parentId: `${side}-ul`,
            siblingIndex: index,
            docRect: createRect({ y, height }),
          }),
        );
        if (index === iconRow) {
          nodes.push(
            createNode({ id: `${side}-icon`, tag: 'svg', parentId: `${side}-li${index}` }),
          );
        }
        y += height;
      });
      return createSnapshot(nodes);
    };
    const row = (count: number, height: number): number[] =>
      Array.from({ length: count }, () => height);
    const before = list('b', row(30, 20), 10);
    const after = list('a', [...row(6, 20), ...row(9, 50), ...row(25, 20)], -1);

    const diff = compareSnapshots(before, after);

    expect(diff.changes.filter((change) => change.kind === 'removed')).toMatchObject([
      { before: { id: 'b-icon' }, ambiguous: false },
    ]);
  });
});
