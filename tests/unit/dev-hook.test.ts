import { describe, expect, it, vi } from 'vitest';
import type {
  NodeRecord,
  Snapshot,
  StyleSnapshot,
  TruncationReport,
  ViewportMeta,
} from '@/core/types';
import { createDevHook, createMiga } from '@/index';

const BASE_VIEWPORT: ViewportMeta = {
  width: 1280,
  height: 800,
  scrollX: 0,
  scrollY: 0,
  devicePixelRatio: 1,
};

const CLEAN_TRUNCATION: TruncationReport = {
  truncated: false,
  reason: 'none',
  capturedNodes: 3,
  maxNodes: 1000,
  maxDepth: 32,
  elapsedMs: 1,
};

const DEFAULT_STYLES: StyleSnapshot = {
  paddingTop: '12px',
  paddingRight: '12px',
  paddingBottom: '12px',
  paddingLeft: '12px',
  marginTop: '0px',
  marginRight: '0px',
  marginBottom: '0px',
  marginLeft: '0px',
  color: 'rgb(37, 40, 32)',
  backgroundColor: 'rgb(248, 243, 230)',
  fontSize: '16px',
  borderRadius: '8px',
};

function makeNode(
  key: string,
  tag: string,
  rect: { x: number; y: number; width: number; height: number },
  styleOverrides?: Partial<StyleSnapshot>,
): NodeRecord {
  return {
    id: `key:${key}`,
    migaKey: key,
    domId: null,
    nodeRefId: null,
    tag,
    role: null,
    selector: `${tag}[data-miga-key="${key}"]`,
    parentId: null,
    siblingIndex: 0,
    classes: [],
    docRect: { ...rect },
    viewportRect: { ...rect },
    styles: { ...DEFAULT_STYLES, ...styleOverrides },
    structuralSignature: `${tag}|root`,
  };
}

function makeSnapshot(
  nodes: readonly NodeRecord[],
  options?: { viewport?: Partial<ViewportMeta>; truncation?: Partial<TruncationReport> },
): Snapshot {
  return {
    capturedAtMs: Date.now(),
    viewport: { ...BASE_VIEWPORT, ...options?.viewport },
    nodes,
    truncation: { ...CLEAN_TRUNCATION, capturedNodes: nodes.length, ...options?.truncation },
  };
}

interface PageState {
  headerPadding: string;
  cardMargin: string;
  buttonHeight: number;
  navColor?: string;
}

function snapState(
  state: PageState,
  options?: { viewport?: Partial<ViewportMeta>; truncation?: Partial<TruncationReport> },
): Snapshot {
  const nodes: NodeRecord[] = [
    makeNode(
      'site-header',
      'header',
      { x: 0, y: 0, width: 1280, height: 64 },
      { paddingTop: state.headerPadding },
    ),
    makeNode(
      'product-card',
      'article',
      { x: 24, y: 96, width: 320, height: 180 },
      { marginTop: state.cardMargin },
    ),
    makeNode('checkout-btn', 'button', { x: 24, y: 300, width: 220, height: state.buttonHeight }),
  ];
  if (state.navColor !== undefined) {
    nodes.push(
      makeNode(
        'site-nav',
        'nav',
        { x: 400, y: 12, width: 320, height: 40 },
        { color: state.navColor },
      ),
    );
  }
  return makeSnapshot(nodes, options);
}

