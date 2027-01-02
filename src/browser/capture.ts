// Read-only batched DOM snapshot capture with budgets, exclusions, and WeakMap node refs.
import { computeStructuralSignature } from '../core/identity';
import type {
  AnimatedGeometry,
  NodeRecord,
  Rect,
  Snapshot,
  TruncationReason,
  ViewportMeta,
} from '../core/types';
import {
  collectEndlessAnimations,
  describeMotion,
  type EndlessAnimations,
  mergeGeometry,
  readVariableMasks,
  type VariableMask,
} from './animations';
import { buildRedactedSelector, REDACTED_TOKEN, sanitizeClasses, sanitizeToken } from './privacy';
import { collectShadowRoots, DEV_TOOL_TAGS } from './shadow';
import { readStyles } from './styles';

// Real pages show 1,200 to 4,300 elements, and an edit past the cut goes unseen.
export const DEFAULT_MAX_NODES = 5000;
export const DEFAULT_MAX_DEPTH = 64;
const DEFAULT_MAX_STRING_LENGTH = 80;
export const DEFAULT_MAX_TIME_MS = 250;

const EXCLUDED_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'link',
  'meta',
  'noscript',
  'template',
  ...DEV_TOOL_TAGS,
]);

export interface NodeRefTracker {
  getId(element: Element): number;
}

export interface CaptureOptions {
  readonly maxNodes?: number;
  readonly maxDepth?: number;
  readonly maxStringLength?: number;
  readonly maxTimeMs?: number;
  readonly ignore?: readonly string[];
  readonly nodeRefTracker?: NodeRefTracker;
  readonly now?: () => number;
}

interface TraverseFrame {
  readonly element: Element;
  readonly depth: number;
  readonly parentId: string | null;
  readonly parentSelector: string | null;
  readonly ancestorTags: readonly string[];
  /** An ancestor is moving without end, so this element is too. */
  readonly animated: AnimatedGeometry | null;
  readonly masks: readonly VariableMask[];
  readonly siblingIndex: number;
  readonly nthOfType: number;
}

type VisibilityState = 'visible' | 'skip-self' | 'skip-subtree';

// Numbers start anywhere, so two page loads never give the same one to different elements. Visual
// tests often fix `Math.random`.
export function createNodeRefTracker(): NodeRefTracker {
  const refs = new WeakMap<Element, number>();
  const [high = 0, low = 0] = crypto.getRandomValues(new Uint32Array(2));
  let nextId = (high >>> 12) * 2 ** 32 + low + 1;
  return {
    getId(element: Element): number {
      const existing = refs.get(element);
      if (existing !== undefined) {
        return existing;
      }
      const assigned = nextId;
      nextId += 1;
      refs.set(element, assigned);
      return assigned;
    },
  };
}

function defaultNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function readViewport(view: Window | null): ViewportMeta {
  return {
    width: view?.innerWidth ?? 0,
    height: view?.innerHeight ?? 0,
    scrollX: view?.scrollX ?? 0,
    scrollY: view?.scrollY ?? 0,
    devicePixelRatio: view?.devicePixelRatio ?? 1,
  };
}

function compileIgnoreSelectors(
  root: Element,
  selectors: readonly string[] | undefined,
): readonly string[] {
  if (selectors === undefined || selectors.length === 0) {
    return [];
  }
  const valid: string[] = [];
  for (const raw of selectors) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }
    try {
      root.matches(trimmed);
      valid.push(trimmed);
    } catch {
      // Ignore invalid CSS selectors without aborting capture.
    }
  }
  return valid;
}

function isExcludedElement(element: Element, ignoreSelectors: readonly string[]): boolean {
  const tag = element.tagName.toLowerCase();
  if (EXCLUDED_TAGS.has(tag)) {
    return true;
  }
  if (element.hasAttribute('data-miga-overlay') || element.hasAttribute('data-miga-ignore')) {
    return true;
  }
  for (const selector of ignoreSelectors) {
    if (element.matches(selector)) {
      return true;
    }
  }
  return false;
}

function classifyVisibility(
  style: CSSStyleDeclaration | null,
  rect: Pick<DOMRectReadOnly, 'width' | 'height'>,
): VisibilityState {
  if (style !== null && style.display === 'none') {
    return 'skip-subtree';
  }
  if (
    (style !== null && (style.visibility === 'hidden' || style.visibility === 'collapse')) ||
    (rect.width === 0 && rect.height === 0)
  ) {
    return 'skip-self';
  }
  return 'visible';
}

function readSafeIdentity(raw: string | null, maxLength: number): string | null {
  if (raw === null) {
    return null;
  }
  const safe = sanitizeToken(raw, maxLength);
  if (safe.length === 0 || safe === REDACTED_TOKEN) {
    return null;
  }
  return safe;
}

