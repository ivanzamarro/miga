// Animations without end: what they keep changing, so a comparison can leave it out.
import {
  ANIMATED_VALUE,
  type AnimatedGeometry,
  type LiveKind,
  type NodeRecord,
} from '../core/types';

const KEYFRAME_META: ReadonlySet<string> = new Set([
  'offset',
  'computedOffset',
  'easing',
  'composite',
]);
// Keyframes name longhands, and some of them are one property here.
const KEYFRAME_GROUPS: readonly (readonly [RegExp, string])[] = [
  [/Radius$/, 'borderRadius'],
  [/^border/, 'border'],
  [/^outline/, 'outline'],
  [/^(?:rotate|scale)$/, 'transform'],
  [/^backgroundPosition/, 'backgroundPosition'],
];
// A pseudo-element has no rectangle, so its box and its translation are styles too.
const PSEUDO_KEYFRAME_GROUPS: readonly (readonly [RegExp, string])[] = [
  ...KEYFRAME_GROUPS,
  [/^translate$/, 'transform'],
  [/^(?:top|right|bottom|left|inset)/, 'inset'],
];
const MOVING_KEYFRAME = /^(?:transform|translate|rotate|scale|offset|top|right|bottom|left|inset)/;
const SIZING_KEYFRAME =
  /^(?:width|height|inlineSize|blockSize|m(?:in|ax|argin)|padding|flex|gap|font|line|letter|border\w*Width)/;

