// Compares styles and folds what only follows an ancestor, the text color, or the host's box.
import type { MatchedPair } from './match';
import {
  ANIMATED_VALUE,
  INHERITED_STYLES,
  type NodeRecord,
  type Snapshot,
  type StyleDelta,
  type StyleProp,
  type StyleSnapshot,
} from './types';

interface StyleOrigin {
  readonly delta: StyleDelta;
  /** Null when an animation without end is the origin, so nothing has to be reported. */
  readonly changeId: string | null;
}

export interface StyleOptions {
  readonly tolerancePx: number;
  readonly hasScrolled: boolean;
}

// `inherited` repeats what `originId` changed; `own` started in this node.
export interface StyleChanges {
  readonly own: readonly StyleDelta[];
  readonly inherited: readonly StyleDelta[];
  readonly originId: string | null;
  readonly origins: ReadonlyMap<StyleProp, StyleOrigin>;
}

interface Side {
  readonly before: number;
  readonly after: number;
}

const growth = ({ before, after }: Side): number => after - before;

// A length in percent changes by the same factor as what it refers to.
function isProportional(own: Side, base: Side, tolerancePx: number): boolean {
  return Math.abs(own.after * base.before - own.before * base.after) <= tolerancePx * base.before;
}

// The width or height of a pseudo-element that covers most of its host stretches along with it.
function isStretched(size: Side, host: Side, tolerancePx: number): boolean {
  return (
    isProportional(size, host, tolerancePx) ||
    (size.before * 2 >= host.before && Math.abs(growth(size) - growth(host)) <= tolerancePx)
  );
}

// The distance to one edge follows from the sizes when the box is held by the other edge or centered.
function isPushed(
  inset: Side,
  opposite: Side,
  size: Side,
  host: Side,
  tolerancePx: number,
): boolean {
  const spare = growth(host) - growth(size);
  const lean = Math.abs(inset.before) - Math.abs(opposite.before);
  const isNear = (expected: number): boolean => Math.abs(growth(inset) - expected) <= tolerancePx;
  return (
    isNear(0) ||
    isProportional(inset, host, tolerancePx) ||
    (lean > 0 && isNear(spare)) ||
    (Math.abs(lean) <= 2 * tolerancePx && isNear(spare / 2))
  );
}

// Browsers shorten equal distances to one, two or three values.
function readInset(value = ''): readonly number[] {
  const [top = Number.NaN, right = top, bottom = top, left = right] = value
    .split(' ')
    .map(Number.parseFloat);
  return [top, right, bottom, left];
}

