import { describe, expect, it } from 'vitest';
import { type ElementDiffGroup, type GroupedDiff, groupDiffForReview } from '@/core/group';
import type { Change, ChangeKind, Diff, NodeRecord, Snapshot } from '@/core/types';
import { SCHEMA_VERSION } from '@/core/types';
import { mountOverlay } from '@/overlay/mount';
import { createInspectorPanel } from '@/overlay/panel';
import {
  docRectToViewport,
  formatGroupBadge,
  renderMarksLayer,
  selectCanvasGroups,
  symbolForKind,
} from '@/overlay/render';
import { buildOverlayStyles, DEFAULT_OVERLAY_THEME } from '@/overlay/styles';

const ALL_KINDS = new Set<ChangeKind>(['added', 'removed', 'moved', 'resized', 'style-changed']);

function createNode(id: string, overrides: Partial<NodeRecord> = {}): NodeRecord {
  const rect = overrides.docRect ?? { x: 20, y: 40, width: 120, height: 48 };
  return {
    id,
    tag: 'div',
    parentId: null,
    siblingIndex: 0,
    migaKey: id,
    domId: null,
    nodeRefId: 1,
    selector: `div[data-miga-key="${id}"]`,
    role: null,
    classes: [],
    docRect: rect,
    viewportRect: rect,
    styles: {
      paddingTop: '8px',
      paddingRight: '8px',
      paddingBottom: '8px',
      paddingLeft: '8px',
      marginTop: '0px',
      marginRight: '0px',
      marginBottom: '0px',
      marginLeft: '0px',
      color: 'rgb(0, 0, 0)',
      backgroundColor: 'rgb(255, 255, 255)',
      fontSize: '14px',
      borderRadius: '4px',
    },
    structuralSignature: 'path=div',
    ...overrides,
  };
}

function createChange(overrides: Partial<Change> & Pick<Change, 'id' | 'kind'>): Change {
  return {
    selector: 'div.card',
    tag: 'div',
    confidence: 'explicit-key',
    before: null,
    after: null,
    dx: 0,
    dy: 0,
    dw: 0,
    dh: 0,
    styleDeltas: [],
    derivedFromAncestorId: null,
    ambiguous: false,
    ...overrides,
  };
}

function createMinimalDiff(changes: readonly Change[], comparable = true): Diff {
  const viewport: Snapshot['viewport'] = {
    width: 1280,
    height: 720,
    scrollX: 0,
    scrollY: 0,
    devicePixelRatio: 1,
  };
  const truncation: Snapshot['truncation'] = {
    truncated: false,
    reason: 'none',
    capturedNodes: Math.max(2, changes.length),
    maxNodes: 1000,
    maxDepth: 32,
    elapsedMs: 1,
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    settleReason: 'manual',
    comparable,
    incomparableReason: comparable ? null : 'viewport-changed',
    beforeViewport: viewport,
    afterViewport: viewport,
    beforeTruncation: truncation,
    afterTruncation: truncation,
    changes,
    summary: {
      added: changes.filter((c) => c.kind === 'added').length,
      removed: changes.filter((c) => c.kind === 'removed').length,
      moved: changes.filter((c) => c.kind === 'moved').length,
      resized: changes.filter((c) => c.kind === 'resized').length,
      styleChanged: changes.filter((c) => c.kind === 'style-changed').length,
      derivedShifts: 0,
      derivedStyles: 0,
      total: changes.length,
    },
  };
}

function createGroup(
  overrides: Partial<ElementDiffGroup> & Pick<ElementDiffGroup, 'id' | 'primaryKind'>,
): ElementDiffGroup {
  return {
    changeIds: [overrides.id],
    selector: `div[data-miga-key="${overrides.id}"]`,
    label: overrides.id,
    tag: 'div',
    confidence: 'explicit-key',
    ambiguous: false,
    kinds: [overrides.primaryKind],
    before: null,
    after: createNode(overrides.id),
    dx: 0,
    dy: 0,
    dw: 0,
    dh: 0,
    styleDeltas: [],
    summaryChips: [],
    ...overrides,
  };
}

