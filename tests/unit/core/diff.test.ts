import { describe, expect, it } from 'vitest';
import { compareSnapshots } from '@/core/diff';
import { computeStructuralSignature } from '@/core/identity';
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
