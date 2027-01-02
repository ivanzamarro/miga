// Pairs two sibling lists without keys as sequences, and tells which pairs are only a guess.
import { readStableId } from './identity';
import type { NodeRecord, Rect } from './types';

export interface Alignment {
  /** Index pairs, in order. */
  readonly pairs: readonly (readonly [number, number])[];
  /** Indexes whose counterpart another alignment, about as good, would change. */
  readonly unsureBefore: ReadonlySet<number>;
  readonly unsureAfter: ReadonlySet<number>;
}

/** What tells a node from its siblings, as codes that compare fast. */
export interface Likeness {
  readonly tag: string;
  /** Tag, role, classes and explicit identity. */
  readonly kind: number;
  /** The kinds of the whole subtree. */
  readonly shape: number;
  /** The tags of the whole subtree: it outlives renamed classes. */
  readonly outline: number;
  /** The shape plus the size of everything in it, except its own box: a grid stretches that one. */
  readonly content: number;
  readonly width: number;
  readonly height: number;
  readonly migaKey: string | null;
  readonly classes: ReadonlySet<string>;
  readonly childShapes: ReadonlySet<number>;
  readonly box: Rect;
  /** Set on the two sides of a pair that is already known: order cannot undo it. */
  readonly pairId?: string;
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
// Nothing outweighs a pair that a key, an id or a reference already settled.
const KNOWN_PAIR = 64;
// A sibling that kept its size outweighs several that only look alike; position breaks ties.
const SAME_KIND = 8;
const SHARED_CLASS = 6;
const SAME_TAG = 5;
const SAME_SHAPE = 4;
const SAME_SIDE = 3;
const SAME_SIZE = 16;
// An alignment that only misses the best one by a detail could be the real one. Worth less than any
// pair, or leaving a node out would always be as good.
const DOUBT_MARGIN = 4;
// Past this many cells the lists differ too much in length to be worth the memory.
const MAX_CELLS = 8_000_000;

/** Describes nodes from the inside out, each one the first time it is asked for. */
export function createDescriber(
  snapshots: readonly (readonly NodeRecord[])[],
): (node: NodeRecord) => Likeness {
  const codes = new Map<string, number>();
  const encode = (key: string): number => {
    const code = codes.get(key) ?? codes.size + 1;
    codes.set(key, code);
    return code;
  };
  const childrenByParent = new Map<NodeRecord, NodeRecord[]>();
  for (const nodes of snapshots) {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    for (const node of nodes) {
      const parent = nodeById.get(node.parentId ?? '');
      if (parent !== undefined) {
        const children = childrenByParent.get(parent) ?? [];
        children.push(node);
        childrenByParent.set(parent, children);
      }
    }
  }
  const known = new Map<NodeRecord, Likeness>();
  const describe = (node: NodeRecord): Likeness => {
    const earlier = known.get(node);
    if (earlier !== undefined) {
      return earlier;
    }
    const children = (childrenByParent.get(node) ?? []).map(describe);
    const { tag, role, classes, migaKey, docRect: box } = node;
    const kind = encode(`${tag}|${role}|${classes.join('.')}|${migaKey}|${readStableId(node)}`);
    const shape = encode(`${kind}(${children.map((child) => child.shape)})`);
    const outlines = children.map((child) => child.outline);
    const inside = children.map((child) => `${child.content}:${child.width}:${child.height}`);
    const likeness: Likeness = {
      tag,
      kind,
      shape,
      outline: encode(`${tag}<${outlines}>`),
      content: encode(`${shape}[${inside}]`),
      // A side only counts as the same within a kind.
      width: encode(`${kind}|w${box.width}`),
      height: encode(`${kind}|h${box.height}`),
      migaKey,
      classes: new Set(classes),
      childShapes: new Set(children.map((child) => child.shape)),
      box,
    };
    known.set(node, likeness);
    return likeness;
  };
  return describe;
}

/** `names`: the classes of `a` that the other list has at all. */
function scoreKinds(a: Likeness, b: Likeness, names: readonly string[]): number {
  if (a.pairId !== undefined || b.pairId !== undefined) {
    return a.pairId === b.pairId ? KNOWN_PAIR : 0;
  }
  if (a.tag !== b.tag || a.migaKey !== b.migaKey) {
    return 0;
  }
  // One that lives on inside the other got a wrapper, or lost it: that is its counterpart.
  if (b.childShapes.has(a.shape) || a.childShapes.has(b.shape)) {
    return 0;
  }
  if (a.kind === b.kind) {
    return SAME_KIND;
  }
  return names.some((name) => b.classes.has(name)) ? SHARED_CLASS : SAME_TAG;
}

// A tag and a place are what any two blocks have in common when one replaces the other. The same box,
// the same outline, or most of the children say that it is still the same one.
function isGuess(a: Likeness, b: Likeness, names: readonly string[]): boolean {
  if (scoreKinds(a, b, names) !== SAME_TAG) {
    return false;
  }
  const isSameBox = a.box.width === b.box.width && a.box.height === b.box.height;
  const shared = [...a.childShapes].filter((shape) => b.childShapes.has(shape)).length;
  const isSameInside =
    a.childShapes.size > 0 &&
    (a.outline === b.outline || shared * 2 > Math.max(a.childShapes.size, b.childShapes.size));
  return !isSameBox && !isSameInside;
}

// Each row keeps only the columns it can be compared with.
function countCells({ rows, cols, low, high }: Grid): number {
  return (rows + 1) * Math.min(cols + 1, high - low + 1);
}

// Five passes read each cell, and comparing long class lists is the slow part.
function rememberCells(grid: Grid, value: CellValue): CellValue {
  const width = countCells(grid) / (grid.rows + 1);
  const cells = new Int16Array((grid.rows + 1) * width);
  return (row, col) => {
    const offset = col - Math.max(0, row + grid.low);
    if (offset < 0 || offset >= width) {
      return 0;
    }
    const index = row * width + offset;
    // Zero means not read yet, so values are kept one higher.
    const cell = cells[index] || value(row, col) + 1;
    cells[index] = cell;
    return cell - 1;
  };
}

// Best total for pairing `row` onwards with `col` onwards, in order (a weighted longest common
// subsequence). Outside the band it reads 0.
function buildTotals({ rows, cols, low, high }: Grid, score: CellValue): CellValue {
  const width = countCells({ rows, cols, low, high }) / (rows + 1);
  const totals = new Float64Array((rows + 1) * width);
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

// What each index can become across all the good alignments: how many counterparts, and none.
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
    // Best total up to this cell: a good alignment goes through each step that completes it.
    const left = total - DOUBT_MARGIN - reversed(rows - row, cols - col);
    const own = score(row, col);
    if (own > 0 && own + from(row + 1, col + 1) >= left) {
      fates.rows.counterparts[row] = (fates.rows.counterparts[row] ?? 0) + 1;
      fates.cols.counterparts[col] = (fates.cols.counterparts[col] ?? 0) + 1;
    }
    // Writes past the last index of a typed array are ignored.
    if (from(row + 1, col) >= left) {
      fates.rows.alone[row] = 1;
    }
    if (from(row, col + 1) >= left) {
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

// In a list too long to compare in full, a row that changed while its old side or inside lives on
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
 * between them. A pair is sure only when every alignment about as good agrees on it.
 */
export function alignSiblingLists(a: readonly Likeness[], b: readonly Likeness[]): Alignment {
  const [rows, cols] = [a.length, b.length];
  const namesInB = new Set(b.flatMap((node) => [...node.classes]));
  // Long class lists that were all renamed would otherwise be looked up again for every cell.
  const names = a.map((node) => [...node.classes].filter((name) => namesInB.has(name)));
  const compare: CellValue = (row, col) => {
    const [from, to] = [a[row], b[col]];
    const base = from && to ? scoreKinds(from, to, names[row] ?? []) : 0;
    if (!from || !to || base === 0) {
      return 0;
    }
    const sides =
      Number(from.box.width === to.box.width) + Number(from.box.height === to.box.height);
    return (
      base +
      (from.shape === to.shape ? SAME_SHAPE : 0) +
      (sides === 2 && from.content === to.content ? SAME_SIZE : sides * SAME_SIDE)
    );
  };
  const isSame = (from: Likeness, to: Likeness | undefined): boolean =>
    from.pairId === to?.pairId &&
    from.content === to?.content &&
    from.width === to.width &&
    from.height === to.height;
  if (rows === cols && a.every((from, index) => isSame(from, b[index]))) {
    const pairs = a.map((_, index) => [index, index] as const);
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
    return { pairs: [], unsureBefore: new Set(a.keys()), unsureAfter: new Set(b.keys()) };
  }
  const score = rememberCells(grid, compare);
  // Staying in place only chooses between equals, however many there are. It proves nothing: rows
  // shift when one leaves.
  const scale = Math.min(rows, cols) + 1;
  const placedScore: CellValue = (row, col) => {
    const own = score(row, col) * scale;
    const [from, to] = [a[row]?.box, b[col]?.box];
    return own > 0 && from?.x === to?.x && from?.y === to?.y ? own + 1 : own;
  };
  const pairs = tracePairs(grid, placedScore, buildTotals(grid, placedScore));
  const fates = collectFates(grid, score);
  const toAfter = new Map(pairs);
  const toBefore = new Map(pairs.map(([row, col]) => [col, row]));
  const unsureBefore = collectUnsure(fates.rows, new Set(toAfter.keys()));
  const unsureAfter = collectUnsure(fates.cols, new Set(toBefore.keys()));
  for (const [row, col] of pairs) {
    const [from, to] = [a[row], b[col]];
    if (from && to && isGuess(from, to, names[row] ?? [])) {
      unsureBefore.add(row);
      unsureAfter.add(col);
    }
  }
  for (const side of ['width', 'height', 'content'] as const) {
    const [own, other] = [a.map((node) => node[side]), b.map((node) => node[side])];
    addDisplaced(unsureBefore, own, other, toAfter);
    addDisplaced(unsureAfter, other, own, toBefore);
    if (!isFull) {
      addHiddenByBand(unsureBefore, own, other, toAfter, grid.low, grid.high);
      addHiddenByBand(unsureAfter, other, own, toBefore, -grid.high, -grid.low);
    }
  }
  return { pairs, unsureBefore, unsureAfter };
}