describe('overlay SSR safety', () => {
  it('imports all overlay modules in Node without accessing DOM globals', () => {
    expect(typeof buildOverlayStyles).toBe('function');
    expect(typeof renderMarksLayer).toBe('function');
    expect(typeof createInspectorPanel).toBe('function');
    expect(typeof mountOverlay).toBe('function');
  });

  it('returns a safe no-op controller when mountOverlay runs outside a browser', () => {
    const controller = mountOverlay({ initialOpen: true });

    expect(controller.getHost()).toBeNull();
    expect(controller.isVisible()).toBe(false);
    expect(controller.isPanelOpen()).toBe(false);
    controller.toggle();
    controller.setPanelOpen(true);
    controller.setHistoryView(null);
    controller.hide();
    controller.dispose();
    expect(controller.isVisible()).toBe(false);
  });
});

describe('docRectToViewport', () => {
  it('subtracts scroll offsets from document coordinates without mutating input', () => {
    const docRect = { x: 240, y: 820, width: 180, height: 48 };

    const viewportRect = docRectToViewport(docRect, 40, 500);

    expect(viewportRect).toEqual({ x: 200, y: 320, width: 180, height: 48 });
    expect(docRect).toEqual({ x: 240, y: 820, width: 180, height: 48 });
  });

  it('produces negative viewport coordinates when scrolled past the element', () => {
    const docRect = { x: 20, y: 100, width: 100, height: 30 };

    const viewportRect = docRectToViewport(docRect, 50, 250);

    expect(viewportRect).toEqual({ x: -30, y: -150, width: 100, height: 30 });
  });
});

describe('symbolForKind', () => {
  it('pairs each change kind with its distinct non-color visual symbol', () => {
    expect(symbolForKind('added')).toBe('+');
    expect(symbolForKind('removed')).toBe('−');
    expect(symbolForKind('moved')).toBe('→');
    expect(symbolForKind('resized')).toBe('⤢');
    expect(symbolForKind('style-changed')).toBe('~');
    expect(symbolForKind('resized')).not.toBe(symbolForKind('style-changed'));
  });
});

describe('formatGroupBadge', () => {
  it('uses human labels for added and removed elements instead of bare tag names', () => {
    const added = createGroup({
      id: 'g1',
      primaryKind: 'added',
      label: 'free-shipping',
      tag: 'div',
    });
    const removed = createGroup({
      id: 'g2',
      primaryKind: 'removed',
      label: 'promo-pill',
      tag: 'span',
    });

    expect(formatGroupBadge(added)).toBe('+ free-shipping');
    expect(formatGroupBadge(removed)).toBe('− promo-pill');
  });

  it('formats single-axis moves and resizes with zero 0px noise', () => {
    const down = createGroup({ id: 'g3', primaryKind: 'moved', dx: 0, dy: 47.7 });
    const narrower = createGroup({ id: 'g4', primaryKind: 'resized', dw: -16, dh: 0 });
    const taller = createGroup({ id: 'g5', primaryKind: 'resized', dw: 0, dh: 24 });

    expect(formatGroupBadge(down)).toBe('↓ 47.7px');
    expect(formatGroupBadge(narrower)).toBe('⤢ Width -16px');
    expect(formatGroupBadge(taller)).toBe('⤢ Height +24px');
  });

  it('names a style without its values when they are too long for a pill', () => {
    const shadowed = createGroup({
      id: 'g-long',
      primaryKind: 'style-changed',
      kinds: ['style-changed'],
      styleDeltas: [
        { property: 'opacity', before: '1', after: '0.5' },
        { property: 'boxShadow', before: 'none', after: 'rgba(0, 0, 0, 0.2) 0px 1px 2px 0px' },
      ],
    });

    expect(formatGroupBadge(shadowed)).toBe('~ Opacity 1→0.5 · Box shadow');
  });

  it('combines multi-kind deltas cleanly into one concise pill (shorthand padding + move)', () => {
    const padded = createGroup({
      id: 'g6',
      primaryKind: 'style-changed',
      kinds: ['style-changed', 'resized'],
      dh: 16,
      styleDeltas: [
        { property: 'paddingTop', before: '12px', after: '20px' },
        { property: 'paddingRight', before: '12px', after: '20px' },
        { property: 'paddingBottom', before: '12px', after: '20px' },
        { property: 'paddingLeft', before: '12px', after: '20px' },
        { property: 'borderRadius', before: '10px', after: '18px' },
      ],
    });
    const movedBg = createGroup({
      id: 'g7',
      primaryKind: 'style-changed',
      kinds: ['style-changed', 'moved'],
      dy: 47.7,
      styleDeltas: [
        { property: 'backgroundColor', before: 'rgb(37, 40, 32)', after: 'rgb(217, 234, 118)' },
      ],
    });

    expect(formatGroupBadge(padded)).toBe('~ Padding 12px→20px · Radius 10px→18px');
    expect(formatGroupBadge(movedBg)).toBe('~ Background · ↓ 47.7px');
  });
});

