import { describe, expect, it } from 'vitest';
import { compareSnapshots } from '@/core/diff';
import { groupDiffForReview } from '@/core/group';
import { createNode, createRect, createSnapshot, createStyles } from './fixtures';

describe('groupDiffForReview', () => {
  it('merges moved, resized, and style-changed deltas on the same element into one card with accurate deltas', () => {
    const before = createSnapshot([
      createNode({
        id: 'btn-b',
        tag: 'button',
        migaKey: 'primary-cta',
        selector: 'section.hero > button.cta',
        docRect: createRect({ x: 20, y: 40, width: 120, height: 40 }),
        styles: createStyles({
          paddingTop: '8px',
          paddingRight: '8px',
          paddingBottom: '8px',
          paddingLeft: '8px',
          backgroundColor: 'rgb(15, 23, 42)',
        }),
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'btn-a',
        tag: 'button',
        migaKey: 'primary-cta',
        selector: 'section.hero > button.cta',
        docRect: createRect({ x: 20, y: 58, width: 136, height: 56 }),
        styles: createStyles({
          paddingTop: '16px',
          paddingRight: '16px',
          paddingBottom: '16px',
          paddingLeft: '16px',
          backgroundColor: 'rgb(37, 99, 235)',
        }),
      }),
    ]);

    const diff = compareSnapshots(before, after, { settleReason: 'settled' });
    const grouped = groupDiffForReview(diff);

    expect(grouped.totalElements).toBe(1);
    expect(grouped.uniformShifts).toEqual([]);
    expect(grouped.primary).toHaveLength(1);

    const card = grouped.primary[0];
    expect(card?.label).toBe('primary-cta');
    expect(card?.primaryKind).toBe('style-changed');
    expect(card?.kinds).toEqual(['style-changed', 'resized', 'moved']);
    expect(card?.changeIds).toHaveLength(3);
    expect(card?.dx).toBe(0);
    expect(card?.dy).toBe(18);
    expect(card?.dw).toBe(16);
    expect(card?.dh).toBe(16);
    expect(card?.confidence).toBe('explicit-key');
    expect(card?.summaryChips).toContain('Padding 8px → 16px');
    expect(card?.summaryChips).toContain('Background rgb(15, 23, 42) → rgb(37, 99, 235)');
    expect(card?.summaryChips).toContain('Size +16×16px');
    expect(card?.summaryChips).toContain('Moved ↓ 18px');
    expect(card?.summaryChips.join(' ')).not.toContain('0px');
  });

  it('never emits 0px chips for single-axis moves or resizes and keeps stable non-index group IDs', () => {
    const before = createSnapshot([
      createNode({
        id: 'node-42',
        tag: 'aside',
        domId: 'sidebar',
        selector: 'main > aside#sidebar',
        docRect: createRect({ x: 0, y: 0, width: 240, height: 600 }),
      }),
      createNode({
        id: 'node-99',
        tag: 'div',
        selector: 'main > div.toast',
        classes: ['toast'],
        docRect: createRect({ x: 100, y: 20, width: 200, height: 48 }),
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'node-7',
        tag: 'aside',
        domId: 'sidebar',
        selector: 'main > aside#sidebar',
        docRect: createRect({ x: 0, y: 0, width: 280, height: 600 }),
      }),
      createNode({
        id: 'node-8',
        tag: 'div',
        selector: 'main > div.toast',
        classes: ['toast'],
        docRect: createRect({ x: 88, y: 20, width: 200, height: 48 }),
      }),
    ]);

    const diff = compareSnapshots(before, after);
    const grouped = groupDiffForReview(diff);

    expect(grouped.primary).toHaveLength(2);
    const [resizedCard, movedCard] = grouped.primary;
    expect(resizedCard?.primaryKind).toBe('resized');
    expect(resizedCard?.label).toBe('#sidebar');
    expect(resizedCard?.id).not.toContain('node-42');
    expect(resizedCard?.id).not.toContain('node-7');
    expect(resizedCard?.summaryChips).toEqual(['Width +40px']);

    expect(movedCard?.primaryKind).toBe('moved');
    expect(movedCard?.label).toBe('div.toast');
    expect(movedCard?.id).not.toContain('node-99');
    expect(movedCard?.id).not.toContain('node-8');
    expect(movedCard?.summaryChips).toEqual(['Moved ← 12px']);
  });

  it('folds >= 3 uniform position-only shifts while keeping < 3 and style/resized elements in primary', () => {
    const before = createSnapshot([
      createNode({
        id: 'b-header',
        tag: 'div',
        migaKey: 'banner',
        selector: 'div.banner',
        docRect: createRect({ x: 0, y: 0, width: 400, height: 50 }),
      }),
      // 3 position-only siblings shifted up by 26px
      createNode({
        id: 'b-1',
        tag: 'p',
        migaKey: 'item-1',
        selector: 'main > p.item-1',
        docRect: createRect({ x: 0, y: 60, width: 300, height: 24 }),
      }),
      createNode({
        id: 'b-2',
        tag: 'p',
        migaKey: 'item-2',
        selector: 'main > p.item-2',
        docRect: createRect({ x: 0, y: 90, width: 300, height: 24 }),
      }),
      createNode({
        id: 'b-3',
        tag: 'p',
        migaKey: 'item-3',
        selector: 'main > p.item-3',
        docRect: createRect({ x: 0, y: 120, width: 300, height: 24 }),
      }),
      // 1 sibling that ALSO changed marginTop (must NOT be folded!)
      createNode({
        id: 'b-4',
        tag: 'p',
        migaKey: 'item-4',
        selector: 'main > p.item-4',
        docRect: createRect({ x: 0, y: 150, width: 300, height: 24 }),
        styles: createStyles({ marginTop: '8px' }),
      }),
      // Only 2 elements shifted right by 12px (below default cluster size 3 -> stay in primary)
      createNode({
        id: 'b-5',
        tag: 'span',
        migaKey: 'chip-1',
        selector: 'aside > span.chip-1',
        docRect: createRect({ x: 10, y: 200, width: 60, height: 20 }),
      }),
      createNode({
        id: 'b-6',
        tag: 'span',
        migaKey: 'chip-2',
        selector: 'aside > span.chip-2',
        docRect: createRect({ x: 80, y: 200, width: 60, height: 20 }),
      }),
    ]);

    const after = createSnapshot([
      // banner removed!
      createNode({
        id: 'a-1',
        tag: 'p',
        migaKey: 'item-1',
        selector: 'main > p.item-1',
        docRect: createRect({ x: 0, y: 34, width: 300, height: 24 }),
      }),
      createNode({
        id: 'a-2',
        tag: 'p',
        migaKey: 'item-2',
        selector: 'main > p.item-2',
        docRect: createRect({ x: 0, y: 64, width: 300, height: 24 }),
      }),
      createNode({
        id: 'a-3',
        tag: 'p',
        migaKey: 'item-3',
        selector: 'main > p.item-3',
        docRect: createRect({ x: 0, y: 94, width: 300, height: 24 }),
      }),
      createNode({
        id: 'a-4',
        tag: 'p',
        migaKey: 'item-4',
        selector: 'main > p.item-4',
        docRect: createRect({ x: 0, y: 124, width: 300, height: 24 }),
        styles: createStyles({ marginTop: '20px' }),
      }),
      createNode({
        id: 'a-5',
        tag: 'span',
        migaKey: 'chip-1',
        selector: 'aside > span.chip-1',
        docRect: createRect({ x: 22, y: 200, width: 60, height: 20 }),
      }),
      createNode({
        id: 'a-6',
        tag: 'span',
        migaKey: 'chip-2',
        selector: 'aside > span.chip-2',
        docRect: createRect({ x: 92, y: 200, width: 60, height: 20 }),
      }),
    ]);

    const diff = compareSnapshots(before, after);
    const grouped = groupDiffForReview(diff);

    expect(grouped.totalElements).toBe(7);
    expect(grouped.uniformShifts).toHaveLength(1);
    expect(grouped.uniformShifts[0]?.dx).toBe(0);
    expect(grouped.uniformShifts[0]?.dy).toBe(-26);
    expect(grouped.uniformShifts[0]?.label).toBe('3 elements shifted ↑ 26px');
    expect(grouped.uniformShifts[0]?.items.map((item) => item.label)).toEqual([
      'item-1',
      'item-2',
      'item-3',
    ]);

    // Primary order: removed -> added -> style-changed -> resized -> moved
    expect(grouped.primary.map((item) => [item.label, item.primaryKind])).toEqual([
      ['banner', 'removed'],
      ['item-4', 'style-changed'],
      ['chip-1', 'moved'],
      ['chip-2', 'moved'],
    ]);
  });

  it('disambiguates colliding labels with a compact parent hint only when labels collide', () => {
    const before = createSnapshot([
      createNode({
        id: 'b-h',
        tag: 'button',
        classes: ['cta'],
        selector: 'header > button.cta',
        docRect: createRect({ x: 0, y: 0, width: 100, height: 36 }),
      }),
      createNode({
        id: 'b-f',
        tag: 'button',
        classes: ['cta'],
        selector: 'footer > button.cta',
        docRect: createRect({ x: 0, y: 500, width: 100, height: 36 }),
      }),
      createNode({
        id: 'b-u',
        tag: 'a',
        role: 'link',
        selector: 'nav > a',
        docRect: createRect({ x: 0, y: 50, width: 80, height: 20 }),
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'a-h',
        tag: 'button',
        classes: ['cta'],
        selector: 'header > button.cta',
        docRect: createRect({ x: 0, y: 0, width: 120, height: 36 }),
      }),
      createNode({
        id: 'a-f',
        tag: 'button',
        classes: ['cta'],
        selector: 'footer > button.cta',
        docRect: createRect({ x: 0, y: 500, width: 120, height: 36 }),
      }),
      createNode({
        id: 'a-u',
        tag: 'a',
        role: 'link',
        selector: 'nav > a',
        docRect: createRect({ x: 0, y: 50, width: 96, height: 20 }),
      }),
    ]);

    const diff = compareSnapshots(before, after);
    const grouped = groupDiffForReview(diff);

    const labels = grouped.primary.map((group) => group.label);
    expect(labels).toContain('button.cta in header');
    expect(labels).toContain('button.cta in footer');
    // Unique label does NOT get an unnecessary parent hint
    expect(labels).toContain('a[link]');
    expect(labels.some((label) => label.includes('in nav'))).toBe(false);
  });

  it('excludes derivedFromAncestorId shifts and keeps added/removed nodes with identical snapshot IDs separate', () => {
    const before = createSnapshot([
      createNode({
        id: 'node-0',
        tag: 'section',
        migaKey: 'panel',
        selector: 'section.panel',
        docRect: createRect({ x: 0, y: 10, width: 300, height: 100 }),
      }),
      createNode({
        id: 'node-1',
        tag: 'p',
        parentId: 'node-0',
        migaKey: 'copy',
        selector: 'section.panel > p',
        docRect: createRect({ x: 10, y: 20, width: 200, height: 20 }),
      }),
      createNode({
        id: 'node-2',
        tag: 'div',
        role: 'banner',
        selector: 'div.old-banner',
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'node-0',
        tag: 'section',
        migaKey: 'panel',
        selector: 'section.panel',
        docRect: createRect({ x: 0, y: 40, width: 300, height: 100 }),
      }),
      createNode({
        id: 'node-1',
        tag: 'p',
        parentId: 'node-0',
        migaKey: 'copy',
        selector: 'section.panel > p',
        docRect: createRect({ x: 10, y: 50, width: 200, height: 20 }),
      }),
      createNode({
        id: 'node-2',
        tag: 'button',
        selector: 'button.new-btn',
      }),
    ]);

    const diff = compareSnapshots(before, after);
    const grouped = groupDiffForReview(diff);

    // node-1's derived move is excluded; node-2 removed and node-2 added are separate cards!
    expect(grouped.totalElements).toBe(3);
    expect(grouped.primary.map((item) => item.primaryKind)).toEqual(['removed', 'added', 'moved']);
    expect(grouped.primary[0]?.summaryChips).toEqual(['Removed banner']);
    expect(grouped.primary[1]?.summaryChips).toEqual(['Added button']);
    expect(grouped.primary[2]?.label).toBe('panel');
  });

  it('formats diagonal uniform shifts within tolerance and collapses uniform margin while keeping single-side padding explicit', () => {
    const before = createSnapshot([
      createNode({
        id: 'b-box',
        tag: 'div',
        migaKey: 'card',
        selector: 'div.card',
        styles: createStyles({
          marginTop: '4px',
          marginRight: '4px',
          marginBottom: '4px',
          marginLeft: '4px',
          paddingTop: '8px',
        }),
      }),
      ...['a', 'b', 'c', 'd'].map((suffix, i) =>
        createNode({
          id: `b-${suffix}`,
          tag: 'li',
          migaKey: `row-${suffix}`,
          selector: `ul > li.row-${suffix}`,
          docRect: createRect({ x: 10, y: i * 30, width: 100, height: 20 }),
        }),
      ),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'a-box',
        tag: 'div',
        migaKey: 'card',
        selector: 'div.card',
        styles: createStyles({
          marginTop: '12px',
          marginRight: '12px',
          marginBottom: '12px',
          marginLeft: '12px',
          paddingTop: '16px',
        }),
      }),
      ...['a', 'b', 'c', 'd'].map((suffix, i) =>
        createNode({
          id: `a-${suffix}`,
          tag: 'li',
          migaKey: `row-${suffix}`,
          selector: `ul > li.row-${suffix}`,
          docRect: createRect({
            x: 22 + (i === 3 ? 0.5 : 0),
            y: i * 30 + 8,
            width: 100,
            height: 20,
          }),
        }),
      ),
    ]);

    const diff = compareSnapshots(before, after);
    const grouped = groupDiffForReview(diff);

    expect(grouped.primary[0]?.summaryChips).toEqual([
      'Padding top 8px → 16px',
      'Margin 4px → 12px',
    ]);
    expect(grouped.uniformShifts).toHaveLength(1);
    expect(grouped.uniformShifts[0]?.label).toBe('4 elements shifted → 12px, ↓ 8px');
  });
});