// A pseudo-element has no rectangle, so its box is read as styles. What its host's resize explains,
// or the tolerance covers, is not a change of its own.
function isPseudoBoxEcho(delta: StyleDelta, pair: MatchedPair, tolerancePx: number): boolean {
  const [pseudo, name] = delta.property.split(' ');
  // An absolute box refers to its containing block, which can be larger than its host.
  const readBase = ({ styles, docRect }: NodeRecord, side: 'width' | 'height'): number => {
    const inset = readInset(styles[`${pseudo} inset` as StyleProp]);
    const [near = Number.NaN, far = Number.NaN] =
      side === 'width' ? [inset[3], inset[1]] : [inset[0], inset[2]];
    const size = Number.parseFloat(styles[`${pseudo} ${side}` as StyleProp] ?? '');
    const isFree = /^(?:absolute|fixed)$/.test(styles[`${pseudo} position` as StyleProp] ?? '');
    return (isFree && near + size + far) || docRect[side];
  };
  const host = (side: 'width' | 'height'): Side => ({
    before: readBase(pair.before, side),
    after: readBase(pair.after, side),
  });
  const size = (side: 'width' | 'height'): Side => {
    const read = (styles: StyleSnapshot): number =>
      Number.parseFloat(styles[`${pseudo} ${side}` as StyleProp] ?? '');
    return { before: read(pair.before.styles), after: read(pair.after.styles) };
  };
  if (name === 'width' || name === 'height') {
    return isStretched(size(name), host(name), tolerancePx);
  }
  const numbers = [delta.before, delta.after].map((value) =>
    name === 'inset' ? readInset(value) : value.split(/[ (,]+/).map(Number.parseFloat),
  );
  const part = (index: number): Side => ({
    before: numbers[0]?.[index] ?? Number.NaN,
    after: numbers[1]?.[index] ?? Number.NaN,
  });
  if (name === 'inset') {
    return [0, 1, 2, 3].every((index) => {
      const side = index % 2 === 0 ? 'height' : 'width';
      return isPushed(part(index), part((index + 2) % 4), size(side), host(side), tolerancePx);
    });
  }
  // matrix(a, b, c, d, x, y): a translation in percent follows the size of the pseudo-element.
  return (
    numbers[0]?.length === 7 &&
    numbers[1]?.length === 7 &&
    [1, 2, 3, 4].every((index) => growth(part(index)) === 0) &&
    isProportional(part(5), size('width'), tolerancePx) &&
    isProportional(part(6), size('height'), tolerancePx)
  );
}

const PSEUDO_BOX = / (?:width|height|inset|transform)$/;

interface StyleReading {
  readonly delta: StyleDelta;
  /** Only an animation or the scroll moved it: nothing to report, here or where it is inherited. */
  readonly isLive: boolean;
}

function readStyleDelta(
  property: StyleProp,
  pair: MatchedPair,
  options: StyleOptions,
): StyleReading | null {
  const [before, after] = [pair.before.styles[property], pair.after.styles[property]];
  if (before === undefined || after === undefined) {
    return null;
  }
  const kinds = [pair.before.live?.[property], pair.after.live?.[property]];
  const delta = { property, before, after };
  // Scroll finishes an animation, which then drives nothing: one side is enough to know.
  if (kinds.every(Boolean) || (options.hasScrolled && kinds.includes('scroll'))) {
    return before === after ? null : { delta, isLive: true };
  }
  if (
    !kinds.some(Boolean) &&
    (before === after ||
      (PSEUDO_BOX.test(property) && isPseudoBoxEcho(delta, pair, options.tolerancePx)))
  ) {
    return null;
  }
  return { delta, isLive: false };
}

function collectStyleDeltas(pair: MatchedPair, options: StyleOptions): StyleReading[] {
  const { before, after } = pair;
  const readings: StyleReading[] = [];
  for (const property of Object.keys(after.styles) as StyleProp[]) {
    const reading = readStyleDelta(property, pair, options);
    if (reading !== null) {
      readings.push(reading);
    }
  }
  for (const property of ['::before content', '::after content'] as const) {
    const beforeValue = before.styles[property] ?? 'none';
    const afterValue = after.styles[property] ?? 'none';
    if (beforeValue !== afterValue) {
      readings.push({
        delta: { property, before: beforeValue, after: afterValue },
        isLive: false,
      });
    }
  }
  return readings;
}

// What a report shows: an animation that starts or stops has no value of its own to quote.
function describeDelta(delta: StyleDelta, { before, after }: MatchedPair): StyleDelta {
  return {
    property: delta.property,
    before: before.live?.[delta.property] ? ANIMATED_VALUE : delta.before,
    after: after.live?.[delta.property] ? ANIMATED_VALUE : delta.after,
  };
}

// Borders, shadows and icons usually paint with currentColor.
function followsColor(delta: StyleDelta, color: StyleDelta): boolean {
  const [before, after] = [delta.before.split(color.before), delta.after.split(color.after)];
  return before.length > 1 && before.join('|') === after.join('|');
}

// Sizes inherited in em or unitless change by the same factor as the ancestor, not by the same value.
function isSameStyleChange(a: StyleDelta, b: StyleDelta, property: string): boolean {
  if (a.before === b.before && a.after === b.after) {
    return true;
  }
  if (property !== 'fontSize' && property !== 'lineHeight') {
    return false;
  }
  const [ratioA, ratioB] = [a, b].map(
    (delta) => Number.parseFloat(delta.after) / Number.parseFloat(delta.before),
  );
  return Math.abs((ratioA ?? Number.NaN) - (ratioB ?? Number.NaN)) < 0.005;
}

function findStyleOrigin(
  delta: StyleDelta,
  own: ReadonlyMap<StyleProp, StyleOrigin>,
  parent: ReadonlyMap<StyleProp, StyleOrigin> | undefined,
): StyleOrigin | null {
  const isPseudo = delta.property.startsWith('::');
  const [pseudo, name] = delta.property.split(' ');
  const property = (isPseudo ? name : delta.property) as StyleProp;
  const source = INHERITED_STYLES.has(property)
    ? (isPseudo ? own : parent)?.get(property)
    : undefined;
  if (source !== undefined && isSameStyleChange(source.delta, delta, property)) {
    return source;
  }
  const color =
    (isPseudo ? own.get(`${pseudo} color` as StyleProp) : undefined) ?? own.get('color');
  // Edited to match the text, a background would hide it, so both are reported. An animation that
  // drives both can only be currentColor.
  const canFollow =
    property !== 'color' && (property !== 'backgroundColor' || color?.changeId === null);
  return canFollow && color !== undefined && followsColor(delta, color.delta) ? color : null;
}

function readPairStyles(
  pair: MatchedPair,
  parent: ReadonlyMap<StyleProp, StyleOrigin> | undefined,
  options: StyleOptions,
): StyleChanges {
  const changeId = `style-changed:${pair.before.id}->${pair.after.id}`;
  const origins = new Map<StyleProp, StyleOrigin>();
  const own: StyleDelta[] = [];
  const inherited: StyleDelta[] = [];
  let originId: string | null = null;
  for (const { delta, isLive } of collectStyleDeltas(pair, options)) {
    const source = isLive ? { delta, changeId: null } : findStyleOrigin(delta, origins, parent);
    origins.set(delta.property, { delta, changeId: source === null ? changeId : source.changeId });
    if (source === null) {
      own.push(describeDelta(delta, pair));
    } else if (source.changeId !== null) {
      inherited.push(describeDelta(delta, pair));
      originId ??= source.changeId;
    }
  }
  return { own, inherited, originId, origins };
}

// Document order, so a parent is always read before its children.
export function collectStyleChanges(
  after: Snapshot,
  pairByAfterId: ReadonlyMap<string, MatchedPair>,
  options: StyleOptions,
): ReadonlyMap<string, StyleChanges> {
  const result = new Map<string, StyleChanges>();
  for (const { id, parentId } of after.nodes) {
    const pair = pairByAfterId.get(id);
    if (pair !== undefined) {
      const sameParent = pairByAfterId.get(parentId ?? '')?.before.id === pair.before.parentId;
      result.set(
        id,
        readPairStyles(pair, sameParent ? result.get(parentId ?? '')?.origins : undefined, options),
      );
    }
  }
  return result;
}