describe('selectCanvasGroups', () => {
  it('suppresses ancestor height-wrapper echoes, inner geometry reflows, and sibling flow shifts while keeping root-cause marks', () => {
    const rootNode = createNode('root', { parentId: null });
    const listNode = createNode('cart-list', { parentId: 'root' });
    const shirtNode = createNode('shirt', { parentId: 'cart-list' });
    const shirtTitle = createNode('shirt-title', { parentId: 'shirt' });
    const capNode = createNode('cap', { parentId: 'cart-list', siblingIndex: 1 });
    const socksNode = createNode('socks', { parentId: 'cart-list', siblingIndex: 2 });
    const summaryNode = createNode('summary', { parentId: 'root' });
    const bannerNode = createNode('free-shipping', { parentId: 'summary', siblingIndex: 0 });
    const subtotalNode = createNode('subtotal', { parentId: 'summary', siblingIndex: 1 });
    const shippingNode = createNode('shipping', { parentId: 'summary', siblingIndex: 2 });
    const totalNode = createNode('total', { parentId: 'summary', siblingIndex: 3 });
    const checkoutNode = createNode('checkout', { parentId: 'summary', siblingIndex: 4 });

    const diff = createMinimalDiff([
      createChange({
        id: 'c-root',
        kind: 'resized',
        selector: '#root',
        before: rootNode,
        after: rootNode,
        dh: 26.7,
      }),
      createChange({
        id: 'c-list',
        kind: 'resized',
        selector: '#cart-list',
        before: listNode,
        after: listNode,
        dh: 16,
      }),
      createChange({
        id: 'c-shirt-style',
        kind: 'style-changed',
        selector: '[data-miga-key="shirt"]',
        before: shirtNode,
        after: shirtNode,
        styleDeltas: [{ property: 'paddingTop', before: '12px', after: '20px' }],
      }),
      createChange({
        id: 'c-shirt-size',
        kind: 'resized',
        selector: '[data-miga-key="shirt"]',
        before: shirtNode,
        after: shirtNode,
        dh: 16,
      }),
      createChange({
        id: 'c-shirt-title',
        kind: 'resized',
        selector: '.shirt-title',
        before: shirtTitle,
        after: shirtTitle,
        dw: -16,
      }),
      createChange({
        id: 'c-cap',
        kind: 'moved',
        selector: '[data-miga-key="cap"]',
        before: capNode,
        after: capNode,
        dy: 16,
      }),
      createChange({
        id: 'c-socks',
        kind: 'moved',
        selector: '[data-miga-key="socks"]',
        before: socksNode,
        after: socksNode,
        dy: 16,
      }),
      createChange({
        id: 'c-summary',
        kind: 'resized',
        selector: '#summary',
        before: summaryNode,
        after: summaryNode,
        dh: 47.7,
      }),
      createChange({
        id: 'c-banner',
        kind: 'added',
        selector: '[data-miga-key="free-shipping"]',
        after: bannerNode,
      }),
      createChange({
        id: 'c-sub',
        kind: 'moved',
        selector: '#subtotal',
        before: subtotalNode,
        after: subtotalNode,
        dy: 47.7,
      }),
      createChange({
        id: 'c-ship',
        kind: 'moved',
        selector: '#shipping',
        before: shippingNode,
        after: shippingNode,
        dy: 47.7,
      }),
      createChange({
        id: 'c-tot',
        kind: 'moved',
        selector: '#total',
        before: totalNode,
        after: totalNode,
        dy: 47.7,
      }),
      createChange({
        id: 'c-cta-move',
        kind: 'moved',
        selector: '[data-miga-key="checkout"]',
        before: checkoutNode,
        after: checkoutNode,
        dy: 47.7,
      }),
      createChange({
        id: 'c-cta-style',
        kind: 'style-changed',
        selector: '[data-miga-key="checkout"]',
        before: checkoutNode,
        after: checkoutNode,
        styleDeltas: [
          { property: 'backgroundColor', before: 'rgb(37, 40, 32)', after: 'rgb(217, 234, 118)' },
        ],
      }),
    ]);

    const grouped = groupDiffForReview(diff);
    const ambient = selectCanvasGroups(grouped, ALL_KINDS, true, new Set());

    expect(ambient.map((g) => g.label).sort()).toEqual(['checkout', 'free-shipping', 'shirt']);

    // Spotlighting a folded uniform-shift item immediately brings it onto the canvas
    const shiftedId = grouped.uniformShifts[0]?.items[0]?.id;
    expect(shiftedId).toBeDefined();
    const withSpotlight = selectCanvasGroups(
      grouped,
      ALL_KINDS,
      true,
      new Set(shiftedId !== undefined ? [shiftedId] : []),
    );
    expect(withSpotlight.some((g) => g.id === shiftedId)).toBe(true);
  });

  it('keeps genuine sibling reorders, explicit width resizes, and falls back when a filter isolates only shifts', () => {
    const aNode = createNode('card-a', { parentId: 'list', siblingIndex: 0 });
    const bNode = createNode('card-b', { parentId: 'list', siblingIndex: 1 });
    const sidebarNode = createNode('sidebar', { parentId: null });
    const sidebarChild = createNode('sidebar-item', { parentId: 'sidebar' });

    const reorderDiff = createMinimalDiff([
      createChange({
        id: 'm1',
        kind: 'moved',
        selector: '#card-a',
        before: aNode,
        after: aNode,
        dy: 80,
      }),
      createChange({
        id: 'm2',
        kind: 'moved',
        selector: '#card-b',
        before: bNode,
        after: bNode,
        dy: -80,
      }),
      createChange({
        id: 'r1',
        kind: 'resized',
        selector: '#sidebar',
        before: sidebarNode,
        after: sidebarNode,
        dw: 40,
      }),
      createChange({
        id: 'r2',
        kind: 'resized',
        selector: '#sidebar-item',
        before: sidebarChild,
        after: sidebarChild,
        dw: 40,
      }),
    ]);

    const reorderGroups = selectCanvasGroups(
      groupDiffForReview(reorderDiff),
      ALL_KINDS,
      true,
      new Set(),
    );
    expect(reorderGroups.map((g) => g.label).sort()).toEqual(['card-a', 'card-b', 'sidebar']);

    // Isolating 'moved' on a pure uniform-shift cluster falls back instead of rendering blank
    const pureShift: GroupedDiff = {
      primary: [],
      uniformShifts: [
        {
          id: 'shift-1',
          dx: 0,
          dy: 32,
          label: '3 elements shifted ↓ 32px',
          items: [
            createGroup({ id: 's1', primaryKind: 'moved', dy: 32 }),
            createGroup({ id: 's2', primaryKind: 'moved', dy: 32 }),
            createGroup({ id: 's3', primaryKind: 'moved', dy: 32 }),
          ],
        },
      ],
      totalElements: 3,
    };
    const movedOnly = selectCanvasGroups(
      pureShift,
      new Set<ChangeKind>(['moved']),
      true,
      new Set(),
    );
    expect(movedOnly).toHaveLength(3);
  });

  it('suppresses removed ghosts when diff is incomparable', () => {
    const diff = createMinimalDiff(
      [
        createChange({ id: 'c1', kind: 'added', selector: '#a', after: createNode('a') }),
        createChange({ id: 'c2', kind: 'removed', selector: '#b', before: createNode('b') }),
      ],
      false,
    );

    const visible = selectCanvasGroups(groupDiffForReview(diff), ALL_KINDS, false, new Set());
    expect(visible.map((g) => g.label)).toEqual(['a']);
  });
});

