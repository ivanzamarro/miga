import { describe, expect, it, vi } from 'vitest';
import {
  type AttachNextOptions,
  attachNext,
  type MigaNextTarget,
  type NextMutationObserverLike,
  type NextWebpackConfigLike,
  startMigaNext,
  withMiga,
} from '@/adapters/next';
import type { SettleHandle, SettleOptions, SettleResult } from '@/browser/settle';
import { compareSnapshots } from '@/core/diff';
import type { Diff, DiffOptions, NodeRecord, Snapshot, StyleSnapshot } from '@/core/types';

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

function makeNode(x: number): NodeRecord {
  return {
    id: 'node-0',
    tag: 'div',
    parentId: null,
    siblingIndex: 0,
    migaKey: 'hero',
    domId: null,
    nodeRefId: 1,
    selector: '[data-miga-key="hero"]',
    role: null,
    classes: [],
    docRect: { x, y: 10, width: 100, height: 40 },
    viewportRect: { x, y: 10, width: 100, height: 40 },
    styles: DEFAULT_STYLES,
    structuralSignature: 'div|root',
  };
}

function makeSnapshot(x: number, nodeCount = 1): Snapshot {
  return {
    capturedAtMs: x,
    viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0, devicePixelRatio: 1 },
    nodes: nodeCount === 0 ? [] : [makeNode(x)],
    truncation: {
      truncated: false,
      reason: 'none',
      capturedNodes: nodeCount,
      maxNodes: 1000,
      maxDepth: 32,
      elapsedMs: 1,
    },
  };
}

interface DeferredSettle {
  readonly handle: SettleHandle;
  readonly options: SettleOptions | undefined;
  readonly resolve: (result: SettleResult) => void;
  readonly isCancelled: () => boolean;
}

function createDeferredSettle(options?: SettleOptions): DeferredSettle {
  let resolveFn: ((result: SettleResult) => void) | null = null;
  let settled = false;
  let cancelled = false;
  const promise = new Promise<SettleResult>((resolve) => {
    resolveFn = (result: SettleResult) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };
  });
  return {
    options,
    handle: {
      promise,
      cancel() {
        cancelled = true;
        resolveFn?.('cancelled');
      },
    },
    resolve(result: SettleResult) {
      resolveFn?.(result);
    },
    isCancelled: () => cancelled,
  };
}

interface FakeElement {
  readonly tagName: string;
  readonly parentElement: FakeElement | null;
  matches(selector: string): boolean;
  closest(selector: string): FakeElement | null;
}

function createFakeElement(
  tagName: string,
  matchedSelectors: readonly string[] = [],
  parentElement: FakeElement | null = null,
): FakeElement {
  const matched = new Set(matchedSelectors);
  const el: FakeElement = {
    tagName,
    parentElement,
    matches(selector: string): boolean {
      return matched.has(selector);
    },
    closest(selector: string): FakeElement | null {
      if (matched.has(selector)) {
        return el;
      }
      return parentElement?.closest(selector) ?? null;
    },
  };
  return el;
}

interface FakeObserverHarness {
  readonly factory: (
    callback: (records: readonly { readonly target: unknown }[]) => void,
  ) => NextMutationObserverLike;
  readonly observedTargets: unknown[];
  disconnected(): boolean;
  emit(target: unknown): void;
}

function createFakeObserver(): FakeObserverHarness {
  let cb: ((records: readonly { readonly target: unknown }[]) => void) | null = null;
  const observedTargets: unknown[] = [];
  let isDisconnected = false;
  return {
    factory(callback) {
      cb = callback;
      return {
        observe(target: unknown) {
          observedTargets.push(target);
        },
        disconnect() {
          isDisconnected = true;
        },
      };
    },
    observedTargets,
    disconnected: () => isDisconnected,
    emit(target: unknown) {
      if (!isDisconnected) {
        cb?.([{ target }]);
      }
    },
  };
}

interface FakeTargetHarness {
  readonly target: MigaNextTarget;
  readonly shown: Diff[];
  readonly settles: DeferredSettle[];
  readonly compareCalls: Array<{ before: Snapshot; after: Snapshot; options?: DiffOptions }>;
}

