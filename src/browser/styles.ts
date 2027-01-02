// Reads the computed styles Miga compares: paint and interaction, which geometry cannot show.
import type { StyleSnapshot } from '../core/types';
import {
  type EndlessAnimation,
  maskVariables,
  readVariableMasks,
  type VariableMask,
} from './animations';
import { redactUrls } from './privacy';

type StyleReader = Readonly<Record<string, string | undefined>>;
type StyleWriter = Record<string, string | undefined>;

const PSEUDO_BOX_PROPS = ['width', 'height', 'inset'] as const;

// One value for the whole line, so a new border is one change and a missing one has no color.
function readLine(style: StyleReader, edge: 'border' | 'outline'): string {
  const width = style[`${edge}Width`] ?? '0px';
  const line = style[`${edge}Style`] ?? 'none';
  return line === 'none' || /^[0px ]+$/.test(width)
    ? 'none'
    : `${width} ${line} ${style[`${edge}Color`]}`;
}

// A pure translation is left out: the rectangle already reports it as a move.
function readTransform(style: StyleReader, hasRect: boolean): string {
  const matrix = style.transform ?? 'none';
  const translate = style.translate ?? 'none';
  const parts = [
    hasRect && matrix.startsWith('matrix(1, 0, 0, 1,') ? 'none' : matrix,
    hasRect || translate === 'none' ? 'none' : `translate ${translate}`,
    style.rotate ?? 'none',
    style.scale === undefined || style.scale === 'none' ? 'none' : `scale ${style.scale}`,
  ];
  return parts.filter((part) => part !== 'none').join(' ') || 'none';
}

function readUrlSafe(value: string | undefined): string {
  return value?.includes('url(') ? redactUrls(value) : (value ?? 'none');
}

// One read instead of four: every read of a computed style has a fixed cost.
function readSides(style: StyleReader, edge: 'padding' | 'margin'): readonly string[] {
  const value = style[edge];
  if (!value) {
    return ['Top', 'Right', 'Bottom', 'Left'].map((side) => style[edge + side] ?? '');
  }
  const [top = '', right = top, bottom = top, left = right] = value.split(' ');
  return [top, right, bottom, left];
}

// Utility frameworks stack fully transparent shadows as placeholders.
function readBoxShadow(value = 'none'): string {
  return value.replace(/rgba\(0, 0, 0, 0\)(?: 0px){4}(?:, )?/g, '').replace(/, $/, '') || 'none';
}

// A list marker can be a text, and texts stay unread.
function readMarker(value: string | undefined): string | undefined {
  return value?.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, 'text');
}

// A literal with fixed keys: adding this many keys one by one doubled the memory of a snapshot.
function readElementStyles(style: StyleReader, element: Element): StyleWriter {
  const [paddingTop, paddingRight, paddingBottom, paddingLeft] = readSides(style, 'padding');
  const [marginTop, marginRight, marginBottom, marginLeft] = readSides(style, 'margin');
  const out: StyleWriter = {
    paddingTop,
    paddingRight,
    paddingBottom,
    paddingLeft,
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    color: style.color,
    backgroundColor: style.backgroundColor,
    fontSize: style.fontSize,
    borderRadius: style.borderRadius,
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    textAlign: style.textAlign,
    textTransform: style.textTransform,
    textDecorationLine: style.textDecorationLine,
    textOverflow: readMarker(style.textOverflow),
    textShadow: style.textShadow,
    opacity: style.opacity,
    border: readLine(style, 'border'),
    outline: readLine(style, 'outline'),
    boxShadow: readBoxShadow(style.boxShadow),
    backgroundImage: readUrlSafe(style.backgroundImage),
    filter: readUrlSafe(style.filter),
    backdropFilter: readUrlSafe(style.backdropFilter),
    mixBlendMode: style.mixBlendMode,
    transform: readTransform(style, true),
    clipPath: readUrlSafe(style.clipPath),
    maskImage: readUrlSafe(style.maskImage),
    position: style.position,
    zIndex: style.zIndex,
    overflow: style.overflow,
    cursor: readUrlSafe(style.cursor),
    pointerEvents: style.pointerEvents,
  };
  if (out.backgroundImage !== 'none') {
    out.backgroundSize = style.backgroundSize;
    out.backgroundPosition = style.backgroundPosition;
  }
  if (style.display === 'list-item') {
    out.listStyleType = readMarker(style.listStyleType);
  }
  if (/^(?:img|video)$/i.test(element.tagName)) {
    out.objectFit = style.objectFit;
  }
  if (element.namespaceURI?.endsWith('/svg')) {
    out.fill = readUrlSafe(style.fill);
    out.stroke = readUrlSafe(style.stroke);
  }
  return out;
}

function readPseudo(
  out: StyleWriter,
  element: Element,
  pseudo: string,
  view: Window,
  animation: EndlessAnimation | undefined,
  masks: readonly VariableMask[],
): void {
  const computed = view.getComputedStyle(element, pseudo);
  const style = computed as unknown as StyleReader;
  const content = style.content ?? 'none';
  if (content === 'none' || content === 'normal' || style.display === 'none') {
    return;
  }
  const own = readElementStyles(style, element);
  for (const property of PSEUDO_BOX_PROPS) {
    own[property] = style[property] ?? 'auto';
  }
  own.transform = readTransform(style, false);
  maskVariables(own, readVariableMasks(masks, animation, computed, pseudo));
  // The text itself stays unread: it can come from an attribute.
  out[`${pseudo} content`] = 'present';
  for (const [property, value] of Object.entries(own)) {
    out[`${pseudo} ${property}`] = value;
  }
}

export function readStyles(
  element: Element,
  style: CSSStyleDeclaration | null,
  view: Window | null,
  animation: EndlessAnimation | undefined,
  masks: readonly VariableMask[],
): StyleSnapshot {
  const out = readElementStyles((style ?? {}) as unknown as StyleReader, element);
  maskVariables(out, masks);
  if (view !== null) {
    const inherited = masks.filter((mask) => mask.inherits);
    readPseudo(out, element, '::before', view, animation, inherited);
    readPseudo(out, element, '::after', view, animation, inherited);
  }
  return out as StyleSnapshot;
}
