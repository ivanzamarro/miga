// Lists without keys: several edits at once, rows that only look alike, and honest doubt.
import { describe, expect, it } from 'vitest';
import { compareSnapshots } from '@/core/diff';
import { exportTextSummary } from '@/core/export';
import type { Snapshot } from '@/core/types';
import { createNode, createRect, createSnapshot, createStyles } from './fixtures';

interface Row {
  readonly name: string;
  readonly height: number;
  readonly width?: number;
  readonly color?: string;
  readonly kind?: string;
  readonly ref?: number;
}

// Each row has one cell, and `name` is the truth the matcher never sees.
function list(side: string, rows: readonly Row[], start = 0): Snapshot {
  let y = start;
  const nodes = [createNode({ id: `${side}-ul`, tag: 'ul', migaKey: 'list' })];
  rows.forEach(
    ({ name, height, width = 600, color = 'black', kind = 'row', ref = null }, index) => {
      const id = `${side}-${name}`;
      nodes.push(
        createNode({
          id,
          tag: 'li',
          parentId: `${side}-ul`,
          siblingIndex: index,
          nodeRefId: ref,
          classes: [kind],
          structuralSignature: `path=ul>li|role=-|classes=${kind}`,
          styles: createStyles({ color }),
          docRect: createRect({ y, width, height }),
        }),
        createNode({
          id: `${id}-cell`,
          tag: 'span',
          parentId: id,
          structuralSignature: 'path=ul>li>span|role=-|classes=cell',
          classes: ['cell'],
          docRect: createRect({ y, height: 14 }),
        }),
      );
      y += height;
    },
  );
  return createSnapshot(nodes);
}

const truth = (id: string | undefined): string | undefined => id?.slice(2);

