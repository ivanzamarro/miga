// Style coverage: conditional properties, pseudo-elements, inherited echoes, and animated nodes.
import { describe, expect, it } from 'vitest';
import { compareSnapshots } from '@/core/diff';
import { exportAgentPrompt, exportTextSummary } from '@/core/export';
import { formatStyleRows, groupDiffForReview } from '@/core/group';
import type { NodeRecord, StyleSnapshot } from '@/core/types';
import { createNode, createRect, createSnapshot, createStyles } from './fixtures';

function keyed(
  key: string,
  parentId: string | null,
  styles: Partial<StyleSnapshot>,
  overrides: Partial<NodeRecord> = {},
): NodeRecord {
  return createNode({
    id: key,
    migaKey: key,
    parentId,
    styles: createStyles(styles),
    ...overrides,
  });
}

describe('style coverage', () => {
  it('reports paint and interaction styles that geometry cannot show', () => {
    const before = keyed('cta', null, { opacity: '1', boxShadow: 'none', pointerEvents: 'auto' });
    const after = keyed('cta', null, { opacity: '0.4', boxShadow: 'none', pointerEvents: 'none' });

    const diff = compareSnapshots(createSnapshot([before]), createSnapshot([after]));

    expect(diff.changes.map((change) => change.styleDeltas)).toEqual([
      [
        { property: 'opacity', before: '1', after: '0.4' },
        { property: 'pointerEvents', before: 'auto', after: 'none' },
      ],
    ]);
  });

  it('says nothing about a property that only one snapshot recorded', () => {
    const before = keyed('hero', null, { backgroundImage: 'none' });
    const after = keyed('hero', null, { backgroundImage: 'none', backgroundSize: 'cover' });

    const diff = compareSnapshots(createSnapshot([before]), createSnapshot([after]));

    expect(diff.changes).toEqual([]);
  });

  it('reports a pseudo-element that appears, changes, or disappears', () => {
    const dot = { '::after content': 'present', '::after backgroundColor': 'rgb(255, 0, 0)' };
    const plain = createSnapshot([keyed('bell', null, {})]);
    const red = createSnapshot([keyed('bell', null, dot)]);
    const blue = createSnapshot([
      keyed('bell', null, { ...dot, '::after backgroundColor': 'rgb(0, 0, 255)' }),
    ]);
    const deltas = (a: typeof plain, b: typeof plain) =>
      compareSnapshots(a, b).changes.flatMap((change) => change.styleDeltas);

    expect(deltas(plain, red)).toEqual([
      { property: '::after content', before: 'none', after: 'present' },
    ]);
    expect(deltas(red, blue)).toEqual([
      {
        property: '::after backgroundColor',
        before: 'rgb(255, 0, 0)',
        after: 'rgb(0, 0, 255)',
      },
    ]);
    expect(deltas(red, plain)).toEqual([
      { property: '::after content', before: 'present', after: 'none' },
    ]);
  });

  it('folds an inherited change into the ancestor that started it', () => {
    const page = (font: string, ownBackground: string) =>
      createSnapshot([
        keyed('page', null, { fontFamily: font, '::before color': 'red' }),
        keyed('card', 'page', { fontFamily: font, backgroundColor: ownBackground }),
        keyed('title', 'card', { fontFamily: font }),
        keyed('code', 'card', { fontFamily: 'monospace' }),
      ]);

    const diff = compareSnapshots(page('Arial', 'white'), page('Inter', 'black'));
    const origin = diff.changes.find((change) => change.after?.migaKey === 'page');
    const derived = diff.changes.filter((change) => change.derivedFromAncestorId !== null);
    const card = diff.changes.find(
      (change) => change.after?.migaKey === 'card' && change.derivedFromAncestorId === null,
    );

    expect(derived.map((change) => [change.after?.migaKey, change.derivedFromAncestorId])).toEqual([
      ['card', origin?.id],
      ['title', origin?.id],
    ]);
    expect(card?.styleDeltas).toEqual([
      { property: 'backgroundColor', before: 'white', after: 'black' },
    ]);
    expect(new Set(diff.changes.map((change) => change.id)).size).toBe(diff.changes.length);
    expect(diff.summary).toMatchObject({ styleChanged: 2, derivedStyles: 2, total: 2 });
    expect(groupDiffForReview(diff).primary.map((group) => group.label)).toEqual(['page', 'card']);
    expect(exportTextSummary(diff)).toContain(
      'fontFamily: Arial -> Inter [explicit-key] (+2 inherited)',
    );
    expect(exportAgentPrompt(diff)).toContain('(2 elements)');
  });

  it('does not fold a change whose value differs from the ancestor, or one that is not inherited', () => {
    const tree = (color: string, child: string, opacity: string) =>
      createSnapshot([
        keyed('page', null, { color, opacity }),
        keyed('link', 'page', { color: child, opacity }),
      ]);

    const diff = compareSnapshots(tree('black', 'blue', '1'), tree('navy', 'teal', '0.5'));

    expect(diff.changes.map((change) => change.derivedFromAncestorId)).toEqual([null, null]);
    expect(diff.summary).toMatchObject({ styleChanged: 2, derivedStyles: 0 });
  });

  it('folds sizes that scale with the ancestor, such as em text or a unitless line height', () => {
    const page = (size: string, small: string, line: string, smallLine: string) =>
      createSnapshot([
        keyed('page', null, { fontSize: size, lineHeight: line }),
        keyed('note', 'page', { fontSize: small, lineHeight: smallLine }),
      ]);

    const diff = compareSnapshots(
      page('16px', '12px', '24px', '18px'),
      page('20px', '15px', '36px', '27px'),
    );

    expect(diff.summary).toMatchObject({ styleChanged: 1, derivedStyles: 1 });
  });

  it('folds a pseudo-element or icon color that only follows the element text color', () => {
    const icon = (color: string) =>
      createSnapshot([
        keyed('icon', null, {
          color,
          fill: color,
          '::before content': 'present',
          '::before color': color,
        }),
      ]);

    const diff = compareSnapshots(icon('black'), icon('red'));
    const own = diff.changes.filter((change) => change.derivedFromAncestorId === null);

    expect(own.map((change) => change.styleDeltas)).toEqual([
      [{ property: 'color', before: 'black', after: 'red' }],
    ]);
  });

  it('ignores the geometry of an endlessly animated node, but not once it stops', () => {
    const at = (x: number, isAnimated: boolean) =>
      createSnapshot([
        keyed(
          'spinner',
          null,
          {},
          { docRect: createRect({ x }), ...(isAnimated ? { animated: 'position' as const } : {}) },
        ),
      ]);

    expect(compareSnapshots(at(0, true), at(30, true)).changes).toEqual([]);
    expect(compareSnapshots(at(0, true), at(30, false)).changes).toHaveLength(1);
  });

  it.each([
    ['position', 0, ['resized']],
    ['size', 0, []],
    ['scroll', 0, ['moved', 'resized']],
    ['scroll', 50, ['resized']],
    ['scroll-size', 0, ['moved', 'resized']],
    ['scroll-size', 50, []],
  ] as const)(
    'compares what an animation that drives the %s leaves at rest, scrolled by %i',
    (animated, scrollY, kinds) => {
      const at = (x: number, width: number, scroll: number) =>
        createSnapshot([keyed('card', null, {}, { docRect: createRect({ x, width }), animated })], {
          viewport: { ...createSnapshot([]).viewport, scrollY: scroll },
        });

      const diff = compareSnapshots(at(0, 80, 0), at(30, 120, scrollY));

      expect(diff.changes.map((change) => change.kind)).toEqual(kinds);
    },
  );

  it('labels every property in plain words and marks colors', () => {
    const rows = formatStyleRows([
      { property: 'backgroundColor', before: 'white', after: 'black' },
      { property: 'boxShadow', before: 'none', after: '0px 1px 2px black' },
      { property: 'fill', before: 'red', after: 'blue' },
      { property: '::after backgroundColor', before: 'red', after: 'blue' },
      { property: '::after content', before: 'none', after: 'present' },
    ]);

    expect(rows.map((row) => [row.label, row.isColor])).toEqual([
      ['Background', true],
      ['Box shadow', false],
      ['Fill', true],
      ['::after background', true],
      ['::after content', false],
    ]);
  });
});