describe('createDevHook (Latest, Session, and Pinned baseline references)', () => {
  it('starts empty, frozen, read-only, and never introduces implicit fallbacks between references', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    expect(Object.isFrozen(dev.hook)).toBe(true);
    expect(Object.keys(dev.hook).sort()).toEqual([
      'getBaselinePrompt',
      'getBaselineReport',
      'getCumulativePrompt',
      'getCumulativeReport',
      'getLastPrompt',
      'getLastReport',
      'getStatus',
    ]);
    expect(dev.hook.getLastReport()).toBeNull();
    expect(dev.hook.getLastPrompt()).toBeNull();
    expect(dev.hook.getBaselineReport()).toBeNull();
    expect(dev.hook.getBaselinePrompt()).toBeNull();
    expect(dev.hook.getCumulativeReport()).toBeNull();
    expect(dev.hook.getCumulativePrompt()).toBeNull();

    const status = dev.hook.getStatus();
    expect(status.historyCount).toBe(0);
    expect(status.hasSessionBaseline).toBe(false);
    expect(status.hasPinnedBaseline).toBe(false);
    expect(status.continuityBroken).toBe(false);
    expect(status.latest.available).toBe(false);
    expect(status.baseline.available).toBe(false);
    expect(status.cumulative.available).toBe(false);

    // Record a diff without any sessionBaseline or pinnedBaseline: neither falls back to latest.
    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    const s1 = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 40 });
    const d1 = miga.compare(s0, s1, { settleReason: 'settled' });
    miga.show(d1);
    dev.onDiff(d1, s1);

    expect(dev.hook.getLastReport()?.summary.styleChanged).toBe(1);
    expect(dev.hook.getBaselineReport()).toBeNull();
    expect(dev.hook.getBaselinePrompt()).toBeNull();
    expect(dev.hook.getCumulativeReport()).toBeNull();
    expect(dev.hook.getCumulativePrompt()).toBeNull();

    dev.dispose();
    miga.dispose();
  });

  it('catches early-tick header regressions across autonomous multi-tick HMR edits without human intervention', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    dev.onSessionBaseline(s0);

    // Tick 1: unintended header change
    const s1 = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 40 });
    const d1 = miga.compare(s0, s1, { settleReason: 'settled' });
    miga.show(d1);
    dev.onDiff(d1, s1);

    // Tick 2: unrelated element tweak
    const s2 = snapState({ headerPadding: '24px', cardMargin: '16px', buttonHeight: 40 });
    const d2 = miga.compare(s1, s2, { settleReason: 'settled' });
    miga.show(d2);
    dev.onDiff(d2, s2);

    // Tick 3: intended checkout button change
    const s3 = snapState({ headerPadding: '24px', cardMargin: '16px', buttonHeight: 56 });
    const d3 = miga.compare(s2, s3, { settleReason: 'settled' });
    miga.show(d3);
    dev.onDiff(d3, s3);

    // Latest sees ONLY tick 3 (button)
    const latest = dev.hook.getLastReport();
    expect(latest?.changes.map((c) => c.selector)).toEqual([
      'button[data-miga-key="checkout-btn"]',
    ]);

    // Cumulative (session) STILL surfaces tick 1's header regression + tick 2 + tick 3
    const cumulative = dev.hook.getCumulativeReport();
    expect(cumulative?.comparable).toBe(true);
    expect(cumulative?.changes.map((c) => c.selector)).toContain(
      'header[data-miga-key="site-header"]',
    );
    expect(cumulative?.changes.map((c) => c.selector)).toContain(
      'article[data-miga-key="product-card"]',
    );
    expect(cumulative?.changes.map((c) => c.selector)).toContain(
      'button[data-miga-key="checkout-btn"]',
    );
    expect(dev.hook.getCumulativePrompt()).toContain('site-header');

    // Manual baseline remains null (no implicit fallback!)
    expect(dev.hook.getBaselineReport()).toBeNull();
    const status = dev.hook.getStatus();
    expect(status.hasSessionBaseline).toBe(true);
    expect(status.hasPinnedBaseline).toBe(false);
    expect(status.latest.origin).toBe('latest-hmr');
    expect(status.cumulative.origin).toBe('session-start');
    expect(status.cumulative.available).toBe(true);
    expect(status.baseline.available).toBe(false);

    dev.dispose();
    miga.dispose();
  });

  it('takes a newer session baseline until the first diff, and none after it', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);
    const fontLoading = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 30 });
    const fontReady = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    const edited = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 40 });

    dev.onSessionBaseline(fontLoading);
    dev.onSessionBaseline(fontReady);
    dev.onDiff(miga.compare(fontReady, edited, { settleReason: 'settled' }), edited);
    dev.onSessionBaseline(edited);

    expect(dev.hook.getCumulativeReport()?.changes.map((c) => c.selector)).toEqual([
      'header[data-miga-key="site-header"]',
    ]);

    dev.dispose();
    miga.dispose();
  });

  it('preserves the original session snapshot across edit history rotation', () => {
    const miga = createMiga({ maxHistory: 3 });
    const dev = createDevHook(miga);

    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    dev.onSessionBaseline(s0);

    // Tick 1 introduces the regression that will be evicted from the 3-entry ring buffer
    let prev = s0;
    const s1 = snapState({ headerPadding: '28px', cardMargin: '0px', buttonHeight: 40 });
    const d1 = miga.compare(prev, s1, { settleReason: 'settled' });
    miga.show(d1);
    dev.onDiff(d1, s1);
    prev = s1;

    // 5 more edits rotate history past maxHistory=3
    for (let step = 1; step <= 5; step += 1) {
      const next = snapState({
        headerPadding: '28px',
        cardMargin: `${step * 4}px`,
        buttonHeight: 40 + step * 2,
      });
      const diff = miga.compare(prev, next, { settleReason: 'settled' });
      miga.show(diff);
      dev.onDiff(diff, next);
      prev = next;
    }

    expect(miga.getHistory().entries.length).toBe(3);
    expect(dev.hook.getStatus().historyCount).toBe(3);

    // Tick 1's header regression is STILL observed in cumulative diff despite ring-buffer eviction!
    const cumulative = dev.hook.getCumulativeReport();
    expect(cumulative?.changes.map((c) => c.selector)).toContain(
      'header[data-miga-key="site-header"]',
    );

    dev.dispose();
    miga.dispose();
  });

  it('keeps automatic session baseline and manual pinned baseline cleanly separated', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    const s0 = snapState({
      headerPadding: '12px',
      cardMargin: '0px',
      buttonHeight: 40,
      navColor: 'rgb(37, 40, 32)',
    });
    dev.onSessionBaseline(s0);

    // Pre-task edit: header changes before human pins task baseline
    const s1 = snapState({
      headerPadding: '20px',
      cardMargin: '0px',
      buttonHeight: 40,
      navColor: 'rgb(37, 40, 32)',
    });
    const d1 = miga.compare(s0, s1, { settleReason: 'settled' });
    miga.show(d1);
    dev.onDiff(d1, s1);

    // Human pins task baseline at s1
    miga.pinBaseline(s1);

    // Task tick 1: unintended nav regression
    const s2 = snapState({
      headerPadding: '20px',
      cardMargin: '0px',
      buttonHeight: 40,
      navColor: 'rgb(200, 30, 30)',
    });
    const d2 = miga.compare(s1, s2, { settleReason: 'settled' });
    miga.show(d2);
    dev.onDiff(d2, s2);

    // Task tick 2: intended button change
    const s3 = snapState({
      headerPadding: '20px',
      cardMargin: '0px',
      buttonHeight: 56,
      navColor: 'rgb(200, 30, 30)',
    });
    const d3 = miga.compare(s2, s3, { settleReason: 'settled' });
    miga.show(d3);
    dev.onDiff(d3, s3);

    // Latest: button only
    expect(dev.hook.getLastReport()?.changes.map((c) => c.selector)).toEqual([
      'button[data-miga-key="checkout-btn"]',
    ]);
    // Pinned baseline: nav + button (excludes pre-pin header change!)
    const baselineSelectors = dev.hook.getBaselineReport()?.changes.map((c) => c.selector) ?? [];
    expect(baselineSelectors).toContain('nav[data-miga-key="site-nav"]');
    expect(baselineSelectors).toContain('button[data-miga-key="checkout-btn"]');
    expect(baselineSelectors).not.toContain('header[data-miga-key="site-header"]');

    // Cumulative (session): header + nav + button
    const sessionSelectors = dev.hook.getCumulativeReport()?.changes.map((c) => c.selector) ?? [];
    expect(sessionSelectors).toContain('header[data-miga-key="site-header"]');
    expect(sessionSelectors).toContain('nav[data-miga-key="site-nav"]');
    expect(sessionSelectors).toContain('button[data-miga-key="checkout-btn"]');

    // Clearing pinned baseline clears ONLY baseline, keeping cumulative intact
    miga.clearBaseline();
    expect(dev.hook.getBaselineReport()).toBeNull();
    expect(dev.hook.getStatus().hasPinnedBaseline).toBe(false);
    expect(dev.hook.getCumulativeReport()?.summary.total).toBe(3);

    dev.dispose();
    miga.dispose();
  });

  it('reflects reverted changes cleanly in cumulative and baseline reports', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    dev.onSessionBaseline(s0);
    miga.pinBaseline(s0);

    const s1 = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 40 });
    const d1 = miga.compare(s0, s1, { settleReason: 'settled' });
    miga.show(d1);
    dev.onDiff(d1, s1);

    // Revert header back to original 12px
    const s2 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    const d2 = miga.compare(s1, s2, { settleReason: 'settled' });
    miga.show(d2);
    dev.onDiff(d2, s2);

    expect(dev.hook.getLastReport()?.summary.styleChanged).toBe(1);
    expect(dev.hook.getBaselineReport()?.summary.total).toBe(0);
    expect(dev.hook.getCumulativeReport()?.summary.total).toBe(0);

    dev.dispose();
    miga.dispose();
  });

  it('propagates timeout settleReason and truncation honestly across all references', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    const s0 = snapState(
      { headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 },
      { truncation: { truncated: true, reason: 'max-nodes' } },
    );
    dev.onSessionBaseline(s0);
    miga.pinBaseline(s0);

    const s1 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 56 });
    const d1 = miga.compare(s0, s1, { settleReason: 'timeout' });
    miga.show(d1);
    dev.onDiff(d1, s1);

    const latest = dev.hook.getLastReport();
    const baseline = dev.hook.getBaselineReport();
    const cumulative = dev.hook.getCumulativeReport();

    expect(latest?.settleReason).toBe('timeout');
    expect(baseline?.settleReason).toBe('timeout');
    expect(cumulative?.settleReason).toBe('timeout');
    expect(cumulative?.beforeTruncation.truncated).toBe(true);

    expect(dev.hook.getCumulativePrompt()).toContain('timed out');
    expect(dev.hook.getCumulativePrompt()).toContain('truncated');

    const status = dev.hook.getStatus();
    expect(status.latest.settleReason).toBe('timeout');
    expect(status.baseline.settleReason).toBe('timeout');
    expect(status.cumulative.settleReason).toBe('timeout');
    expect(status.cumulative.truncated).toBe(true);

    dev.dispose();
    miga.dispose();
  });

  it('marks continuity broken on full-reload and never silently resets session baseline', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    dev.onSessionBaseline(s0);
    miga.pinBaseline(s0);

    // Full reload occurs
    const reloadDiff = miga.compare(s0, s0, { settleReason: 'full-reload' });
    miga.show(reloadDiff);
    dev.onDiff(reloadDiff, s0);

    expect(dev.hook.getStatus().continuityBroken).toBe(true);
    expect(dev.hook.getLastReport()?.comparable).toBe(false);
    expect(dev.hook.getLastReport()?.incomparableReason).toBe('full-reload');
    expect(dev.hook.getBaselineReport()?.comparable).toBe(false);
    expect(dev.hook.getCumulativeReport()?.comparable).toBe(false);

    // Even if another HMR diff arrives later, session baseline is NOT silently reset
    const s2 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 56 });
    const d2 = miga.compare(s0, s2, { settleReason: 'settled' });
    miga.show(d2);
    dev.onDiff(d2, s2);

    expect(dev.hook.getLastReport()?.comparable).toBe(true);
    expect(dev.hook.getCumulativeReport()?.comparable).toBe(false);
    expect(dev.hook.getCumulativeReport()?.incomparableReason).toBe('full-reload');
    // Pre-reload pinned baseline also stays honestly incomparable
    expect(dev.hook.getBaselineReport()?.comparable).toBe(false);

    // A fresh explicit human pin AFTER the reload works cleanly while session stays broken
    miga.pinBaseline(s2);
    const s3 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 64 });
    const d3 = miga.compare(s2, s3, { settleReason: 'settled' });
    miga.show(d3);
    dev.onDiff(d3, s3);

    expect(dev.hook.getBaselineReport()?.comparable).toBe(true);
    expect(dev.hook.getBaselineReport()?.changes.map((c) => c.selector)).toEqual([
      'button[data-miga-key="checkout-btn"]',
    ]);
    expect(dev.hook.getCumulativeReport()?.comparable).toBe(false);

    dev.dispose();
    miga.dispose();
  });

  it('reports incomparable viewport mismatch on baseline and session even when latest tick is comparable', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    dev.onSessionBaseline(s0);
    miga.pinBaseline(s0);

    // Viewport resizes to mobile before tick 2, so tick 2 before/after both have width 390
    const s1Mobile = snapState(
      { headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 },
      { viewport: { width: 390, height: 844 } },
    );
    const s2Mobile = snapState(
      { headerPadding: '12px', cardMargin: '0px', buttonHeight: 56 },
      { viewport: { width: 390, height: 844 } },
    );
    const d2 = miga.compare(s1Mobile, s2Mobile, { settleReason: 'settled' });
    miga.show(d2);
    dev.onDiff(d2, s2Mobile);

    const status = dev.hook.getStatus();
    expect(status.latest.comparable).toBe(true);
    expect(status.baseline.comparable).toBe(false);
    expect(status.baseline.incomparableReason).toBe('viewport-changed');
    expect(status.cumulative.comparable).toBe(false);
    expect(status.cumulative.incomparableReason).toBe('viewport-changed');
    expect(dev.hook.getCumulativePrompt()).toContain('viewport-changed');

    dev.dispose();
    miga.dispose();
  });

  it('handles 1-arg onDiff(diff) without stale after snapshots and avoids mismatched history fallback', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    dev.onSessionBaseline(s0);

    // Tick 1 passes explicit after snapshot
    const s1 = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 40 });
    const d1 = miga.compare(s0, s1, { settleReason: 'settled' });
    miga.show(d1);
    dev.onDiff(d1, s1);

    // Tick 2 uses 1-arg onDiff(d2) AFTER miga.show(d2) -> resolves fresh s2 from history
    const s2 = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 56 });
    const d2 = miga.compare(s1, s2, { settleReason: 'settled' });
    miga.show(d2);
    dev.onDiff(d2);

    expect(dev.hook.getCumulativeReport()?.changes.map((c) => c.selector)).toContain(
      'button[data-miga-key="checkout-btn"]',
    );

    // Tick 3 calls 1-arg onDiff(d3) WITHOUT miga.show(d3) -> refuses to pair d3 with stale s2
    const s3 = snapState({ headerPadding: '24px', cardMargin: '16px', buttonHeight: 56 });
    const d3 = miga.compare(s2, s3, { settleReason: 'timeout' });
    dev.onDiff(d3);

    expect(dev.hook.getLastReport()?.settleReason).toBe('timeout');
    expect(dev.hook.getCumulativeReport()).toBeNull();
    expect(dev.hook.getStatus().cumulative.available).toBe(false);

    dev.dispose();
    miga.dispose();
  });

  it('keeps pre-reload history snapshots broken when pinned after full-reload and clears status on dispose', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    const s1 = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 40 });
    dev.onSessionBaseline(s0);
    const d1 = miga.compare(s0, s1, { settleReason: 'settled' });
    miga.show(d1);
    dev.onDiff(d1, s1);

    // Full reload fires while NO baseline was pinned yet
    const reloadDiff = miga.compare(s1, s1, { settleReason: 'full-reload' });
    miga.show(reloadDiff);
    dev.onDiff(reloadDiff, s1);

    // Human later pins from pre-reload history via zero-arg pinBaseline()
    miga.pinBaseline();
    const s2 = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 56 });
    const d2 = miga.compare(s1, s2, { settleReason: 'settled' });
    miga.show(d2);
    dev.onDiff(d2, s2);

    expect(dev.hook.getBaselineReport()?.comparable).toBe(false);
    expect(dev.hook.getBaselineReport()?.incomparableReason).toBe('full-reload');

    // Disposing dev hook clears status even if miga itself is still alive
    dev.dispose();
    const afterDispose = dev.hook.getStatus();
    expect(afterDispose.historyCount).toBe(0);
    expect(afterDispose.continuityBroken).toBe(false);
    expect(afterDispose.hasSessionBaseline).toBe(false);
    expect(afterDispose.hasPinnedBaseline).toBe(false);
    expect(afterDispose.latest.available).toBe(false);
    expect(afterDispose.baseline.available).toBe(false);
    expect(afterDispose.cumulative.available).toBe(false);

    miga.dispose();
  });

  it('memoizes baseline and cumulative comparisons across same-tick status, report, and prompt calls', () => {
    const miga = createMiga();
    const compareSpy = vi.spyOn(miga, 'compare');
    const dev = createDevHook(miga);

    const s0 = snapState({ headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 });
    const s1 = snapState({ headerPadding: '24px', cardMargin: '0px', buttonHeight: 56 });
    dev.onSessionBaseline(s0);
    miga.pinBaseline(s0);
    const d1 = miga.compare(s0, s1, { settleReason: 'settled' });
    miga.show(d1);
    dev.onDiff(d1, s1);

    compareSpy.mockClear();
    dev.hook.getStatus();
    dev.hook.getBaselineReport();
    dev.hook.getBaselinePrompt();
    dev.hook.getCumulativeReport();
    dev.hook.getCumulativePrompt();

    // Only 2 comparisons total (1 pinned + 1 cumulative), not 6!
    expect(compareSpy).toHaveBeenCalledTimes(2);

    dev.dispose();
    miga.dispose();
  });

  it('exposes unique per-controller sessionId and W3C navigationType to distinguish post-reload sessions', () => {
    const navSpy = vi
      .spyOn(performance, 'getEntriesByType')
      .mockReturnValueOnce([{ type: 'navigate' } as unknown as PerformanceEntry])
      .mockReturnValueOnce([{ type: 'reload' } as unknown as PerformanceEntry]);

    const miga1 = createMiga();
    const dev1 = createDevHook(miga1);
    const s1 = dev1.hook.getStatus();

    const miga2 = createMiga();
    const dev2 = createDevHook(miga2);
    const s2 = dev2.hook.getStatus();

    expect(s1.sessionId).toMatch(/^miga-[a-z0-9]+-\d+$/);
    expect(s2.sessionId).toMatch(/^miga-[a-z0-9]+-\d+$/);
    expect(s2.sessionId).not.toBe(s1.sessionId);
    expect(s1.navigationType).toBe('navigate');
    expect(s2.navigationType).toBe('reload');

    navSpy.mockRestore();
    dev1.dispose();
    dev2.dispose();
    miga1.dispose();
    miga2.dispose();
  });
});