// Styles where a custom property usually is one part of a longer value.
const COMPOSED_STYLES = [
  'backgroundImage',
  'backgroundPosition',
  'backgroundSize',
  'maskImage',
  'filter',
  'backdropFilter',
  'boxShadow',
  'textShadow',
  'clipPath',
] as const;
// A gradient at its default angle is written without it: 0deg for a conic one, 180deg for a linear.
const DEFAULT_ANGLE = /(conic|linear)-gradient\((?!from |to |-?[\d.])(at |in )?/g;
const COLOR = /^(?:rgba?|hsla?|color|oklch|oklab|lab|lch)\(/;

/** What an animation without end keeps changing in one element. */
export interface EndlessAnimation {
  /** Styles of the element and of its pseudo-elements, as they are named in a snapshot. */
  readonly live: Record<string, LiveKind>;
  /** Custom properties by pseudo-element, and whether children inherit them. */
  readonly variables: Map<string, Map<string, boolean>>;
  geometry: AnimatedGeometry | null;
}

export interface EndlessAnimations {
  readonly byElement: ReadonlyMap<Element, EndlessAnimation>;
  /** False when the time ran out: what was not read would look like a change. */
  readonly isComplete: boolean;
}

/** Hides the amounts of one unit, or the colors, that an animated custom property may be driving. */
export interface VariableMask {
  readonly pattern: RegExp;
  readonly inherits: boolean;
  readonly isAngle: boolean;
}

// getKeyframes() leaves custom properties out, so their names come from the stylesheets.
interface VariableIndex {
  readonly byKeyframes: Map<string, Set<string>>;
  /** Registered with `inherits: false`. */
  readonly own: Set<string>;
}

const GEOMETRY_RANK = { scroll: 1, 'scroll-size': 2, position: 3, size: 4 } as const;

/** The one of two that leaves less to compare. */
export function mergeGeometry(
  a: AnimatedGeometry | null,
  b: AnimatedGeometry | null,
): AnimatedGeometry | null {
  return a !== null && (b === null || GEOMETRY_RANK[a] >= GEOMETRY_RANK[b]) ? a : b;
}

// Null when it ends by itself. What scroll drives has a percentage for an end, and can go back.
function readLiveKind(animation: Animation): LiveKind | null {
  const endTime = animation.effect?.getComputedTiming().endTime ?? 0;
  if (typeof endTime !== 'number') {
    return 'scroll';
  }
  const isRunning = animation.playState === 'running' && animation.playbackRate !== 0;
  return isRunning && endTime === Number.POSITIVE_INFINITY ? 'time' : null;
}

function indexRule(rule: CSSRule, index: VariableIndex): void {
  const {
    name = '',
    inherits,
    cssRules = [],
  } = rule as Partial<CSSPropertyRule & CSSKeyframesRule>;
  if (inherits === false) {
    index.own.add(name);
  }
  if (!('appendRule' in rule)) {
    // Layers, media queries and supports blocks.
    for (const inner of cssRules) {
      indexRule(inner, index);
    }
    return;
  }
  const variables = [...cssRules]
    .flatMap((frame) => [...((frame as CSSKeyframeRule).style ?? [])])
    .filter((property) => property.startsWith('--'));
  index.byKeyframes.set(name, new Set(variables));
}

function indexVariables(scope: DocumentOrShadowRoot): VariableIndex {
  const index: VariableIndex = { byKeyframes: new Map(), own: new Set() };
  for (const sheet of [...(scope.styleSheets ?? []), ...(scope.adoptedStyleSheets ?? [])]) {
    try {
      for (const rule of sheet.cssRules) {
        indexRule(rule, index);
      }
    } catch {
      // A stylesheet from another origin keeps its rules to itself.
    }
  }
  return index;
}

function addKeyframeProperty(
  entry: EndlessAnimation,
  key: string,
  pseudo: string,
  kind: LiveKind,
): void {
  const groups = pseudo ? PSEUDO_KEYFRAME_GROUPS : KEYFRAME_GROUPS;
  const property = groups.find(([pattern]) => pattern.test(key))?.[1] ?? key;
  entry.live[pseudo ? `${pseudo} ${property}` : property] = kind;
  if (pseudo) {
    if (key === 'width' || key === 'height') {
      entry.live[`${pseudo} inset`] = kind;
    }
  } else if (SIZING_KEYFRAME.test(key)) {
    entry.geometry = mergeGeometry(entry.geometry, kind === 'scroll' ? 'scroll-size' : 'size');
  } else if (MOVING_KEYFRAME.test(key)) {
    entry.geometry = mergeGeometry(entry.geometry, kind === 'scroll' ? 'scroll' : 'position');
  }
}

type IndexOf = (scope: DocumentOrShadowRoot) => VariableIndex;

function addVariables(
  entry: EndlessAnimation,
  animation: Partial<CSSAnimation>,
  target: Element,
  pseudo: string,
  scope: DocumentOrShadowRoot,
  indexOf: IndexOf,
): void {
  const { animationName = '' } = animation;
  // A `:host` rule takes its keyframes from inside the shadow root.
  const names =
    indexOf(scope).byKeyframes.get(animationName) ??
    (target.shadowRoot ? indexOf(target.shadowRoot).byKeyframes.get(animationName) : undefined);
  const variables = entry.variables.get(pseudo) ?? new Map<string, boolean>();
  for (const name of names ?? []) {
    variables.set(name, !indexOf(target.ownerDocument).own.has(name));
  }
  entry.variables.set(pseudo, variables);
}

function addAnimation(
  byElement: Map<Element, EndlessAnimation>,
  animation: Animation,
  scope: DocumentOrShadowRoot,
  indexOf: IndexOf,
): void {
  const effect = animation.effect as KeyframeEffect | null;
  const kind = readLiveKind(animation);
  if (!effect?.target || kind === null) {
    return;
  }
  const entry = byElement.get(effect.target) ?? { live: {}, variables: new Map(), geometry: null };
  byElement.set(effect.target, entry);
  const pseudo = effect.pseudoElement ?? '';
  for (const key of effect.getKeyframes().flatMap((frame) => Object.keys(frame))) {
    if (!KEYFRAME_META.has(key)) {
      addKeyframeProperty(entry, key, pseudo, kind);
    }
  }
  addVariables(entry, animation, effect.target, pseudo, scope, indexOf);
}

/** `isOver` stops the search, so a page full of animations still leaves time to capture it. */
export function collectEndlessAnimations(
  scopes: readonly DocumentOrShadowRoot[],
  isOver: () => boolean,
): EndlessAnimations {
  const byElement = new Map<Element, EndlessAnimation>();
  const indexes = new Map<DocumentOrShadowRoot, VariableIndex>();
  const indexOf: IndexOf = (scope) => {
    const index = indexes.get(scope) ?? indexVariables(scope);
    indexes.set(scope, index);
    return index;
  };
  for (const [index, scope] of scopes.entries()) {
    if (index > 0 && isOver()) {
      return { byElement, isComplete: false };
    }
    for (const animation of scope.getAnimations?.() ?? []) {
      if (isOver()) {
        return { byElement, isComplete: false };
      }
      addAnimation(byElement, animation, scope, indexOf);
    }
  }
  return { byElement, isComplete: true };
}

/**
 * Adds the custom properties that `animation` drives to the ones that come from above. Which styles
 * use them cannot be read, so every amount of the same unit in a composed style counts as driven.
 */
export function readVariableMasks(
  inherited: readonly VariableMask[],
  animation: EndlessAnimation | undefined,
  style: CSSStyleDeclaration | null,
  pseudo = '',
): readonly VariableMask[] {
  const variables = animation?.variables.get(pseudo);
  if (!variables?.size || style === null) {
    return inherited;
  }
  const masks = [...inherited];
  for (const [name, inherits] of variables) {
    const value = style.getPropertyValue(name).trim();
    const unit = /^-?[\d.]+(?:e[+-]?\d+)?([a-z%]+)$/i.exec(value)?.[1];
    if (unit !== undefined) {
      const pattern = new RegExp(`(?<![\\w.-])-?[\\d.]+(?:e[+-]?\\d+)?${unit}(?![\\w%])`, 'g');
      masks.push({ pattern, inherits, isAngle: unit === 'deg' });
    } else if (COLOR.test(value)) {
      const pattern = /\b(?:rgba?|hsla?|color|oklch|oklab|lab|lch)\([^()]*\)/g;
      masks.push({ pattern, inherits, isAngle: false });
    }
  }
  return masks;
}

export function maskVariables(
  styles: Record<string, string | undefined>,
  masks: readonly VariableMask[],
): void {
  const isAngleDriven = masks.some(({ isAngle }) => isAngle);
  for (const property of masks.length === 0 ? [] : COMPOSED_STYLES) {
    let value = styles[property];
    if (isAngleDriven) {
      value = value?.replace(DEFAULT_ANGLE, writeDefaultAngle);
    }
    for (const { pattern } of masks) {
      value = value?.replace(pattern, ANIMATED_VALUE);
    }
    styles[property] = value;
  }
}

function writeDefaultAngle(_: string, kind: string, next: string | undefined): string {
  const angle = kind === 'conic' ? 'from 0deg' : '180deg';
  return `${kind}-gradient(${angle}${next === undefined ? ', ' : ` ${next}`}`;
}

/** The part of a snapshot node that tells what never rests in it. */
export function describeMotion(
  animation: EndlessAnimation | undefined,
  animated: AnimatedGeometry | null,
): Pick<NodeRecord, 'animated' | 'live'> {
  return {
    ...(animated === null ? {} : { animated }),
    ...(animation === undefined ? {} : { live: animation.live }),
  };
}