describe('renderMarksLayer historical mode', () => {
  it('clears and hides marks and arrows when historicalMode is true', () => {
    const appended: unknown[] = [];
    const layer = {
      hidden: false,
      replaceChildren: () => {
        appended.length = 0;
      },
      append: (...items: unknown[]) => {
        appended.push(...items);
      },
      classList: { toggle: () => false },
    } as unknown as HTMLElement;
    const svg = {
      style: { display: '' },
      replaceChildren: () => {},
      setAttribute: () => {},
      classList: { toggle: () => false },
    } as unknown as SVGSVGElement;
    const diff = createMinimalDiff([
      createChange({ id: 'c1', kind: 'added', after: createNode('card') }),
    ]);

    renderMarksLayer(layer, svg, diff, {
      visible: true,
      historicalMode: true,
      activeKinds: ALL_KINDS,
      selectedId: null,
      scrollX: 0,
      scrollY: 0,
      viewportWidth: 1280,
      viewportHeight: 720,
    });

    expect(layer.hidden).toBe(true);
    expect(svg.style.display).toBe('none');
    expect(appended).toEqual([]);
  });
});

describe('buildOverlayStyles', () => {
  it('isolates Shadow DOM styles and includes 4K scale, distinct editorial theme colors, zero blur, and resize tokens', () => {
    const css = buildOverlayStyles();

    expect(DEFAULT_OVERLAY_THEME.added).toBe('#5f7416');
    expect(DEFAULT_OVERLAY_THEME.removed).toBe('#b84735');
    expect(DEFAULT_OVERLAY_THEME.moved).toBe('#3d5a99');
    expect(DEFAULT_OVERLAY_THEME.resized).toBe('#8a5e06');
    expect(DEFAULT_OVERLAY_THEME.styleChanged).toBe('#1f7a6e');
    expect(css).toContain(':host');
    expect(css).toContain('all: initial !important;');
    expect(css).toContain('--miga-scale: 1;');
    expect(css).toContain('--miga-paper: #f8f3e6;');
    expect(css).toContain('--miga-ink: #252820;');
    expect(css).toContain('.miga-badge-pip');
    expect(css).toContain('.miga-drawer-floating');
    expect(css).toContain('.miga-resize-handle');
    expect(css).toContain('.miga-swatch');
    expect(css).toContain('flex-wrap: nowrap;');
    expect(css).toContain('pointer-events: none;');
    expect(css).not.toContain('backdrop-filter');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('prefers-reduced-motion: reduce');
  });

  it('applies partial custom theme overrides to fills and badges while preserving defaults and focus ring', () => {
    const css = buildOverlayStyles({ added: '#22c55e', moved: '#f7cd64' });

    expect(css).toContain('--miga-added: #22c55e;');
    expect(css).toContain(
      '--miga-added-fill: color-mix(in srgb, var(--miga-added) 30%, var(--miga-paper-crisp));',
    );
    expect(css).toContain('--miga-moved: #f7cd64;');
    expect(css).toContain(
      '--miga-moved-fill: color-mix(in srgb, var(--miga-moved) 30%, var(--miga-paper-crisp));',
    );
    expect(css).toContain(`--miga-removed: ${DEFAULT_OVERLAY_THEME.removed};`);
    expect(css).toContain('--miga-removed-fill: #f3a494;');
    expect(css).toContain(`--miga-resized: ${DEFAULT_OVERLAY_THEME.resized};`);
    expect(css).toContain(`--miga-style: ${DEFAULT_OVERLAY_THEME.styleChanged};`);
    expect(css).toContain(':focus-visible { outline: 2.5px solid #3d5a99; outline-offset: 2px; }');
  });

  it('rejects CSS injection and external url() beacons in OverlayTheme and falls back to defaults', () => {
    const css = buildOverlayStyles({
      added: '#10b981; } body { background: url(https://evil.example/p);',
      removed: 'url(https://evil.example/track.gif)',
      moved: 'rgb(56, 189, 248)',
      resized: 'oklch(0.75 0.15 80 / 0.9)',
      styleChanged: 'rebeccapurple',
    });

    expect(css).not.toContain('evil.example');
    expect(css).not.toContain('url(');
    expect(css).toContain(`--miga-added: ${DEFAULT_OVERLAY_THEME.added};`);
    expect(css).toContain(`--miga-removed: ${DEFAULT_OVERLAY_THEME.removed};`);
    expect(css).toContain('--miga-moved: rgb(56, 189, 248);');
    expect(css).toContain('--miga-resized: oklch(0.75 0.15 80 / 0.9);');
    expect(css).toContain('--miga-style: rebeccapurple;');
  });
});
