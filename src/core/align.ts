// Pairs two sibling lists without keys as sequences, and tells which pairs are only a guess.
import type { NodeRecord } from './types';

export interface Alignment {
  /** Index pairs, in order. */
  readonly pairs: readonly (readonly [number, number])[];
  /** Indexes whose counterpart another equally good alignment would change. */
  readonly unsureBefore: ReadonlySet<number>;
  readonly unsureAfter: ReadonlySet<number>;
}

interface Siblings {
  readonly kinds: readonly number[];
  readonly widths: readonly number[];
  readonly heights: readonly number[];
}

interface Grid {
  readonly rows: number;
  readonly cols: number;
  /** Lowest and highest `col - row` that is compared. */
  readonly low: number;
  readonly high: number;
}

type CellValue = (row: number, col: number) => number;

// Every pair of two lists is compared up to this many, and only nearby ones beyond it.
const MAX_FULL_CELLS = 40_000;
const BAND = 48;
// A sibling that kept its size outweighs several that only look alike; position breaks ties.
const SAME_KIND = 8;
const SAME_SIDE = 3;
const SAME_SIZE = 16;
const SAME_PLACE = 2;
// Past this many cells the lists differ too much in length to be worth the memory.
const MAX_CELLS = 8_000_000;

// Numbers compare much faster than signatures, and each row is compared with many others.
function encodeSiblings(nodes: readonly NodeRecord[], codes: Map<string, number>): Siblings {
  const encode = (key: string): number => {
    const code = codes.get(key) ?? codes.size + 1;
    codes.set(key, code);
    return code;
  };
  const kinds = nodes.map((node) => `${node.structuralSignature}|${node.migaKey}|${node.domId}`);
  // A side only counts as the same within a kind.
  return {
    kinds: kinds.map(encode),
    widths: nodes.map(({ docRect }, index) => encode(`${kinds[index]}|w${docRect.width}`)),
    heights: nodes.map(({ docRect }, index) => encode(`${kinds[index]}|h${docRect.height}`)),
  };
}

// Each row keeps only the columns it can be compared with.
function countCells({ rows, cols, low, high }: Grid): number {
  return (rows + 1) * Math.min(cols + 1, high - low + 1);
}

// Best total for pairing `row` onwards with `col` onwards, in order (a weighted longest common
// subsequence). Outside the band it reads 0.
function buildTotals({ rows, cols, low, high }: Grid, score: CellValue): CellValue {
  const width = countCells({ rows, cols, low, high }) / (rows + 1);
  const totals = new Int32Array((rows + 1) * width);
  const read = (row: number, col: number): number => {
    const offset = col - Math.max(0, row + low);
    return row > rows || offset < 0 || offset >= width ? 0 : (totals[row * width + offset] ?? 0);
  };
  for (let row = rows - 1; row >= 0; row -= 1) {
    const start = Math.max(0, row + low);
    for (let col = Math.min(cols - 1, row + high); col >= start; col -= 1) {
      const own = score(row, col);
      totals[row * width + col - start] = Math.max(
        own > 0 ? own + read(row + 1, col + 1) : 0,
        read(row + 1, col),
        read(row, col + 1),
      );
    }
  }
  return read;
}

function tracePairs(
  grid: Grid,
  score: CellValue,
  from: CellValue,
): readonly (readonly [number, number])[] {
  const pairs: [number, number][] = [];
  let [row, col] = [0, 0];
  while (row < grid.rows && col < grid.cols) {
    const total = from(row, col);
    const own = score(row, col);
    if (own > 0 && total === own + from(row + 1, col + 1)) {
      pairs.push([row, col]);
      row += 1;
      col += 1;
    } else if (total === from(row, col + 1)) {
      col += 1;
    } else {
      row += 1;
    }
  }
  return pairs;
}

// What each index can become across all the best alignments: how many counterparts, and none.
interface Fates {
  readonly counterparts: Int32Array;
  readonly alone: Uint8Array;
}

function createFates(length: number): Fates {
  return { counterparts: new Int32Array(length), alone: new Uint8Array(length) };
}

function collectFates(grid: Grid, score: CellValue): { rows: Fates; cols: Fates } {
  const { rows, cols, low, high } = grid;
  const fates = { rows: createFates(rows), cols: createFates(cols) };
  const from = buildTotals(grid, score);
  const reversed = buildTotals(grid, (row, col) => score(rows - 1 - row, cols - 1 - col));
  const total = from(0, 0);
  const visit = (row: number, col: number): void => {
    // Best total up to this cell: a best alignment goes through each step that completes it.
    const left = total - reversed(rows - row, cols - col);
    const own = score(row, col);
    if (own > 0 && own + from(row + 1, col + 1) === left) {
      fates.rows.counterparts[row] = (fates.rows.counterparts[row] ?? 0) + 1;
      fates.cols.counterparts[col] = (fates.cols.counterparts[col] ?? 0) + 1;
    }
    // Writes past the last index of a typed array are ignored.
    if (from(row + 1, col) === left) {
      fates.rows.alone[row] = 1;
    }
    if (from(row, col + 1) === left) {
      fates.cols.alone[col] = 1;
    }
  };
  for (let row = 0; row <= rows; row += 1) {
    for (let col = Math.max(0, row + low); col <= Math.min(cols, row + high); col += 1) {
      visit(row, col);
    }
  }
  return fates;
}