describe('createDevHook update status', () => {
  const plain = { headerPadding: '12px', cardMargin: '0px', buttonHeight: 40 };
  const s0 = snapState(plain);
  const s1 = snapState({ ...plain, buttonHeight: 60 });

  it('tells an agent whether the latest report describes the last update that reached the page', () => {
    vi.useFakeTimers();
    try {
      const miga = createMiga();
      const dev = createDevHook(miga);
      const readUpdate = () => dev.hook.getStatus().update;

      const untouched = readUpdate();
      dev.onUpdate('started');
      const running = readUpdate();
      dev.onDiff(miga.compare(s0, s1), s1);
      dev.onUpdate('unchanged');
      vi.advanceTimersByTime(250);
      const changed = readUpdate();
      dev.onUpdate('started');
      dev.onUpdate('unchanged');
      const noEffect = readUpdate();
      const staleReport = dev.hook.getLastReport();

      expect(untouched).toEqual({ pending: false, count: 0, latestFrom: 0, ageMs: null });
      expect(running).toEqual({ pending: true, count: 0, latestFrom: 0, ageMs: null });
      expect(changed).toEqual({ pending: false, count: 1, latestFrom: 1, ageMs: 250 });
      expect(noEffect).toEqual({ pending: false, count: 2, latestFrom: 1, ageMs: 0 });
      expect(staleReport?.summary.resized).toBe(1);
      dev.dispose();
      miga.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops waiting on a skipped update without counting it, and resets on dispose', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);

    dev.onUpdate('started');
    dev.onUpdate('skipped');
    const skipped = dev.hook.getStatus().update;
    dev.onDiff(miga.compare(s0, s1), s1);
    dev.onUpdate('started');
    dev.dispose();
    dev.onUpdate('started');
    const disposed = dev.hook.getStatus().update;
    miga.dispose();

    expect(skipped).toEqual({ pending: false, count: 0, latestFrom: 0, ageMs: null });
    expect(disposed).toEqual({ pending: false, count: 0, latestFrom: 0, ageMs: null });
  });
});
