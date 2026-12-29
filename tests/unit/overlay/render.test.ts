import { describe, expect, it } from 'vitest';
import type { Change, ChangeKind, Diff, NodeRecord, Snapshot } from '@/core/types';
import { SCHEMA_VERSION } from '@/core/types';
import { mountOverlay } from '@/overlay/mount';
import { createInspectorPanel } from '@/overlay/panel';
import {
  docRectToViewport,
  filterVisibleChanges,
  formatChangeBadge,
  renderMarksLayer,
  symbolForKind,
} from '@/overlay/render';
import { buildOverlayStyles, DEFAULT_OVERLAY_THEME } from '@/overlay/styles';

const ALL_KINDS = new Set<ChangeKind>(['added', 'removed', 'moved', 'resized', 'style-changed']);

function createNode(id: string, x = 20, y = 40): NodeRecord {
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
    docRect: { x, y, width: 120, height: 48 },
    viewportRect: { x, y, width: 120, height: 48 },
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

function createMinimalDiff(changes: readonly Change[]): Diff {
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
    capturedNodes: 2,
    maxNodes: 1000,
    maxDepth: 32,
    elapsedMs: 1,
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    settleReason: 'manual',
    comparable: true,
    incomparableReason: null,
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
      total: changes.length,
    },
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

describe('formatChangeBadge', () => {
  it('formats added and removed tags with distinct symbols', () => {
    const added = createChange({ id: 'c1', kind: 'added', tag: 'button' });
    const removed = createChange({ id: 'c2', kind: 'removed', tag: 'div' });

    expect(formatChangeBadge(added)).toBe('+ button');
    expect(formatChangeBadge(removed)).toBe('− div');
  });

  it('formats moved deltas with signed offsets', () => {
    const moved = createChange({ id: 'c3', kind: 'moved', dx: 12, dy: -4 });

    expect(formatChangeBadge(moved)).toBe('→ +12, -4');
  });

  it('formats resized deltas with the resize symbol', () => {
    const resized = createChange({ id: 'c4', kind: 'resized', dw: 20, dh: 8 });

    expect(formatChangeBadge(resized)).toBe('⤢ +20×8');
  });

  it('formats single and multiple style deltas', () => {
    const single = createChange({
      id: 'c5',
      kind: 'style-changed',
      styleDeltas: [{ property: 'paddingTop', before: '8px', after: '16px' }],
    });
    const multiple = createChange({
      id: 'c6',
      kind: 'style-changed',
      styleDeltas: [
        { property: 'paddingTop', before: '8px', after: '16px' },
        { property: 'color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' },
        { property: 'fontSize', before: '14px', after: '16px' },
      ],
    });

    expect(formatChangeBadge(single)).toBe('~ paddingTop');
    expect(formatChangeBadge(multiple)).toBe('~ paddingTop +2');
  });
});

describe('filterVisibleChanges', () => {
  it('excludes inactive kinds and descendant shifts derived from a moved ancestor', () => {
    const changes: readonly Change[] = [
      createChange({ id: 'c1', kind: 'added' }),
      createChange({ id: 'c2', kind: 'moved', dx: 0, dy: 24 }),
      createChange({ id: 'c3', kind: 'moved', dx: 0, dy: 24, derivedFromAncestorId: 'c2' }),
      createChange({ id: 'c4', kind: 'style-changed' }),
    ];
    const active = new Set<ChangeKind>(['added', 'moved']);

    const visible = filterVisibleChanges(changes, active, true);

    expect(visible.map((item) => item.id)).toEqual(['c1', 'c2']);
  });

  it('suppresses removed ghost boxes when diff is incomparable', () => {
    const changes: readonly Change[] = [
      createChange({ id: 'c1', kind: 'added' }),
      createChange({ id: 'c2', kind: 'removed' }),
      createChange({ id: 'c3', kind: 'style-changed' }),
    ];

    const comparableVisible = filterVisibleChanges(changes, ALL_KINDS, true);
    const incomparableVisible = filterVisibleChanges(changes, ALL_KINDS, false);

    expect(comparableVisible.map((item) => item.id)).toEqual(['c1', 'c2', 'c3']);
    expect(incomparableVisible.map((item) => item.id)).toEqual(['c1', 'c3']);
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
    expect(css).toContain('all: initial;');
    expect(css).toContain('--miga-scale: 1;');
    expect(css).toContain('--miga-paper: #f8f3e6;');
    expect(css).toContain('--miga-ink: #252820;');
    expect(css).toContain(DEFAULT_OVERLAY_THEME.added);
    expect(css).toContain(DEFAULT_OVERLAY_THEME.removed);
    expect(css).toContain(DEFAULT_OVERLAY_THEME.moved);
    expect(css).toContain(DEFAULT_OVERLAY_THEME.resized);
    expect(css).toContain(DEFAULT_OVERLAY_THEME.styleChanged);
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