// The first of a list of roles. Anything else in the attribute is text, and stays unread.
function readRole(raw: string | null): string | null {
  return /^\s*([a-z]{2,20}(?:-[a-z]{2,20})?)(?:\s+[a-z-]+)*\s*$/.exec(raw ?? '')?.[1] ?? null;
}

// Keyed by the raw no-namespace `class` attribute (what classList reflects) and owned by one
// capture, so raw class strings die with it.
function readSafeClasses(
  element: Element,
  cache: Map<string, readonly string[]>,
  maxLength: number,
): readonly string[] {
  const raw = element.getAttributeNS(null, 'class') ?? '';
  let safe = cache.get(raw);
  if (safe === undefined) {
    safe = sanitizeClasses(element.classList, maxLength);
    cache.set(raw, safe);
  }
  return safe;
}

function pushChildFrames(
  stack: TraverseFrame[],
  element: Element,
  shared: Omit<TraverseFrame, 'element' | 'siblingIndex' | 'nthOfType'>,
): void {
  pushFrames(stack, element.children, shared);
  // Pushed last, so visited first: what the component draws comes before what it was given.
  const shadow = element.shadowRoot?.children;
  if (shadow) {
    const host = shared.parentSelector ?? element.tagName.toLowerCase();
    pushFrames(stack, shadow, { ...shared, parentSelector: `${host}::shadow` });
  }
}

function pushFrames(
  stack: TraverseFrame[],
  children: HTMLCollection,
  shared: Omit<TraverseFrame, 'element' | 'siblingIndex' | 'nthOfType'>,
): void {
  if (children.length === 0) {
    return;
  }
  const tagCounts = new Map<string, number>();
  const frames: TraverseFrame[] = [];
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (child === undefined) {
      continue;
    }
    const childTag = child.tagName.toLowerCase();
    const nthOfType = (tagCounts.get(childTag) ?? 0) + 1;
    tagCounts.set(childTag, nthOfType);
    frames.push({ ...shared, element: child, siblingIndex: index, nthOfType });
  }
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index];
    if (frame !== undefined) {
      stack.push(frame);
    }
  }
}

type Box = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;

// A transform that never ends also scales the rectangle. The layout size under it holds still.
function readRestingBox(
  element: Element,
  rect: Box,
  animated: AnimatedGeometry | null,
): { readonly box: Box; readonly animated: AnimatedGeometry | null } {
  if (animated === null || animated.endsWith('size')) {
    return { box: rect, animated };
  }
  const { offsetWidth: width, offsetHeight: height } = element as Partial<HTMLElement>;
  if (width === undefined || height === undefined) {
    return { box: rect, animated: animated === 'scroll' ? animated : 'size' };
  }
  const left = rect.left + (rect.width - width) / 2;
  const top = rect.top + (rect.height - height) / 2;
  return { box: { left, top, width, height }, animated };
}

function buildNodeRecord(params: {
  readonly id: string;
  readonly frame: TraverseFrame;
  readonly rect: Box;
  readonly style: CSSStyleDeclaration | null;
  readonly animated: AnimatedGeometry | null;
  readonly masks: readonly VariableMask[];
  readonly ctx: CaptureContext;
}): NodeRecord {
  const { frame, ctx } = params;
  const { viewport, maxStringLength, nodeRefTracker } = ctx;
  const { element } = frame;
  const animation = ctx.animations.byElement.get(element);
  const { box: rect, animated } = readRestingBox(element, params.rect, params.animated);
  const tag = element.tagName.toLowerCase();
  const rawMigaKey = element.getAttribute('data-miga-key');
  const rawDomId = element.getAttribute('id');
  const migaKey = readSafeIdentity(rawMigaKey, maxStringLength);
  const domId = readSafeIdentity(rawDomId, maxStringLength);
  const role = readRole(element.getAttribute('role'));
  const classes = readSafeClasses(element, ctx.classCache, maxStringLength);
  const selector = buildRedactedSelector({
    tag,
    migaKey: rawMigaKey,
    domId: rawDomId,
    classes,
    nthOfType: frame.nthOfType,
    parentSelector: frame.parentSelector,
    tokenMaxLength: maxStringLength,
  });
  const viewportRect: Rect = {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
  };
  const docRect: Rect = {
    x: viewportRect.x + viewport.scrollX,
    y: viewportRect.y + viewport.scrollY,
    width: viewportRect.width,
    height: viewportRect.height,
  };
  return {
    id: params.id,
    tag,
    parentId: frame.parentId,
    siblingIndex: frame.siblingIndex,
    migaKey,
    domId,
    nodeRefId: nodeRefTracker !== undefined ? nodeRefTracker.getId(element) : null,
    selector,
    role,
    classes,
    docRect,
    viewportRect,
    styles: readStyles(element, params.style, ctx.view, animation, params.masks),
    structuralSignature: computeStructuralSignature({
      tag,
      ancestorTags: frame.ancestorTags,
      role,
      classes,
    }),
    ...describeMotion(animation, animated),
  };
}

