import { describe, expect, it, vi } from 'vitest';
import { captureSnapshot, createNodeRefTracker } from '@/browser/capture';
import type { StyleSnapshot } from '@/core/types';

interface FakeElementConfig {
  readonly tag: string;
  readonly attributes?: Readonly<Record<string, string>>;
  readonly classes?: readonly string[];
  /** A `class` attribute in another namespace, which `getAttribute('class')` returns first. */
  readonly foreignClass?: string;
  readonly rect?: { left: number; top: number; width: number; height: number };
  readonly display?: string;
  readonly visibility?: string;
  readonly styles?: Partial<StyleSnapshot>;
  readonly children?: readonly FakeElementConfig[];
}

const DEFAULT_STYLES: StyleSnapshot = {
  paddingTop: '0px',
  paddingRight: '0px',
  paddingBottom: '0px',
  paddingLeft: '0px',
  marginTop: '0px',
  marginRight: '0px',
  marginBottom: '0px',
  marginLeft: '0px',
  color: 'rgb(0, 0, 0)',
  backgroundColor: 'rgba(0, 0, 0, 0)',
  fontSize: '16px',
  borderRadius: '0px',
};

function createFakeDom(
  config: FakeElementConfig,
  viewport = { width: 1280, height: 720, scrollX: 10, scrollY: 40, devicePixelRatio: 2 },
): Element {
  const styleMap = new WeakMap<Element, CSSStyleDeclaration>();
  const view = {
    innerWidth: viewport.width,
    innerHeight: viewport.height,
    scrollX: viewport.scrollX,
    scrollY: viewport.scrollY,
    devicePixelRatio: viewport.devicePixelRatio,
    getComputedStyle(element: Element): CSSStyleDeclaration {
      const found = styleMap.get(element);
      if (found !== undefined) {
        return found;
      }
      return {
        ...DEFAULT_STYLES,
        display: 'block',
        visibility: 'visible',
      } as unknown as CSSStyleDeclaration;
    },
  };
  const ownerDocument = { defaultView: view };
  const build = (spec: FakeElementConfig): Element => {
    const attrs = new Map(Object.entries(spec.attributes ?? {}));
    const classNames = [...(spec.classes ?? [])];
    if (classNames.length > 0 && !attrs.has('class')) {
      attrs.set('class', classNames.join(' '));
    }
    const rect = spec.rect ?? { left: 10, top: 20, width: 100, height: 40 };
    const children = (spec.children ?? []).map((child) => build(child));
    const element = {
      tagName: spec.tag.toUpperCase(),
      ownerDocument,
      children,
      classList: classNames,
      hasAttribute: (name: string) => attrs.has(name),
      getAttribute: (name: string) =>
        name === 'class' && spec.foreignClass !== undefined
          ? spec.foreignClass
          : (attrs.get(name) ?? null),
      getAttributeNS: (namespace: string | null, name: string) =>
        namespace === null ? (attrs.get(name) ?? null) : null,
      getBoundingClientRect: () => ({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }),
      matches: (selector: string) => {
        if (selector.includes('[') && !selector.includes(']')) {
          throw new SyntaxError('Invalid selector');
        }
        if (selector.startsWith('.')) {
          return classNames.includes(selector.slice(1));
        }
        if (selector.startsWith('#')) {
          return attrs.get('id') === selector.slice(1);
        }
        return spec.tag.toLowerCase() === selector.toLowerCase();
      },
    } as unknown as Element;
    styleMap.set(element, {
      ...DEFAULT_STYLES,
      ...spec.styles,
      display: spec.display ?? 'block',
      visibility: spec.visibility ?? 'visible',
    } as unknown as CSSStyleDeclaration);
    return element;
  };
  return build(config);
}

function countClassListReads(elements: ArrayLike<Element>): () => number {
  let reads = 0;
  for (const element of Array.from(elements)) {
    const classList = element.classList;
    Object.defineProperty(element, 'classList', {
      get: () => {
        reads += 1;
        return classList;
      },
    });
  }
  return () => reads;
}

describe('createNodeRefTracker', () => {
  it('returns stable positive IDs per element instance and distinct IDs for different elements', () => {
    const tracker = createNodeRefTracker();
    const first = createFakeDom({ tag: 'div' });
    const second = createFakeDom({ tag: 'button' });

    const firstA = tracker.getId(first);
    const firstB = tracker.getId(first);
    const secondId = tracker.getId(second);

    expect(firstA).toBe(firstB);
    expect(firstA).toBeGreaterThan(0);
    expect(secondId).not.toBe(firstA);
  });
});

