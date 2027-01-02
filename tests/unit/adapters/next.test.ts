import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type AttachNextOptions,
  attachNext,
  type MigaNextTarget,
  type NextConfigLike,
  type NextMutationObserverLike,
  type NextMutationRecordLike,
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

// A page with a JS-animated spinner (moves on x) and a target whose padding a CSS edit changes.
function makeScene(
  spinnerX: number,
  targetPadding: string,
  spinnerStyles: Partial<StyleSnapshot> = {},
): Snapshot {
  const spinner: NodeRecord = {
    ...makeNode(spinnerX),
    migaKey: 'spinner',
    selector: '[data-miga-key="spinner"]',
    styles: { ...DEFAULT_STYLES, ...spinnerStyles },
  };
  const target: NodeRecord = {
    ...makeNode(200),
    id: 'node-1',
    siblingIndex: 1,
    migaKey: 'target',
    nodeRefId: 2,
    selector: '[data-miga-key="target"]',
    styles: { ...DEFAULT_STYLES, paddingTop: targetPadding },
  };
  const base = makeSnapshot(spinnerX);
  return {
    ...base,
    nodes: [spinner, target],
    truncation: { ...base.truncation, capturedNodes: 2 },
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
  const wrap = (...args: Parameters<typeof withMiga<NextConfigLike>>) =>
    withMiga(...args) as Required<NextConfigLike>;

  it('takes and returns a config type without an index signature, as the one of Next.js', () => {
    interface NextConfig {
      reactStrictMode?: boolean;
      webpack?: ((config: { mode: string }, context: { buildId: string }) => unknown) | null;
    }
    const nextConfig: NextConfig = { reactStrictMode: true };

    const wrapped: NextConfig = withMiga(nextConfig);

    expect(wrapped.reactStrictMode).toBe(true);
    // @ts-expect-error Next.js also takes a function, but there is nothing to wrap until it runs.
    withMiga(() => nextConfig);
    // @ts-expect-error The same with a promise.
    withMiga(Promise.resolve(nextConfig));
  });

  it('attaches migaWebpackPlugin only on client development builds', () => {
    const wrapped = wrap({ reactStrictMode: true }, { quietMs: 200 });
    const config: NextWebpackConfigLike = { plugins: [] };

    const result = wrapped.webpack?.(config, { dev: true, isServer: false });

    expect(wrapped.reactStrictMode).toBe(true);
    expect(result).toBe(config);
    expect(config.plugins).toHaveLength(1);
    expect(typeof config.plugins?.[0]?.apply).toBe('function');
  });

  it('skips plugin injection on production and server/edge builds', () => {
    const wrapped = wrap({});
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
    const wrapped = wrap({ webpack: userWebpack });
    const config: NextWebpackConfigLike = { plugins: [] };

    wrapped.webpack?.(config, { dev: true, isServer: false });

    expect(userWebpack).toHaveBeenCalledTimes(1);
    expect(config.plugins).toHaveLength(2);
  });

  it('watches the page instead of webpack HMR, which server component edits never reach', () => {
    const entries: string[] = [];
    const result = wrap({}, { ignore: ['[data-clock]'] }).webpack(
      {},
      { dev: true, isServer: false },
    );
    const plugin = result.plugins?.[0] as { apply(compiler: unknown): void };

    plugin.apply({
      options: { mode: 'development' },
      webpack: {
        EntryPlugin: class {
          constructor(_context: string, entry: string) {
            entries.push(decodeURIComponent(entry));
          }
          apply(): void {}
        },
      },
    });

    expect(entries[0]).toContain("import { attachNext } from 'miga-ui/next';");
    expect(entries[0]).toContain('attachNext(miga, { root, ignore: cfg.ignore,');
    expect(entries[0]).not.toContain('attachWebpack');
  });

  it('returns the config of the app untouched in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const nextConfig = { reactStrictMode: true };

    expect(wrap(nextConfig)).toBe(nextConfig);
    expect(wrap()).toEqual({});
    vi.unstubAllEnvs();
  });

  it('works cleanly with zero arguments', () => {
    const wrapped = wrap();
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

  it('skips empty diffs whether the settle finished quietly or timed out', async () => {
    const harness = createFakeTarget([makeSnapshot(10)]);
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
    harness.settles[2]?.resolve('timeout');
    await flushMicrotasks();
    expect(harness.settles).toHaveLength(3);
    expect(harness.shown).toHaveLength(0);

    detach();
  });

  it.each(['[data-miga-overlay]', 'nextjs-portal', 'next-route-announcer'])(
    'ignores the insertion and removal of %s in the page body',
    (selector) => {
      const harness = createFakeTarget([makeSnapshot(10)]);
      const root = createFakeElement('BODY');
      const overlayHost = createFakeElement('DIV', [selector], root);
      const card = createFakeElement('DIV', [], root);
      let emit: (records: readonly NextMutationRecordLike[]) => void = () => {};
      const detach = attachNext(harness.target, {
        root: root as unknown as Element,
        createObserver: (callback) => {
          emit = callback;
          return { observe() {}, disconnect() {} };
        },
        getRoute: () => '/',
      });

      emit([{ target: root, addedNodes: [overlayHost] }]);
      emit([{ target: root, removedNodes: [overlayHost] }]);
      const settlesForOverlay = harness.settles.length;
      emit([{ target: root, addedNodes: [overlayHost, card] }]);

      expect(settlesForOverlay).toBe(0);
      expect(harness.settles).toHaveLength(1);
      detach();
    },
  );

  it('signals an update that changed nothing, since it emits no diff', async () => {
    const harness = createFakeTarget([makeSnapshot(10)]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const appDiv = createFakeElement('DIV', [], root);
    const events: string[] = [];
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
      onUpdate: (phase) => events.push(phase),
      onDiff: () => events.push('diff'),
    });

    obs.emit(appDiv);
    const beforeSettling = [...events];
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(beforeSettling).toEqual(['started']);
    expect(events).toEqual(['started', 'unchanged']);
  });

  it('keeps an update started while a node still moves, and skips it after a route change', async () => {
    const harness = createFakeTarget([
      makeScene(0, '4px'),
      makeScene(30, '4px'),
      makeScene(37, '4px'),
      makeScene(50, '4px'),
      makeScene(90, '4px'),
    ]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    let route = '/';
    const events: string[] = [];
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => route,
      onUpdate: (phase) => events.push(phase),
      onDiff: () => events.push('diff'),
    });

    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();
    const whileMoving = [...events];
    harness.settles[2]?.resolve('settled');
    await flushMicrotasks();
    route = '/pricing';
    obs.emit(spinner);
    harness.settles[3]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(whileMoving).toEqual(['started']);
    expect(events).toEqual(['started', 'diff', 'started', 'skipped']);
  });

  it('stays started after a diff while something still moves, so its later diff is not taken for a new edit', async () => {
    const harness = createFakeTarget([
      makeScene(0, '4px'),
      makeScene(30, '12px'),
      makeScene(37, '12px'),
      makeScene(50, '12px'),
    ]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const events: string[] = [];
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
      onUpdate: (phase) => events.push(phase),
      onDiff: () => events.push('diff'),
    });

    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();
    const whileMoving = [...events];
    harness.settles[2]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(whileMoving).toEqual(['started', 'diff', 'started']);
    expect(events).toEqual(['started', 'diff', 'started', 'diff']);
  });

  it('learns what never stops moving, so a later edit is the only update and ends settled', async () => {
    const harness = createFakeTarget([
      makeScene(0, '4px'),
      makeScene(30, '4px'),
      makeScene(37, '4px'),
      makeScene(60, '4px'),
      makeScene(67, '4px'),
      makeScene(90, '12px'),
      makeScene(97, '12px'),
    ]);
    const obs = createFakeObserver();
    const head = createFakeElement('HEAD');
    const styleEl = createFakeElement('STYLE', [], head);
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const events: string[] = [];
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      head: head as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
      onUpdate: (phase) => events.push(phase),
      onDiff: (diff) => events.push(`diff ${diff.settleReason}`),
    });
    const finish = async (index: number): Promise<void> => {
      obs.emit(spinner);
      harness.settles[index]?.resolve('timeout');
      await flushMicrotasks();
    };

    for (const index of [0, 1, 2, 3]) {
      await finish(index);
    }
    const learned = [...events];
    obs.emit(spinner);
    const whileOnlyTheSpinnerMoves = [...events];
    obs.emit(styleEl);
    await finish(5);
    await finish(6);
    detach();

    expect(learned).toEqual(['started', 'unchanged']);
    expect(whileOnlyTheSpinnerMoves).toEqual(learned);
    expect(events).toEqual([...learned, 'started', 'diff settled']);
    expect(harness.shown[0]?.changes.map((change) => change.selector)).toEqual([
      '[data-miga-key="target"]',
    ]);
  });

  it('looks twice before it takes a stalled endless animation for one that stopped', async () => {
    const harness = createFakeTarget([
      makeScene(0, '4px'),
      makeScene(30, '4px'),
      makeScene(37, '4px'),
      makeScene(60, '4px'),
      makeScene(67, '4px'),
    ]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });
    for (const [index, result] of (
      ['timeout', 'timeout', 'settled', 'timeout'] as const
    ).entries()) {
      obs.emit(spinner);
      harness.settles[index]?.resolve(result);
      await flushMicrotasks();
    }
    detach();

    expect(harness.shown).toEqual([]);
  });

  it('reports within the timeout while a library rewrites a stylesheet on every frame', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const harness = createFakeTarget([
      makeScene(0, '4px'),
      makeScene(0, '12px'),
      makeScene(0, '12px'),
    ]);
    const obs = createFakeObserver();
    const head = createFakeElement('HEAD');
    const styleEl = createFakeElement('STYLE', [], head);
    const root = createFakeElement('BODY');
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      head: head as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
      timeoutMs: 600,
    });
    const churn = (ms: number): void => {
      for (let elapsed = 0; elapsed < ms; elapsed += 20) {
        obs.emit(styleEl);
        vi.setSystemTime(Date.now() + 20);
      }
    };

    churn(620);
    const settlesAtTheLimit = harness.settles.length;
    churn(400);
    const settlesLater = harness.settles.length;
    const running = harness.settles.filter((settle) => !settle.isCancelled());
    running[0]?.resolve('settled');
    await flushMicrotasks();
    churn(200);
    harness.settles.at(-1)?.resolve('settled');
    await flushMicrotasks();
    detach();
    vi.useRealTimers();

    expect(settlesLater).toBe(settlesAtTheLimit);
    expect(running).toHaveLength(1);
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]?.summary.styleChanged).toBe(1);
  });

  it('settles when an ignored node enters the page, since it can push real content', () => {
    const harness = createFakeTarget([makeSnapshot(10)]);
    const root = createFakeElement('BODY');
    const banner = createFakeElement('DIV', ['[data-miga-ignore]'], root);
    let emit: (records: readonly NextMutationRecordLike[]) => void = () => {};
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: (callback) => {
        emit = callback;
        return { observe() {}, disconnect() {} };
      },
      getRoute: () => '/',
    });

    emit([{ target: root, addedNodes: [banner] }]);
    detach();

    expect(harness.settles).toHaveLength(1);
  });

  it('keeps one settle running while the root keeps mutating so the timeout cap can elapse', () => {
    const harness = createFakeTarget([makeSnapshot(10)]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const animated = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });

    for (let frame = 0; frame < 60; frame += 1) {
      obs.emit(animated);
    }

    expect(harness.settles).toHaveLength(1);
    expect(harness.settles[0]?.isCancelled()).toBe(false);
    detach();
  });

  it('restarts the running settle when a head stylesheet changes, since the settle only watches the root', () => {
    const harness = createFakeTarget([makeSnapshot(10)]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const head = createFakeElement('HEAD');
    const appDiv = createFakeElement('DIV', [], root);
    const styleEl = createFakeElement('STYLE', [], head);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      head: head as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });

    obs.emit(appDiv);
    obs.emit(styleEl);

    expect(harness.settles).toHaveLength(2);
    expect(harness.settles[0]?.isCancelled()).toBe(true);
    detach();
  });

  it('after a timeout, reports only the nodes that held still for one more quiet window', async () => {
    const before = makeScene(0, '4px');
    const atTimeout = makeScene(30, '40px');
    const quietLater = makeScene(37, '40px');
    const harness = createFakeTarget([before, atTimeout, quietLater]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
      quietMs: 80,
      timeoutMs: 1000,
    });

    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    const shownBeforeStillCheck = harness.shown.length;
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();

    expect(shownBeforeStillCheck).toBe(0);
    expect(harness.settles[1]?.options?.timeoutMs).toBe(80);
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]?.settleReason).toBe('timeout');
    expect(harness.shown[0]?.changes.map((change) => change.selector)).toEqual([
      '[data-miga-key="target"]',
    ]);
    detach();
  });

  it('stays silent while only an animated node keeps moving across timeouts', async () => {
    const frames = [0, 30, 37, 60, 67].map((x) => makeScene(x, '4px'));
    const harness = createFakeTarget(frames);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });

    for (let cycle = 0; cycle < 2; cycle += 1) {
      obs.emit(spinner);
      harness.settles.at(-1)?.resolve('timeout');
      await flushMicrotasks();
      harness.settles.at(-1)?.resolve('timeout');
      await flushMicrotasks();
    }

    expect(harness.settles).toHaveLength(5);
    expect(harness.shown).toHaveLength(0);
    detach();
  });

  it('reports a node still moving at the timeout against its old state once it rests', async () => {
    const before = makeScene(0, '4px');
    const midTransition = makeScene(30, '20px');
    const stillMoving = makeScene(37, '30px');
    const rested = makeScene(37, '40px');
    const harness = createFakeTarget([before, midTransition, stillMoving, rested]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });

    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();
    const shownWhileMoving = harness.shown.length;
    obs.emit(spinner);
    harness.settles[2]?.resolve('settled');
    await flushMicrotasks();

    expect(shownWhileMoving).toBe(0);
    const targetChange = harness.shown[0]?.changes.find(
      (change) => change.selector === '[data-miga-key="target"]',
    );
    expect(targetChange?.styleDeltas).toEqual([
      { property: 'paddingTop', before: '4px', after: '40px' },
    ]);
    detach();
  });

  it('keeps settling after a still check pins a node, so a transition with no mutations is reported once it rests', async () => {
    const before = makeScene(0, '4px');
    const atTimeout = makeScene(30, '4px');
    const stillMoving = makeScene(37, '4px');
    const rested = makeScene(50, '4px');
    const harness = createFakeTarget([before, atTimeout, stillMoving, rested]);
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
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();
    const shownWhileMoving = harness.shown.length;

    harness.settles[2]?.resolve('settled');
    await flushMicrotasks();

    expect(shownWhileMoving).toBe(0);
    expect(harness.settles).toHaveLength(3);
    expect(harness.shown.map((diff) => diff.settleReason)).toEqual(['settled']);
    expect(harness.shown[0]?.changes.map((change) => [change.kind, change.dx])).toEqual([
      ['moved', 50],
    ]);
    detach();
  });

  it('does not keep settling after a timeout where nothing moved', async () => {
    const harness = createFakeTarget([
      makeScene(0, '4px'),
      makeScene(0, '40px'),
      makeScene(0, '40px'),
    ]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const appDiv = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });
    obs.emit(appDiv);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();

    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();

    expect(harness.settles).toHaveLength(2);
    expect(harness.shown).toHaveLength(1);
    detach();
  });

  it('cancels the follow-up settle on detach', async () => {
    const harness = createFakeTarget([
      makeScene(0, '4px'),
      makeScene(30, '4px'),
      makeScene(37, '4px'),
    ]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });
    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();

    detach();

    expect(harness.settles).toHaveLength(3);
    expect(harness.settles[2]?.isCancelled()).toBe(true);
  });

  it('reports a style edit on a node that keeps moving, without its animated geometry', async () => {
    const black = { color: 'rgb(0, 0, 0)' };
    const red = { color: 'rgb(255, 0, 0)' };
    const harness = createFakeTarget([
      makeScene(0, '4px', black),
      makeScene(30, '4px', red),
      makeScene(37, '4px', red),
    ]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });
    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();

    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();

    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]?.changes.map((change) => [change.kind, change.selector])).toEqual([
      ['style-changed', '[data-miga-key="spinner"]'],
    ]);
    expect(harness.shown[0]?.changes[0]?.styleDeltas).toEqual([
      { property: 'color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' },
    ]);
    detach();
  });

  it('pins only the style properties that keep changing on a moving node', async () => {
    const harness = createFakeTarget([
      makeScene(0, '4px', { color: 'rgb(0, 0, 0)', paddingTop: '0px' }),
      makeScene(0, '4px', { color: 'rgb(10, 0, 0)', paddingTop: '20px' }),
      makeScene(0, '4px', { color: 'rgb(20, 0, 0)', paddingTop: '20px' }),
    ]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });
    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();

    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();

    expect(harness.shown[0]?.changes.flatMap((change) => change.styleDeltas)).toEqual([
      { property: 'paddingTop', before: '0px', after: '20px' },
    ]);
    detach();
  });

  it('refreshes the baseline without a diff when the route changes during the still check', async () => {
    const before = makeScene(0, '4px');
    const atTimeout = makeScene(30, '40px');
    const pricing = makeScene(37, '40px');
    const harness = createFakeTarget([before, atTimeout, pricing]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    let route = '/';
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => route,
    });

    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    route = '/pricing';
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();
    const shownAfterNavigation = harness.shown.length;
    obs.emit(spinner);
    harness.settles[2]?.resolve('settled');
    await flushMicrotasks();

    expect(shownAfterNavigation).toBe(0);
    expect(harness.compareCalls.at(-1)?.before).toBe(pricing);
    detach();
  });

  it('emits the full-reload diff from the pre-burst baseline on beforeunload during the still check', async () => {
    const listeners = new Map<string, () => void>();
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    });
    const before = makeScene(0, '4px');
    const harness = createFakeTarget([before, makeScene(30, '40px')]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });

    try {
      obs.emit(spinner);
      harness.settles[0]?.resolve('timeout');
      await flushMicrotasks();
      listeners.get('beforeunload')?.();

      expect(harness.settles[1]?.isCancelled()).toBe(true);
      expect(harness.shown.map((diff) => diff.settleReason)).toEqual(['full-reload']);
      expect(harness.compareCalls.at(-1)?.before).toBe(before);
    } finally {
      detach();
      vi.unstubAllGlobals();
    }
    expect(listeners.has('beforeunload')).toBe(false);
  });

  it('cancels the still check on detach and shows nothing', async () => {
    const harness = createFakeTarget([makeScene(0, '4px'), makeScene(30, '40px')]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const spinner = createFakeElement('DIV', [], root);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });
    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();

    detach();
    harness.settles[1]?.resolve('timeout');
    await flushMicrotasks();

    expect(harness.settles[1]?.isCancelled()).toBe(true);
    expect(harness.shown).toHaveLength(0);
  });

  it('restarts from the pre-burst baseline when a head stylesheet changes during the still check', async () => {
    const before = makeScene(0, '4px');
    const atTimeout = makeScene(30, '4px');
    const afterCss = makeScene(30, '40px');
    const harness = createFakeTarget([before, atTimeout, afterCss]);
    const obs = createFakeObserver();
    const root = createFakeElement('BODY');
    const head = createFakeElement('HEAD');
    const spinner = createFakeElement('DIV', [], root);
    const styleEl = createFakeElement('STYLE', [], head);
    const detach = attachNext(harness.target, {
      root: root as unknown as Element,
      head: head as unknown as Element,
      createObserver: obs.factory,
      getRoute: () => '/',
    });

    obs.emit(spinner);
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    obs.emit(styleEl);
    harness.settles[2]?.resolve('settled');
    await flushMicrotasks();

    expect(harness.settles[1]?.isCancelled()).toBe(true);
    expect(harness.compareCalls.at(-1)?.before).toBe(before);
    expect(harness.compareCalls.at(-1)?.after).toBe(afterCss);
    expect(harness.shown).toHaveLength(1);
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

  describe('when the fonts or images of the page arrive late', () => {
    afterEach(() => vi.unstubAllGlobals());

    function attachWhileLoading(snapshots: Snapshot[]) {
      const listeners = new Map<string, () => void>();
      vi.stubGlobal('window', {
        addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
        removeEventListener: (type: string) => listeners.delete(type),
      });
      let fontsReady = (): void => {};
      const ready = new Promise<void>((done) => {
        fontsReady = done;
      });
      const images = [{ src: '/hero.png' }];
      const faces = [{ family: 'Inter', weight: '400', style: 'normal' }];
      vi.stubGlobal('document', { images, fonts: Object.assign(faces, { ready }) });
      const harness = createFakeTarget(snapshots);
      const obs = createFakeObserver();
      const root = createFakeElement('BODY');
      const onSessionBaseline = vi.fn<(snapshot: Snapshot) => void>();
      const detach = attachNext(harness.target, {
        root: root as unknown as Element,
        head: null,
        createObserver: obs.factory,
        getRoute: () => '/',
        onSessionBaseline,
      });
      const arrive = async (asset: 'fonts' | 'images'): Promise<void> => {
        if (asset === 'fonts') {
          fontsReady();
        } else {
          listeners.get('load')?.();
        }
        await flushMicrotasks();
      };
      const mutate = () => obs.emit(createFakeElement('DIV', [], root));
      const settle = async (index: number): Promise<void> => {
        harness.settles[index]?.resolve('settled');
        await flushMicrotasks();
      };
      const sessionBaselines = () => onSessionBaseline.mock.calls.map(([snapshot]) => snapshot);
      return {
        listeners,
        images,
        faces,
        harness,
        arrive,
        mutate,
        settle,
        detach,
        sessionBaselines,
      };
    }

    it.each(['fonts', 'images'] as const)(
      'compares the next edit, and the session, with the page that has its %s',
      async (asset) => {
        const [early, late] = [makeSnapshot(1), makeSnapshot(2)];
        const page = attachWhileLoading([early, late, makeSnapshot(30)]);

        await page.arrive(asset);
        page.mutate();
        await page.settle(0);
        page.detach();

        expect(page.sessionBaselines()).toEqual([early, late]);
        expect(page.harness.compareCalls[0]?.before).toBe(late);
        expect([...page.listeners.keys()]).toEqual([]);
      },
    );

    it('keeps the session baseline once an edit was reported, but not for the next edit', async () => {
      const [early, late] = [makeSnapshot(1), makeSnapshot(31)];
      const page = attachWhileLoading([early, makeSnapshot(30), late, makeSnapshot(60)]);

      page.mutate();
      await page.settle(0);
      await page.arrive('fonts');
      page.mutate();
      await page.settle(1);
      page.detach();

      expect(page.sessionBaselines()).toEqual([early]);
      expect(page.harness.compareCalls[1]?.before).toBe(late);
    });

    it('never takes the page in the middle of an edit, or an empty one, as the baseline', async () => {
      const [early, edited] = [makeSnapshot(1), makeSnapshot(30)];
      const page = attachWhileLoading([early, makeSnapshot(2, 0), edited]);

      await page.arrive('images');
      page.mutate();
      await page.arrive('fonts');
      await page.settle(0);
      page.detach();

      expect(page.sessionBaselines()).toEqual([early]);
      expect(page.harness.compareCalls[0]).toMatchObject({ before: early, after: edited });
    });

    it.each(['image', 'font'] as const)(
      'never absorbs an %s that an edit brought in while the page was loading',
      async (added) => {
        const early = makeSnapshot(1);
        const page = attachWhileLoading([early, early, makeSnapshot(20), makeSnapshot(30)]);

        page.mutate();
        if (added === 'image') {
          page.images.push({ src: '/new.png' });
        } else {
          page.faces.push({ family: 'Inter', weight: '700', style: 'normal' });
        }
        await page.settle(0);
        await page.arrive('fonts');
        await page.arrive('images');
        page.mutate();
        await page.settle(1);
        page.detach();

        expect(page.sessionBaselines()).toEqual([early]);
        expect(page.harness.compareCalls.at(-1)?.before).toBe(early);
      },
    );

    it('does not take the fonts of the Next.js dev tools for an edit', async () => {
      const [early, late] = [makeSnapshot(1), makeSnapshot(2)];
      const page = attachWhileLoading([early, late]);

      page.faces.push({ family: '__nextjs-Geist', weight: '400', style: 'normal' });
      await page.arrive('fonts');
      page.detach();

      expect(page.sessionBaselines()).toEqual([early, late]);
    });

    it('does nothing when they arrive after detach', async () => {
      const early = makeSnapshot(1);
      const page = attachWhileLoading([early, makeSnapshot(2)]);

      page.detach();
      await page.arrive('fonts');

      expect(page.sessionBaselines()).toEqual([early]);
    });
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
    expect(harness.settles).toHaveLength(1);

    harness.settles[0]?.resolve('settled');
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