describe('lists without keys', () => {
  it('tells several insertions and removals apart in a remounted list', () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      name: `r${index}`,
      height: 20 + ((index * 5) % 7) * 4,
    }));
    const edited = [...rows];
    edited.splice(15, 1);
    edited.splice(9, 0, { name: 'new1', height: 20 }, { name: 'new2', height: 52 });
    edited.splice(3, 1);

    const diff = compareSnapshots(list('b', rows), list('a', edited));
    const ids = (kind: string) =>
      diff.changes
        .filter((change) => change.kind === kind && change.tag === 'li')
        .map((change) => truth((change.after ?? change.before)?.id));
    const pairs = diff.changes.filter((change) => change.before && change.after);

    expect(ids('removed')).toEqual(['r3', 'r15']);
    expect(ids('added')).toEqual(['new1', 'new2']);
    expect(ids('resized')).toEqual([]);
    expect(pairs.every((change) => truth(change.before?.id) === truth(change.after?.id))).toBe(
      true,
    );
  });

  it('does not take a row inserted elsewhere for the one that was removed', () => {
    const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((name, index) => ({
      name,
      height: 24,
      ref: index + 1,
    }));
    const edited = [...rows.slice(0, 1), ...rows.slice(2, 5), { name: 'new', height: 24, ref: 50 }];

    const diff = compareSnapshots(
      list('b', rows),
      list('a', [...edited, rows[5] ?? { name: 'f', height: 24 }]),
    );

    expect(
      diff.changes
        .filter((change) => change.tag === 'li' && /added|removed/.test(change.kind))
        .map((change) => [change.kind, truth((change.after ?? change.before)?.id)]),
    ).toEqual([
      ['removed', 'b'],
      ['added', 'new'],
    ]);
  });

  it('flags a style change on a row that identical neighbors could also explain', () => {
    const rows = ['a', 'b', 'c'].map((name) => ({ name, height: 24 }));
    const edited = [...rows, { name: 'new', height: 24 }].map((row, index) =>
      index === 1 ? { ...row, color: 'red' } : row,
    );

    const diff = compareSnapshots(list('b', rows), list('a', edited));

    expect(diff.changes.find((change) => change.kind === 'style-changed')).toMatchObject({
      ambiguous: true,
      confidence: 'heuristic',
    });
    expect(exportTextSummary(diff)).toContain('color: black -> red [heuristic] [ambiguous]');
  });

  it('recognizes the only row of its kind wherever it moves', () => {
    const rows = ['a', 'b', 'c'].map((name) => ({ name, height: 24 }));
    const total = { name: 'total', height: 30, kind: 'total' };

    const diff = compareSnapshots(list('b', [total, ...rows]), list('a', [...rows, total]));

    expect(diff.changes.filter((change) => /added|removed/.test(change.kind))).toEqual([]);
    expect(diff.changes.find((change) => change.after?.id === 'a-total')?.kind).toBe('moved');
  });

  // Every claim about a row is either true or marked as doubtful.
  const numbered = (count: number, height: (index: number) => number): Row[] =>
    Array.from({ length: count }, (_, index) => ({ name: `r${index}`, height: height(index) }));
  const pairsOfKinds = numbered(8, () => 24).map((row, index) => ({
    ...row,
    kind: index % 2 === 0 ? 'term' : 'detail',
  }));
  const wide = (count: number): Row[] =>
    numbered(count, () => 24).map((row, index) => ({ ...row, width: 100 + index * 7 }));
  const repeated = wide(400).map((row, index) => ({ ...row, width: 2000 + (index % 190) * 3 }));
  const widths = numbered(8, (index) => 20 + index * 4);
  const long = numbered(150, (index) => 20 + index);
  const added = numbered(60, (index) => 300 + index).map((row) => ({
    ...row,
    name: `n${row.name}`,
  }));
  it.each<[string, readonly Row[], readonly Row[]]>([
    ['the first pair leaves a list of two alternating kinds', pairsOfKinds, pairsOfKinds.slice(2)],
    [
      'and one that stays changes color',
      pairsOfKinds,
      pairsOfKinds.slice(2).map((row, index) => (index === 3 ? { ...row, color: 'red' } : row)),
    ],
    [
      'every row gets taller and the first one leaves',
      widths,
      widths.slice(1).map((row) => ({ ...row, height: row.height + 2 })),
    ],
    ['a long list scrolls its window by 60 rows', long, [...long.slice(60), ...added]],
    ...[3, 4, 120].map((count): [string, readonly Row[], readonly Row[]] => [
      `all ${count} rows get taller, the first one leaves and a new one arrives`,
      wide(count),
      [...wide(count).slice(1), { name: 'new', height: 24, width: 999 }].map((row) => ({
        ...row,
        height: 40,
      })),
    ]),
    [
      'a list of 400 rows with repeated widths gets taller and scrolls its window by 60',
      repeated,
      [...repeated.slice(60), ...wide(60).map((row, index) => ({ ...row, name: `n${index}` }))].map(
        (row) => ({ ...row, height: 40 }),
      ),
    ],
  ])('never states a guess as a fact when %s', (_, before, after) => {
    const diff = compareSnapshots(list('b', before), list('a', after));
    const names = [before, after].map((rows) => new Set(rows.map((row) => row.name)));
    const isTrue = (change: (typeof diff.changes)[number]): boolean => {
      const [from, to] = [change.before, change.after].map((node) =>
        truth(node?.id)?.replace('-cell', ''),
      );
      return from !== undefined && to !== undefined
        ? from === to
        : !names[from === undefined ? 0 : 1]?.has(from ?? to ?? '');
    };

    expect(diff.changes.length).toBeGreaterThan(0);
    expect(diff.changes.filter((change) => !change.ambiguous && !isTrue(change))).toEqual([]);
  });

  it('stays certain where the order of sizes leaves only one explanation', () => {
    const rows = numbered(6, (index) => [20, 24, 20, 28, 20, 32][index] ?? 20);
    const diff = compareSnapshots(list('b', rows), list('a', rows.slice(1)));

    expect(diff.changes.filter((change) => change.ambiguous)).toEqual([]);
    expect(diff.changes.find((change) => change.kind === 'removed')?.before?.id).toBe('b-r0');
  });

  it('compares lists of very different lengths without a table for every pair', () => {
    const rows = numbered(20_000, (index) => 20 + (index % 9));

    const diff = compareSnapshots(list('b', rows), list('a', rows.slice(0, 2)));

    expect(diff.changes.filter((change) => change.kind === 'removed').length).toBe(39_996);
  });
});
