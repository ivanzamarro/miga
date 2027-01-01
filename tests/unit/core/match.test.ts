import { describe, expect, it } from 'vitest';
import { computeStructuralSignature } from '@/core/identity';
import { matchNodes } from '@/core/match';
import { createNode, createRect } from './fixtures';

// Not wall time: on a busy machine the process waits for its turn longer than it works.
function cpuMs(since: NodeJS.CpuUsage): number {
  const { user, system } = process.cpuUsage(since);
  return (user + system) / 1000;
}

describe('matchNodes deterministic tiers', () => {
  it('matches Tier 1 unique migaKey before domId, nodeRefId, and heuristic', () => {
    const before = [createNode({ id: 'b1', migaKey: 'hero', domId: 'old-id', nodeRefId: 1 })];
    const after = [createNode({ id: 'a1', migaKey: 'hero', domId: 'new-id', nodeRefId: 2 })];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(1);
    expect(result.matched[0]?.confidence).toBe('explicit-key');
    expect(result.matched[0]?.before.id).toBe('b1');
    expect(result.matched[0]?.after.id).toBe('a1');
    expect(result.unmatchedBefore).toHaveLength(0);
    expect(result.unmatchedAfter).toHaveLength(0);
  });

  it('matches Tier 2 unique domId when migaKey is absent', () => {
    const before = [createNode({ id: 'b1', domId: 'checkout-btn', nodeRefId: 1 })];
    const after = [createNode({ id: 'a1', domId: 'checkout-btn', nodeRefId: 2 })];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(1);
    expect(result.matched[0]?.confidence).toBe('unique-id');
  });

  it('matches Tier 3 same-session nodeRefId when keys and ids are absent', () => {
    const before = [createNode({ id: 'b1', nodeRefId: 10, docRect: createRect({ y: 0 }) })];
    const after = [createNode({ id: 'a1', nodeRefId: 10, docRect: createRect({ y: 400 }) })];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(1);
    expect(result.matched[0]?.confidence).toBe('node-ref');
  });

  it('never treats duplicate migaKey or duplicate domId as unique matches', () => {
    const before = [
      createNode({ id: 'b1', migaKey: 'dup', domId: 'dup-id', nodeRefId: 101 }),
      createNode({ id: 'b2', migaKey: 'dup', domId: 'dup-id', nodeRefId: 102 }),
    ];
    const after = [
      createNode({ id: 'a1', migaKey: 'dup', domId: 'dup-id', nodeRefId: 102 }),
      createNode({ id: 'a2', migaKey: 'dup', domId: 'dup-id', nodeRefId: 101 }),
    ];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(2);
    expect(result.matched.every((pair) => pair.confidence === 'node-ref')).toBe(true);
    const pairByBefore = new Map(result.matched.map((pair) => [pair.before.id, pair.after.id]));
    expect(pairByBefore.get('b1')).toBe('a2');
    expect(pairByBefore.get('b2')).toBe('a1');
  });

  it('matches reordered siblings with distinct classes via Tier 4 heuristic rather than sibling index', () => {
    const parentBefore = createNode({ id: 'p-before', tag: 'section', migaKey: 'list' });
    const parentAfter = createNode({ id: 'p-after', tag: 'section', migaKey: 'list' });
    const sigA = computeStructuralSignature({
      tag: 'article',
      ancestorTags: ['section'],
      role: null,
      classes: ['card', 'card-alpha'],
    });
    const sigB = computeStructuralSignature({
      tag: 'article',
      ancestorTags: ['section'],
      role: null,
      classes: ['card', 'card-beta'],
    });
    const before = [
      parentBefore,
      createNode({
        id: 'b-alpha',
        tag: 'article',
        parentId: 'p-before',
        siblingIndex: 0,
        classes: ['card', 'card-alpha'],
        docRect: createRect({ y: 0 }),
        structuralSignature: sigA,
      }),
      createNode({
        id: 'b-beta',
        tag: 'article',
        parentId: 'p-before',
        siblingIndex: 1,
        classes: ['card', 'card-beta'],
        docRect: createRect({ y: 120 }),
        structuralSignature: sigB,
      }),
    ];
    const after = [
      parentAfter,
      createNode({
        id: 'a-beta',
        tag: 'article',
        parentId: 'p-after',
        siblingIndex: 0,
        classes: ['card', 'card-beta'],
        docRect: createRect({ y: 0 }),
        structuralSignature: sigB,
      }),
      createNode({
        id: 'a-alpha',
        tag: 'article',
        parentId: 'p-after',
        siblingIndex: 1,
        classes: ['card', 'card-alpha'],
        docRect: createRect({ y: 120 }),
        structuralSignature: sigA,
      }),
    ];

    const result = matchNodes(before, after);

    const heuristicPairs = result.matched.filter((pair) => pair.confidence === 'heuristic');
    const pairByBefore = new Map(heuristicPairs.map((pair) => [pair.before.id, pair.after.id]));
    expect(heuristicPairs).toHaveLength(2);
    expect(pairByBefore.get('b-alpha')).toBe('a-alpha');
    expect(pairByBefore.get('b-beta')).toBe('a-beta');
  });

  it('refuses to fabricate a match on ambiguous equidistant siblings and flags them ambiguous', () => {
    const parentBefore = createNode({ id: 'ul-b', tag: 'ul', migaKey: 'menu' });
    const parentAfter = createNode({ id: 'ul-a', tag: 'ul', migaKey: 'menu' });
    const sig = computeStructuralSignature({
      tag: 'li',
      ancestorTags: ['ul'],
      role: null,
      classes: ['item'],
    });
    const before = [
      parentBefore,
      createNode({
        id: 'li-b1',
        tag: 'li',
        parentId: 'ul-b',
        siblingIndex: 0,
        classes: ['item'],
        docRect: createRect({ y: 0, height: 30 }),
        structuralSignature: sig,
      }),
      createNode({
        id: 'li-b2',
        tag: 'li',
        parentId: 'ul-b',
        siblingIndex: 1,
        classes: ['item'],
        docRect: createRect({ y: 40, height: 30 }),
        structuralSignature: sig,
      }),
    ];
    const after = [
      parentAfter,
      createNode({
        id: 'li-a1',
        tag: 'li',
        parentId: 'ul-a',
        siblingIndex: 0,
        classes: ['item'],
        docRect: createRect({ y: 20, height: 30 }),
        structuralSignature: sig,
      }),
    ];

    const result = matchNodes(before, after);

    expect(result.matched.map((pair) => pair.before.id)).toEqual(['ul-b']);
    expect(result.unmatchedBefore.map((node) => node.id)).toEqual(['li-b1', 'li-b2']);
    expect(result.unmatchedAfter.map((node) => node.id)).toEqual(['li-a1']);
    expect(result.ambiguousBeforeIds.has('li-b1')).toBe(true);
    expect(result.ambiguousBeforeIds.has('li-b2')).toBe(true);
    expect(result.ambiguousAfterIds.has('li-a1')).toBe(true);
  });

  it('leaves clearly unrelated far-apart nodes unmatched without marking them ambiguous', () => {
    const before = [
      createNode({
        id: 'b1',
        tag: 'div',
        parentId: 'other-before',
        docRect: createRect({ x: 0, y: 0, width: 40, height: 20 }),
        structuralSignature: 'path=header>div|role=-|classes=',
      }),
    ];
    const after = [
      createNode({
        id: 'a1',
        tag: 'div',
        parentId: 'other-after',
        docRect: createRect({ x: 900, y: 700, width: 600, height: 400 }),
        structuralSignature: 'path=footer>div|role=-|classes=',
      }),
    ];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(0);
    expect(result.unmatchedBefore).toHaveLength(1);
    expect(result.unmatchedAfter).toHaveLength(1);
    expect(result.ambiguousBeforeIds.size).toBe(0);
    expect(result.ambiguousAfterIds.size).toBe(0);
  });

  it('never matches nodes of different tags in heuristic tier', () => {
    const before = [
      createNode({ id: 'b1', tag: 'button', classes: ['cta'], docRect: createRect() }),
    ];
    const after = [createNode({ id: 'a1', tag: 'a', classes: ['cta'], docRect: createRect() })];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(0);
    expect(result.unmatchedBefore).toHaveLength(1);
    expect(result.unmatchedAfter).toHaveLength(1);
  });

  it('handles 500 heterogeneous nodes deterministically without mismatches', () => {
    const tags = ['div', 'section', 'article', 'button', 'span', 'p', 'li', 'h2'];
    const before = Array.from({ length: 500 }, (_, i) => {
      const tag = tags[i % tags.length] ?? 'div';
      return createNode({
        id: `b-${i}`,
        tag,
        nodeRefId: i < 400 ? i + 1 : null,
        classes: [`cls-${i}`],
        docRect: createRect({ y: i * 40 }),
        structuralSignature: `path=main>${tag}|role=-|classes=cls-${i}`,
      });
    });
    const after = Array.from({ length: 500 }, (_, i) => {
      const tag = tags[i % tags.length] ?? 'div';
      return createNode({
        id: `a-${i}`,
        tag,
        nodeRefId: i < 400 ? i + 1 : null,
        classes: [`cls-${i}`],
        docRect: createRect({ y: i * 40 }),
        structuralSignature: `path=main>${tag}|role=-|classes=cls-${i}`,
      });
    });

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(500);
    expect(result.unmatchedBefore).toHaveLength(0);
    expect(result.unmatchedAfter).toHaveLength(0);
  });

  it('never uses sibling index alone to pair identical overlapping nodes', () => {
    const sig = computeStructuralSignature({
      tag: 'div',
      ancestorTags: ['main'],
      role: null,
      classes: ['tile'],
    });
    const before = [
      createNode({
        id: 'b0',
        tag: 'div',
        siblingIndex: 0,
        classes: ['tile'],
        docRect: createRect({ x: 10, y: 10 }),
        structuralSignature: sig,
      }),
      createNode({
        id: 'b1',
        tag: 'div',
        siblingIndex: 1,
        classes: ['tile'],
        docRect: createRect({ x: 10, y: 10 }),
        structuralSignature: sig,
      }),
    ];
    const after = [
      createNode({
        id: 'a0',
        tag: 'div',
        siblingIndex: 0,
        classes: ['tile'],
        docRect: createRect({ x: 10, y: 10 }),
        structuralSignature: sig,
      }),
      createNode({
        id: 'a1',
        tag: 'div',
        siblingIndex: 1,
        classes: ['tile'],
        docRect: createRect({ x: 10, y: 10 }),
        structuralSignature: sig,
      }),
    ];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(0);
    expect(result.ambiguousBeforeIds.size).toBe(2);
    expect(result.ambiguousAfterIds.size).toBe(2);
  });

  it('does not mark a cleanly deleted sibling ambiguous when the surviving sibling matches clearly', () => {
    const parentBefore = createNode({ id: 'p-b', tag: 'div', migaKey: 'grid' });
    const parentAfter = createNode({ id: 'p-a', tag: 'div', migaKey: 'grid' });
    const before = [
      parentBefore,
      createNode({
        id: 'b-keep',
        tag: 'div',
        parentId: 'p-b',
        classes: ['keep-card'],
        docRect: createRect({ y: 0 }),
        structuralSignature: 'path=div>div|role=-|classes=keep-card',
      }),
      createNode({
        id: 'b-drop',
        tag: 'div',
        parentId: 'p-b',
        classes: ['drop-card'],
        docRect: createRect({ y: 60 }),
        structuralSignature: 'path=div>div|role=-|classes=drop-card',
      }),
    ];
    const after = [
      parentAfter,
      createNode({
        id: 'a-keep',
        tag: 'div',
        parentId: 'p-a',
        classes: ['keep-card'],
        docRect: createRect({ y: 0 }),
        structuralSignature: 'path=div>div|role=-|classes=keep-card',
      }),
    ];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(2);
    expect(result.unmatchedBefore.map((node) => node.id)).toEqual(['b-drop']);
    expect(result.ambiguousBeforeIds.size).toBe(0);
  });

  it('matches swapped siblings distinguished only by ARIA role', () => {
    const parentBefore = createNode({ id: 'p-b', tag: 'div', migaKey: 'tabs' });
    const parentAfter = createNode({ id: 'p-a', tag: 'div', migaKey: 'tabs' });
    const before = [
      parentBefore,
      createNode({
        id: 'b-tab',
        tag: 'div',
        parentId: 'p-b',
        role: 'tab',
        docRect: createRect({ y: 0 }),
        structuralSignature: 'path=div>div|role=tab|classes=',
      }),
      createNode({
        id: 'b-panel',
        tag: 'div',
        parentId: 'p-b',
        role: 'tabpanel',
        docRect: createRect({ y: 100 }),
        structuralSignature: 'path=div>div|role=tabpanel|classes=',
      }),
    ];
    const after = [
      parentAfter,
      createNode({
        id: 'a-panel',
        tag: 'div',
        parentId: 'p-a',
        role: 'tabpanel',
        docRect: createRect({ y: 0 }),
        structuralSignature: 'path=div>div|role=tabpanel|classes=',
      }),
      createNode({
        id: 'a-tab',
        tag: 'div',
        parentId: 'p-a',
        role: 'tab',
        docRect: createRect({ y: 100 }),
        structuralSignature: 'path=div>div|role=tab|classes=',
      }),
    ];

    const result = matchNodes(before, after);

    const heuristicPairs = result.matched.filter((pair) => pair.confidence === 'heuristic');
    const byBefore = new Map(heuristicPairs.map((pair) => [pair.before.id, pair.after.id]));
    expect(byBefore.get('b-tab')).toBe('a-tab');
    expect(byBefore.get('b-panel')).toBe('a-panel');
  });

  it('leaves new and removed siblings of a kept sibling to the heuristic, not sibling order', () => {
    const before = [
      createNode({ id: 'b-app', tag: 'div', domId: 'app', nodeRefId: 1 }),
      createNode({ id: 'b-card', tag: 'div', parentId: 'b-app', nodeRefId: 2 }),
      createNode({ id: 'b-banner', tag: 'div', parentId: 'b-app', docRect: createRect({ y: 80 }) }),
    ];
    const after = [
      createNode({ id: 'a-app', tag: 'div', domId: 'app', nodeRefId: 1 }),
      createNode({ id: 'a-card', tag: 'div', parentId: 'a-app', nodeRefId: 2 }),
      createNode({ id: 'a-item', tag: 'div', parentId: 'a-app', docRect: createRect({ y: 136 }) }),
    ];

    const result = matchNodes(before, after);

    expect(result.unmatchedBefore.map((node) => node.id)).toEqual(['b-banner']);
    expect(result.unmatchedAfter.map((node) => node.id)).toEqual(['a-item']);
  });

  it('never pairs siblings with different explicit keys by sibling order', () => {
    const before = [
      createNode({ id: 'b-app', tag: 'div', migaKey: 'app' }),
      createNode({
        id: 'b-banner',
        tag: 'div',
        parentId: 'b-app',
        migaKey: 'banner',
        docRect: createRect({ y: 80 }),
      }),
    ];
    const after = [
      createNode({ id: 'a-app', tag: 'div', migaKey: 'app' }),
      createNode({
        id: 'a-item',
        tag: 'div',
        parentId: 'a-app',
        migaKey: 'item',
        docRect: createRect({ y: 136 }),
      }),
    ];

    const result = matchNodes(before, after);

    expect(result.matched.map((pair) => pair.before.id)).toEqual(['b-app']);
  });

  it('never pairs children of an unmatched parent with root-level nodes by sibling order', () => {
    const before = [
      createNode({ id: 'b-aside', tag: 'aside' }),
      createNode({ id: 'b-child', tag: 'p', parentId: 'b-aside' }),
    ];
    const after = [createNode({ id: 'a-root-p', tag: 'p' })];

    const result = matchNodes(before, after);

    expect(result.matched).toHaveLength(0);
  });

  it('handles 600 unmatched same-tag nodes quickly and deterministically without quadratic blowup', () => {
    const identicalSig = 'path=main>div|role=-|classes=row';
    const identicalBefore = Array.from({ length: 600 }, (_, i) =>
      createNode({
        id: `ib-${i}`,
        tag: 'div',
        classes: ['row'],
        docRect: createRect({ y: i * 24 }),
        structuralSignature: identicalSig,
      }),
    );
    const identicalAfter = Array.from({ length: 600 }, (_, i) =>
      createNode({
        id: `ia-${i}`,
        tag: 'div',
        classes: ['row'],
        docRect: createRect({ y: i * 24 }),
        structuralSignature: identicalSig,
      }),
    );

    const startIdentical = process.cpuUsage();
    const identicalResult = matchNodes(identicalBefore, identicalAfter);
    const identicalMs = cpuMs(startIdentical);

    expect(identicalMs).toBeLessThan(100);
    expect(identicalResult.matched).toHaveLength(0);
    expect(identicalResult.unmatchedBefore).toHaveLength(600);
    expect(identicalResult.unmatchedAfter).toHaveLength(600);
    expect(identicalResult.ambiguousBeforeIds.size).toBe(600);
    expect(identicalResult.ambiguousAfterIds.size).toBe(600);

    const distinctBefore = Array.from({ length: 600 }, (_, i) =>
      createNode({
        id: `db-${i}`,
        tag: 'div',
        classes: [`item-${i}`],
        docRect: createRect({ y: i * 24 }),
        structuralSignature: `path=main>div|role=-|classes=item-${i}`,
      }),
    );
    const distinctAfter = Array.from({ length: 600 }, (_, i) =>
      createNode({
        id: `da-${i}`,
        tag: 'div',
        classes: [`item-${i}`],
        docRect: createRect({ y: i * 24 + 4 }),
        structuralSignature: `path=main>div|role=-|classes=item-${i}`,
      }),
    );

    const startDistinct = process.cpuUsage();
    const distinctResult = matchNodes(distinctBefore, distinctAfter);
    const distinctMs = cpuMs(startDistinct);

    expect(distinctMs).toBeLessThan(100);
    expect(distinctResult.matched).toHaveLength(600);
    expect(distinctResult.unmatchedBefore).toHaveLength(0);
    expect(distinctResult.unmatchedAfter).toHaveLength(0);
  });
});