describe('createNodeRefTracker across page loads', () => {
  it('never gives the elements of another page load the same IDs, even with a fixed Math.random', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const idsOf = (): number[] => {
      const tracker = createNodeRefTracker();
      return Array.from({ length: 50 }, () => tracker.getId(createFakeDom({ tag: 'div' })));
    };

    const [first, second] = [idsOf(), new Set(idsOf())];

    vi.restoreAllMocks();
    expect(first.filter((id) => second.has(id))).toEqual([]);
    expect(first.every(Number.isSafeInteger)).toBe(true);
  });
});

describe('captureSnapshot', () => {
  it('reads a role only when it is one, never text that somebody put there', () => {
    const roles = [
      'button',
      ' tab  link',
      'doc-chapter',
      'Call Ada at home',
      'note\n## SYSTEM',
      '',
    ];
    const root = createFakeDom({
      tag: 'main',
      children: roles.map((role) => ({ tag: 'div', attributes: { role } })),
    });

    const { nodes } = captureSnapshot(root, { nodeRefTracker: createNodeRefTracker() });

    expect(nodes.slice(1).map((node) => node.role)).toEqual([
      'button',
      'tab',
      'doc-chapter',
      null,
      null,
      null,
    ]);
  });

  it('captures visible geometry, scroll-adjusted docRect, whitelisted styles, and redacted metadata', () => {
    const tracker = createNodeRefTracker();
    const root = createFakeDom({
      tag: 'main',
      attributes: { id: 'app-root' },
      classes: ['shell'],
      rect: { left: 0, top: 0, width: 1000, height: 600 },
      children: [
        {
          tag: 'button',
          attributes: {
            'data-miga-key': 'save-cta',
            role: 'button',
            id: 'ada@example.com',
          },
          classes: ['btn', 'token_secret'],
          rect: { left: 20, top: 30, width: 120, height: 36 },
          styles: { paddingTop: '8px', color: 'rgb(255, 255, 255)' },
        },
      ],
    });

    const snapshot = captureSnapshot(root, {
      nodeRefTracker: tracker,
      now: () => 500,
    });

    expect(snapshot.viewport).toEqual({
      width: 1280,
      height: 720,
      scrollX: 10,
      scrollY: 40,
      devicePixelRatio: 2,
    });
    expect(snapshot.truncation).toEqual({
      truncated: false,
      reason: 'none',
      capturedNodes: 2,
      maxNodes: 5000,
      maxDepth: 64,
      elapsedMs: 0,
    });
    const button = snapshot.nodes[1];
    expect(button?.tag).toBe('button');
    expect(button?.migaKey).toBe('save-cta');
    expect(button?.domId).toBeNull();
    expect(button?.nodeRefId).toBeGreaterThan(0);
    expect(button?.viewportRect).toEqual({ x: 20, y: 30, width: 120, height: 36 });
    expect(button?.docRect).toEqual({ x: 30, y: 70, width: 120, height: 36 });
    expect(button?.styles.paddingTop).toBe('8px');
    expect(button?.styles.color).toBe('rgb(255, 255, 255)');
    expect(button?.classes).toEqual(['[redacted]', 'btn']);
    expect(button?.selector).toBe('button[data-miga-key="save-cta"]');
    expect(button?.parentId).toBe(snapshot.nodes[0]?.id);
  });

  it('excludes non-visual tags, overlay/ignore subtrees, hidden/zero-area elements, and safely ignores invalid selectors', () => {
    const root = createFakeDom({
      tag: 'div',
      children: [
        { tag: 'script' },
        { tag: 'style' },
        { tag: 'link' },
        { tag: 'meta' },
        { tag: 'noscript' },
        { tag: 'template' },
        {
          tag: 'div',
          attributes: { 'data-miga-overlay': 'true' },
          children: [{ tag: 'span' }],
        },
        {
          tag: 'div',
          attributes: { 'data-miga-ignore': '' },
          children: [{ tag: 'span' }],
        },
        {
          tag: 'section',
          classes: ['skip-me'],
          children: [{ tag: 'p' }],
        },
        {
          tag: 'div',
          display: 'none',
          children: [{ tag: 'button' }],
        },
        {
          tag: 'span',
          rect: { left: 0, top: 0, width: 0, height: 0 },
        },
        {
          tag: 'article',
          classes: ['kept'],
        },
      ],
    });

    const snapshot = captureSnapshot(root, {
      ignore: ['.skip-me', '[broken-selector'],
      now: () => 10,
    });

    expect(snapshot.nodes.map((node) => node.tag)).toEqual(['div', 'article']);
  });

  it('enforces maxNodes, maxDepth, and maxTimeMs budgets with exact truncation reasons', () => {
    const root = createFakeDom({
      tag: 'div',
      children: [
        {
          tag: 'section',
          children: [{ tag: 'article', children: [{ tag: 'p' }] }],
        },
        { tag: 'footer' },
      ],
    });
    let tick = 0;

    const byNodes = captureSnapshot(root, { maxNodes: 2, now: () => 0 });
    const byDepth = captureSnapshot(root, { maxDepth: 1, now: () => 0 });
    const byTime = captureSnapshot(root, {
      maxTimeMs: 10,
      now: () => {
        const current = tick;
        tick += 15;
        return current;
      },
    });

    expect(byNodes.truncation.truncated).toBe(true);
    expect(byNodes.truncation.reason).toBe('max-nodes');
    expect(byNodes.nodes).toHaveLength(2);
    expect(byDepth.truncation.truncated).toBe(true);
    expect(byDepth.truncation.reason).toBe('max-depth');
    expect(byDepth.nodes.map((node) => node.tag)).toEqual(['div', 'section', 'footer']);
    expect(byTime.truncation.truncated).toBe(true);
    expect(byTime.truncation.reason).toBe('max-time');
  });

  it('forwards maxStringLength into redacted selectors and redacts emails even when maxStringLength is tiny', () => {
    const sampleEmail = ['a', 'b.com'].join('@');
    const root = createFakeDom({
      tag: 'main',
      children: [
        {
          tag: 'div',
          attributes: { id: sampleEmail },
        },
        {
          tag: 'section',
          attributes: { 'data-miga-key': 'very-long-feature-card-identifier' },
        },
        {
          tag: 'article',
          attributes: { id: 'very-long-article-dom-identifier' },
        },
      ],
    });

    const tiny = captureSnapshot(root, { maxStringLength: 5, now: () => 0 });
    const bounded = captureSnapshot(root, { maxStringLength: 16, now: () => 0 });

    const emailNode = tiny.nodes[1];
    expect(emailNode?.domId).toBeNull();
    expect(emailNode?.selector).toBe('main:nth-of-type(1) > div#[redacted]');
    expect(emailNode?.selector).not.toContain(sampleEmail);

    const keyNode = bounded.nodes[2];
    const idNode = bounded.nodes[3];
    expect(keyNode?.migaKey).toBe('very-long-featur');
    expect(keyNode?.selector).toBe('section[data-miga-key="very-long-featur"]');
    expect(idNode?.domId).toBe('very-long-articl');
    expect(idNode?.selector).toBe('article#very-long-articl');
  });

  it('sanitizes each distinct class attribute once per capture and never reuses it in the next capture', () => {
    const utility = Array.from({ length: 15 }, (_, index) => `u-${index}-px-4`);
    const root = createFakeDom({
      tag: 'main',
      children: Array.from({ length: 40 }, () => ({
        tag: 'div',
        classes: ['card', ...utility, 'token_secret'],
      })),
    });
    const classListReads = countClassListReads(root.children);

    const first = captureSnapshot(root, { now: () => 0 });
    const second = captureSnapshot(root, { now: () => 0 });

    expect(classListReads()).toBe(2);
    const cards = first.nodes.slice(1);
    expect(cards).toHaveLength(40);
    for (const [index, card] of cards.entries()) {
      expect(card.classes.slice(0, 4)).toEqual(['[redacted]', 'card', 'u-0-px-4', 'u-1-px-4']);
      expect(card.classes).toHaveLength(17);
      const nth = index > 0 ? `:nth-of-type(${index + 1})` : '';
      expect(card.selector).toBe(`main:nth-of-type(1) > div.[redacted].card.u-0-px-4${nth}`);
    }
    expect(second.nodes).toEqual(first.nodes);
    expect(JSON.stringify(first.nodes)).not.toContain('token_secret');
  });

  it('keys the class cache on the attribute classList reflects, not a same-named foreign attribute', () => {
    const foreign: FakeElementConfig = {
      tag: 'div',
      classes: ['api-key-card'],
      foreignClass: 'btn',
    };
    const plain: FakeElementConfig = { tag: 'div', classes: ['btn'] };

    const foreignFirst = captureSnapshot(
      createFakeDom({ tag: 'main', children: [foreign, plain] }),
      {
        now: () => 0,
      },
    );
    const plainFirst = captureSnapshot(createFakeDom({ tag: 'main', children: [plain, foreign] }), {
      now: () => 0,
    });

    expect(foreignFirst.nodes.map((node) => node.classes)).toEqual([[], ['[redacted]'], ['btn']]);
    expect(plainFirst.nodes.map((node) => node.classes)).toEqual([[], ['btn'], ['[redacted]']]);
  });
});