interface CaptureContext {
  readonly view: Window | null;
  readonly viewport: ViewportMeta;
  readonly ignoreSelectors: readonly string[];
  readonly maxNodes: number;
  readonly maxDepth: number;
  readonly maxStringLength: number;
  readonly nodeRefTracker: NodeRefTracker | undefined;
  readonly classCache: Map<string, readonly string[]>;
  readonly animations: EndlessAnimations;
  readonly stack: TraverseFrame[];
  readonly nodes: NodeRecord[];
}

function visitFrame(frame: TraverseFrame, ctx: CaptureContext): TruncationReason | null {
  if (isExcludedElement(frame.element, ctx.ignoreSelectors)) {
    return null;
  }
  if (frame.depth > ctx.maxDepth) {
    return 'max-depth';
  }
  const style = ctx.view !== null ? ctx.view.getComputedStyle(frame.element) : null;
  const rect = frame.element.getBoundingClientRect();
  const visibility = classifyVisibility(style, rect);
  if (visibility === 'skip-subtree') {
    return null;
  }
  const tag = frame.element.tagName.toLowerCase();
  const animation = ctx.animations.byElement.get(frame.element);
  const masks = readVariableMasks(frame.masks, animation, style);
  const shared = {
    depth: frame.depth + 1,
    parentId: frame.parentId,
    parentSelector: frame.parentSelector,
    ancestorTags: [...frame.ancestorTags, tag],
    animated: mergeGeometry(frame.animated, animation?.geometry ?? null),
    masks: masks.filter((mask) => mask.inherits),
  };
  if (visibility === 'skip-self') {
    pushChildFrames(ctx.stack, frame.element, shared);
    return null;
  }
  if (ctx.nodes.length >= ctx.maxNodes) {
    return 'max-nodes';
  }
  const record = buildNodeRecord({
    id: `node-${ctx.nodes.length}`,
    frame,
    rect,
    style,
    animated: shared.animated,
    masks,
    ctx,
  });
  ctx.nodes.push(record);
  pushChildFrames(ctx.stack, frame.element, {
    ...shared,
    parentId: record.id,
    parentSelector: record.selector,
  });
  return null;
}

function traverseTree(
  ctx: CaptureContext,
  now: () => number,
  startedAt: number,
  maxTimeMs: number,
): TruncationReason {
  let truncationReason: TruncationReason = 'none';
  while (ctx.stack.length > 0) {
    if (now() - startedAt >= maxTimeMs) {
      return 'max-time';
    }
    const frame = ctx.stack.pop();
    if (frame === undefined) {
      continue;
    }
    const reason = visitFrame(frame, ctx);
    if (reason === 'max-nodes') {
      return 'max-nodes';
    }
    if (reason === 'max-depth' && truncationReason === 'none') {
      truncationReason = 'max-depth';
    }
  }
  return truncationReason;
}

export function captureSnapshot(root: Element, options?: CaptureOptions): Snapshot {
  const now = options?.now ?? defaultNow;
  const startedAt = now();
  const maxNodes = Math.max(0, options?.maxNodes ?? DEFAULT_MAX_NODES);
  const maxDepth = Math.max(0, options?.maxDepth ?? DEFAULT_MAX_DEPTH);
  const maxStringLength = Math.max(0, options?.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH);
  const maxTimeMs = Math.max(0, options?.maxTimeMs ?? DEFAULT_MAX_TIME_MS);
  const view = root.ownerDocument?.defaultView ?? null;
  const ctx: CaptureContext = {
    view,
    viewport: readViewport(view),
    ignoreSelectors: compileIgnoreSelectors(root, options?.ignore),
    maxNodes,
    maxDepth,
    maxStringLength,
    nodeRefTracker: options?.nodeRefTracker,
    classCache: new Map(),
    animations: collectEndlessAnimations(
      [root.ownerDocument, ...collectShadowRoots(root)],
      () => now() - startedAt > maxTimeMs / 2,
    ),
    stack: [
      {
        element: root,
        depth: 0,
        parentId: null,
        parentSelector: null,
        ancestorTags: [],
        animated: null,
        masks: [],
        siblingIndex: 0,
        nthOfType: 1,
      },
    ],
    nodes: [],
  };
  const walkReason = traverseTree(ctx, now, startedAt, maxTimeMs);
  const truncationReason =
    walkReason === 'none' && !ctx.animations.isComplete ? 'max-time' : walkReason;
  const elapsedMs = Math.max(0, now() - startedAt);
  return {
    capturedAtMs: startedAt,
    viewport: ctx.viewport,
    nodes: ctx.nodes,
    truncation: {
      truncated: truncationReason !== 'none',
      reason: truncationReason,
      capturedNodes: ctx.nodes.length,
      maxNodes,
      maxDepth,
      elapsedMs,
    },
  };
}