function createFakeTarget(snapshots: readonly Snapshot[]): FakeTargetHarness {
  let idx = 0;
  const shown: Diff[] = [];
  const settles: DeferredSettle[] = [];
  const compareCalls: Array<{ before: Snapshot; after: Snapshot; options?: DiffOptions }> = [];
  const fallback = snapshots[snapshots.length - 1] ?? makeSnapshot(0);
  const target: MigaNextTarget = {
    capture() {
      const next = snapshots[idx] ?? fallback;
      idx += 1;
      return next;
    },
    compare(before, after, options) {
      compareCalls.push(options === undefined ? { before, after } : { before, after, options });
      return compareSnapshots(before, after, options);
    },
    show(diff) {
      shown.push(diff);
    },
    waitForSettle(options) {
      const deferred = createDeferredSettle(options);
      settles.push(deferred);
      return deferred.handle;
    },
  };
  return { target, shown, settles, compareCalls };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('Next.js adapter: withMiga()', () => {
  it('attaches migaWebpackPlugin only on client development builds', () => {
    const wrapped = withMiga({ reactStrictMode: true }, { quietMs: 200 });
    const config: NextWebpackConfigLike = { plugins: [] };

    const result = wrapped.webpack?.(config, { dev: true, isServer: false });

    expect(wrapped.reactStrictMode).toBe(true);
    expect(result).toBe(config);
    expect(config.plugins).toHaveLength(1);
    expect(typeof config.plugins?.[0]?.apply).toBe('function');
  });

  it('skips plugin injection on production and server/edge builds', () => {
    const wrapped = withMiga({});
    const prodConfig: NextWebpackConfigLike = { plugins: [] };
    const serverConfig: NextWebpackConfigLike = { plugins: [] };

    wrapped.webpack?.(prodConfig, { dev: false, isServer: false });
    wrapped.webpack?.(serverConfig, { dev: true, isServer: true });

    expect(prodConfig.plugins).toHaveLength(0);
    expect(serverConfig.plugins).toHaveLength(0);
  });

  it('chains an existing nextConfig.webpack function without clobbering it', () => {
    const userWebpack = vi.fn((cfg: NextWebpackConfigLike) => {
      cfg.plugins = [...(cfg.plugins ?? []), { apply() {} }];
      return cfg;
    });
    const wrapped = withMiga({ webpack: userWebpack });
    const config: NextWebpackConfigLike = { plugins: [] };

    wrapped.webpack?.(config, { dev: true, isServer: false });

    expect(userWebpack).toHaveBeenCalledTimes(1);
    expect(config.plugins).toHaveLength(2);
  });

  it('works cleanly with zero arguments', () => {
    const wrapped = withMiga();
    const config: NextWebpackConfigLike = {};

    wrapped.webpack?.(config, { dev: true, isServer: false });

    expect(config.plugins).toHaveLength(1);
  });
});

describe('Next.js adapter: attachNext()', () => {
  it('captures session baseline and emits diff after root DOM mutation settles', async () => {
    const before = makeSnapshot(10);
    const after = makeSnapshot(40);
    const harness = createFakeTarget([before, after]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const head = createFakeElement('HEAD');
    const appDiv = createFakeElement('DIV', [], root);
    const onSessionBaseline = vi.fn();
    const onDiff = vi.fn();

    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      head: head as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/checkout',
      onSessionBaseline,
      onDiff,
    });

    obs.emit(appDiv);
    expect(harness.settles).toHaveLength(1);
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();

    expect(onSessionBaseline).toHaveBeenCalledWith(before);
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]?.changes).toHaveLength(1);
    expect(onDiff).toHaveBeenCalledWith(harness.shown[0], after);
    expect(obs.observedTargets).toEqual([root, head]);

    detach();
    expect(obs.disconnected()).toBe(true);
  });

  it('reacts to stylesheet mutations in head (Turbopack CSS HMR)', async () => {
    const before = makeSnapshot(10);
    const after = makeSnapshot(28);
    const harness = createFakeTarget([before, after]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const head = createFakeElement('HEAD');
    const styleEl = createFakeElement('STYLE', [], head);

    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      head: head as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });

    obs.emit(styleEl);
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();

    expect(harness.shown).toHaveLength(1);
    detach();
  });

  it('ignores mutations inside Miga overlay, data-miga-ignore, and custom ignore selectors', async () => {
    const harness = createFakeTarget([makeSnapshot(10), makeSnapshot(50)]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const overlayHost = createFakeElement('DIV', ['[data-miga-overlay]'], root);
    const overlayChild = createFakeElement('SPAN', [], overlayHost);
    const ignoredHost = createFakeElement('DIV', ['[data-miga-ignore]'], root);
    const customIgnored = createFakeElement('ASIDE', ['.toast-portal'], root);

    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      ignore: ['.toast-portal'],
      getRoute: () => '/',
    });

    obs.emit(overlayChild);
    obs.emit(ignoredHost);
    obs.emit(customIgnored);
    await flushMicrotasks();

    expect(harness.settles).toHaveLength(0);
    expect(harness.shown).toHaveLength(0);
    detach();
  });

  it('skips emitting empty diffs on no-op DOM ticks while still reporting timeouts', async () => {
    const snap1 = makeSnapshot(10);
    const snap2 = makeSnapshot(10);
    const snap3 = makeSnapshot(10);
    const harness = createFakeTarget([snap1, snap2, snap3]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const appDiv = createFakeElement('DIV', [], root);

    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });

    obs.emit(appDiv);
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    expect(harness.shown).toHaveLength(0);

    obs.emit(appDiv);
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]?.settleReason).toBe('timeout');

    detach();
  });

  it('refreshes baseline quietly on Next.js soft route navigation instead of firing a cross-page diff', async () => {
    const homeSnap = makeSnapshot(10);
    const pricingSnap = makeSnapshot(90);
    const pricingEditSnap = makeSnapshot(120);
    const harness = createFakeTarget([homeSnap, pricingSnap, pricingEditSnap]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const appDiv = createFakeElement('DIV', [], root);
    let currentRoute = '/';

    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => currentRoute,
    });

    currentRoute = '/pricing';
    obs.emit(appDiv);
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();

    expect(harness.shown).toHaveLength(0);

    obs.emit(appDiv);
    harness.settles[1]?.resolve('settled');
    await flushMicrotasks();

    expect(harness.shown).toHaveLength(1);
    expect(harness.compareCalls[0]?.before).toBe(pricingSnap);
    expect(harness.compareCalls[0]?.after).toBe(pricingEditSnap);

    detach();
  });

  it('recovers sessionBaseline when initial pre-hydration snapshot has zero nodes', async () => {
    const empty = makeSnapshot(0, 0);
    const hydrated = makeSnapshot(10, 1);
    const edited = makeSnapshot(32, 1);
    const harness = createFakeTarget([empty, hydrated, edited]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const appDiv = createFakeElement('DIV', [], root);
    const onSessionBaseline = vi.fn();

    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
      onSessionBaseline,
    });

    expect(onSessionBaseline).not.toHaveBeenCalled();

    obs.emit(appDiv);
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    expect(onSessionBaseline).toHaveBeenCalledWith(hydrated);

    obs.emit(appDiv);
    harness.settles[1]?.resolve('settled');
    await flushMicrotasks();
    expect(harness.shown.at(-1)?.changes).toHaveLength(1);

    detach();
  });

  it('coalesces overlapping mutation bursts without losing the pre-burst baseline', async () => {
    const before = makeSnapshot(10);
    const after = makeSnapshot(55);
    const harness = createFakeTarget([before, after]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const appDiv = createFakeElement('DIV', [], root);
    const options: AttachNextOptions = {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    };

    const detach = attachNext(harness.target, options);

    obs.emit(appDiv);
    obs.emit(appDiv);
    expect(harness.settles).toHaveLength(2);
    expect(harness.settles[0]?.isCancelled()).toBe(true);

    harness.settles[1]?.resolve('settled');
    await flushMicrotasks();

    expect(harness.shown).toHaveLength(1);
    expect(harness.compareCalls[0]?.before).toBe(before);
    expect(harness.compareCalls[0]?.after).toBe(after);
    detach();
  });
});

describe('Next.js adapter: startMigaNext() SSR safety', () => {
  it('returns an idempotent no-op cleanup during SSR or when disabled', () => {
    const stopSsr = startMigaNext();
    const stopDisabled = startMigaNext({ enabled: false });

    expect(typeof stopSsr).toBe('function');
    expect(typeof stopDisabled).toBe('function');
    expect(() => stopSsr()).not.toThrow();
    expect(() => stopDisabled()).not.toThrow();
  });
});
