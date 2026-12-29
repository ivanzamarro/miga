// Read-only batched DOM snapshot capture with budgets, exclusions, and WeakMap node refs.
import { computeStructuralSignature } from '../core/identity';
import {
  type NodeRecord,
  type Rect,
  type Snapshot,
  type StyleSnapshot,
  type TruncationReason,
  type ViewportMeta,
  WHITELISTED_STYLE_PROPS,
} from '../core/types';
import { buildRedactedSelector, REDACTED_TOKEN, sanitizeClasses, sanitizeToken } from './privacy';

const DEFAULT_MAX_NODES = 1000;
const DEFAULT_MAX_DEPTH = 32;
const DEFAULT_MAX_STRING_LENGTH = 80;
const DEFAULT_MAX_TIME_MS = 100;

const EXCLUDED_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'link',
  'meta',
  'noscript',
  'template',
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
  readonly siblingIndex: number;
  readonly nthOfType: number;
}

type VisibilityState = 'visible' | 'skip-self' | 'skip-subtree';

export function createNodeRefTracker(): NodeRefTracker {
  const refs = new WeakMap<Element, number>();
  let nextId = 1;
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

function readWhitelistedStyles(style: CSSStyleDeclaration | null): StyleSnapshot {
  const result: Record<string, string> = {};
  for (const prop of WHITELISTED_STYLE_PROPS) {
    result[prop] = style !== null ? style[prop] : '';
  }
  return result as StyleSnapshot;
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

function pushChildFrames(
  stack: TraverseFrame[],
  element: Element,
  depth: number,
  parentId: string | null,
  parentSelector: string | null,
  ancestorTags: readonly string[],
): void {
  const children = element.children;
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
    frames.push({
      element: child,
      depth,
      parentId,
      parentSelector,
      ancestorTags,
      siblingIndex: index,
      nthOfType,
    });
  }
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index];
    if (frame !== undefined) {
      stack.push(frame);
    }
  }
}

function buildNodeRecord(params: {
  readonly id: string;
  readonly frame: TraverseFrame;
  readonly rect: Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;
  readonly style: CSSStyleDeclaration | null;
  readonly viewport: ViewportMeta;
  readonly maxStringLength: number;
  readonly nodeRefTracker: NodeRefTracker | undefined;
}): NodeRecord {
  const { frame, rect, viewport, maxStringLength } = params;
  const { element } = frame;
  const tag = element.tagName.toLowerCase();
  const rawMigaKey = element.getAttribute('data-miga-key');
  const rawDomId = element.getAttribute('id');
  const migaKey = readSafeIdentity(rawMigaKey, maxStringLength);
  const domId = readSafeIdentity(rawDomId, maxStringLength);
  const role = readSafeIdentity(element.getAttribute('role'), maxStringLength);
  const classes = sanitizeClasses(element.classList, maxStringLength);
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
    nodeRefId: params.nodeRefTracker !== undefined ? params.nodeRefTracker.getId(element) : null,
    selector,
    role,
    classes,
    docRect,
    viewportRect,
    styles: readWhitelistedStyles(params.style),
    structuralSignature: computeStructuralSignature({
      tag,
      ancestorTags: frame.ancestorTags,
      role,
      classes,
    }),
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
  const nextAncestors = [...frame.ancestorTags, tag];
  if (visibility === 'skip-self') {
    pushChildFrames(
      ctx.stack,
      frame.element,
      frame.depth + 1,
      frame.parentId,
      frame.parentSelector,
      nextAncestors,
    );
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
    viewport: ctx.viewport,
    maxStringLength: ctx.maxStringLength,
    nodeRefTracker: ctx.nodeRefTracker,
  });
  ctx.nodes.push(record);
  pushChildFrames(
    ctx.stack,
    frame.element,
    frame.depth + 1,
    record.id,
    record.selector,
    nextAncestors,
  );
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
    stack: [
      {
        element: root,
        depth: 0,
        parentId: null,
        parentSelector: null,
        ancestorTags: [],
        siblingIndex: 0,
        nthOfType: 1,
      },
    ],
    nodes: [],
  };
  const truncationReason = traverseTree(ctx, now, startedAt, maxTimeMs);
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