function collectUnsure(fates: Fates, paired: ReadonlySet<number>): Set<number> {
  const unsure = new Set<number>();
  fates.counterparts.forEach((count, index) => {
    const isOnlyFate = paired.has(index) ? count === 1 && fates.alone[index] === 0 : count === 0;
    if (!isOnlyFate) {
      unsure.add(index);
    }
  });
  return unsure;
}

// The only row with some width or height that turns up once somewhere else may have moved there,
// whatever the best alignment says: its other side changed, or it is out of reach of the band.
function addDisplaced(
  unsure: Set<number>,
  own: readonly number[],
  other: readonly number[],
  partners: ReadonlyMap<number, number>,
): void {
  const findSingles = (codes: readonly number[]): ReadonlyMap<number, number> => {
    const singles = new Map<number, number>();
    codes.forEach((code, index) => {
      singles.set(code, singles.has(code) ? -1 : index);
    });
    return singles;
  };
  const [ownSingles, otherSingles] = [findSingles(own), findSingles(other)];
  own.forEach((code, index) => {
    const found = otherSingles.get(code) ?? -1;
    if (ownSingles.get(code) === index && found >= 0 && found !== partners.get(index)) {
      unsure.add(index);
    }
  });
}

// In a list too long to compare in full, a row that changed while its old width or height lives on
// past the band, and not where it was paired, may have moved there instead.
function addHiddenByBand(
  unsure: Set<number>,
  own: readonly number[],
  other: readonly number[],
  partners: ReadonlyMap<number, number>,
  low: number,
  high: number,
): void {
  const last = new Map(other.map((code, index) => [code, index]));
  const first = new Map(other.map((code, index) => [code, index] as const).reverse());
  own.forEach((code, index) => {
    const isKept = other[partners.get(index) ?? -1] === code;
    const isPastBand =
      (first.get(code) ?? index) < index + low || (last.get(code) ?? index) > index + high;
    if (!isKept && isPastBand) {
      unsure.add(index);
    }
  });
}

/**
 * Pairs alike siblings in order, so several insertions and removals at once do not shift the rows
 * between them. A pair is sure only when every best alignment agrees on it.
 */
export function alignSiblingLists(
  before: readonly NodeRecord[],
  after: readonly NodeRecord[],
): Alignment {
  const codes = new Map<string, number>();
  const a = encodeSiblings(before, codes);
  const b = encodeSiblings(after, codes);
  const [rows, cols] = [before.length, after.length];
  const score: CellValue = (row, col) => {
    if (row >= rows || a.kinds[row] !== b.kinds[col]) {
      return 0;
    }
    const sides =
      Number(a.widths[row] === b.widths[col]) + Number(a.heights[row] === b.heights[col]);
    return SAME_KIND + (sides === 2 ? SAME_SIZE : sides * SAME_SIDE);
  };
  const isSame = (index: number): boolean => score(index, index) === SAME_KIND + SAME_SIZE;
  if (rows === cols && before.every((_, index) => isSame(index))) {
    const pairs = before.map((_, index) => [index, index] as const);
    return { pairs, unsureBefore: new Set(), unsureAfter: new Set() };
  }
  const shift = cols - rows;
  const isFull = rows * cols <= MAX_FULL_CELLS;
  const grid: Grid = {
    rows,
    cols,
    low: isFull ? -rows : Math.min(0, shift) - BAND,
    high: isFull ? cols : Math.max(0, shift) + BAND,
  };
  if (countCells(grid) > MAX_CELLS) {
    return { pairs: [], unsureBefore: new Set(before.keys()), unsureAfter: new Set(after.keys()) };
  }
  // Staying in place only chooses between equals. It proves nothing: rows shift when one leaves.
  const placedScore: CellValue = (row, col) => {
    const own = score(row, col);
    const [from, to] = [before[row]?.docRect, after[col]?.docRect];
    return own > 0 && from?.x === to?.x && from?.y === to?.y ? own + SAME_PLACE : own;
  };
  const pairs = tracePairs(grid, placedScore, buildTotals(grid, placedScore));
  const fates = collectFates(grid, score);
  const toAfter = new Map(pairs);
  const toBefore = new Map(pairs.map(([row, col]) => [col, row]));
  const unsureBefore = collectUnsure(fates.rows, new Set(toAfter.keys()));
  const unsureAfter = collectUnsure(fates.cols, new Set(toBefore.keys()));
  for (const side of ['widths', 'heights'] as const) {
    addDisplaced(unsureBefore, a[side], b[side], toAfter);
    addDisplaced(unsureAfter, b[side], a[side], toBefore);
    if (!isFull) {
      addHiddenByBand(unsureBefore, a[side], b[side], toAfter, grid.low, grid.high);
      addHiddenByBand(unsureAfter, b[side], a[side], toBefore, -grid.high, -grid.low);
    }
  }
  return { pairs, unsureBefore, unsureAfter };
}
