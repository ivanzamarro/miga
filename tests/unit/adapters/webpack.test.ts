import { describe, expect, it, vi } from 'vitest';
import type { Configuration as WebpackConfiguration } from 'webpack';
import {
  attachWebpack,
  isWebpackHotLike,
  type MigaWebpackTarget,
  migaWebpackPlugin,
  type WebpackCompilerLike,
  type WebpackHotLike,
} from '@/adapters/webpack';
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

function makeSnapshot(x: number, capturedAtMs = 0): Snapshot {
  return {
    capturedAtMs,
    viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0, devicePixelRatio: 1 },
    nodes: [makeNode(x)],
    truncation: {
      truncated: false,
      reason: 'none',
      capturedNodes: 1,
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

interface FakeWebpackHot {
  readonly hot: WebpackHotLike;
  emitStatus(status: string): void;
  triggerDispose(): void;
  handlerCount(): number;
}

function createFakeWebpackHot(includeRemove = true): FakeWebpackHot {
  const handlers = new Set<(status: string) => void>();
  const disposeCallbacks: Array<() => void> = [];
  let currentStatus = 'idle';
  const hot: WebpackHotLike = {
    status: () => currentStatus,
    addStatusHandler(handler) {
      handlers.add(handler);
    },
    dispose(listener) {
      disposeCallbacks.push(listener);
    },
  };
  if (includeRemove) {
    hot.removeStatusHandler = (handler) => {
      handlers.delete(handler);
    };
  }
  return {
    hot,
    emitStatus(status) {
      currentStatus = status;
      for (const handler of [...handlers]) {
        handler(status);
      }
    },
    triggerDispose() {
      for (const callback of [...disposeCallbacks]) {
        callback();
      }
    },
    handlerCount() {
      return handlers.size;
    },
  };
}

interface FakeTargetHarness {
  readonly target: MigaWebpackTarget;
  readonly shown: Diff[];
  readonly compareCalls: Array<{ before: Snapshot; after: Snapshot; options?: DiffOptions }>;
  readonly settles: DeferredSettle[];
  captureCount(): number;
}

function createFakeTarget(snapshots: readonly Snapshot[]): FakeTargetHarness {
  let captureIndex = 0;
  const shown: Diff[] = [];
  const compareCalls: Array<{ before: Snapshot; after: Snapshot; options?: DiffOptions }> = [];
  const settles: DeferredSettle[] = [];
  const fallback = snapshots[snapshots.length - 1] ?? makeSnapshot(0);
  const target: MigaWebpackTarget = {
    capture() {
      const snapshot = snapshots[captureIndex] ?? fallback;
      captureIndex += 1;
      return snapshot;
    },
    compare(before, after, options) {
      compareCalls.push(options !== undefined ? { before, after, options } : { before, after });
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
  return {
    target,
    shown,
    compareCalls,
    settles,
    captureCount: () => captureIndex,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('isWebpackHotLike', () => {
  it('returns true only for objects exposing addStatusHandler', () => {
    const valid = createFakeWebpackHot().hot;

    expect(isWebpackHotLike(valid)).toBe(true);
    expect(isWebpackHotLike(null)).toBe(false);
    expect(isWebpackHotLike(undefined)).toBe(false);
    expect(isWebpackHotLike({ on() {} })).toBe(false);
    expect(isWebpackHotLike({ addStatusHandler: 'not-a-fn' })).toBe(false);
  });
});

describe('attachWebpack', () => {
  it('captures before prepare/ready/dispose and after apply->idle, settles, and calls show and onDiff', async () => {
    const initial = makeSnapshot(0, 0);
    const before = makeSnapshot(10, 1);
    const after = makeSnapshot(34, 2);
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([initial, before, after]);
    const onDiffCalls: Diff[] = [];
    const detach = attachWebpack(harness.target, fakeHot.hot, {
      quietMs: 80,
      timeoutMs: 900,
      geometryTolerancePx: 2,
      viewportTolerancePx: 4,
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emitStatus('check');
    fakeHot.emitStatus('prepare');
    fakeHot.emitStatus('ready');
    fakeHot.emitStatus('dispose');
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(harness.captureCount()).toBe(3);
    expect(harness.settles).toHaveLength(1);
    expect(harness.settles[0]?.options).toEqual({ quietMs: 80, timeoutMs: 900 });
    expect(harness.compareCalls).toHaveLength(1);
    expect(harness.compareCalls[0]?.options).toEqual({
      settleReason: 'settled',
      geometryTolerancePx: 2,
      viewportTolerancePx: 4,
    });
    expect(harness.shown).toHaveLength(1);
    expect(onDiffCalls).toHaveLength(1);
    expect(harness.shown[0]?.settleReason).toBe('settled');
    expect(harness.shown[0]?.summary.moved).toBe(1);
    expect(harness.shown[0]?.changes[0]?.dx).toBe(24);
  });

  it('ignores no-op check->idle cycles without settling or emitting a diff', async () => {
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([makeSnapshot(10, 1), makeSnapshot(10, 2)]);
    const onDiffCalls: Diff[] = [];
    const detach = attachWebpack(harness.target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emitStatus('check');
    fakeHot.emitStatus('idle');
    await flushMicrotasks();
    detach();

    expect(harness.captureCount()).toBe(1);
    expect(harness.settles).toHaveLength(0);
    expect(harness.shown).toHaveLength(0);
    expect(onDiffCalls).toHaveLength(0);
  });

  it('signals that an update started when it applies, but not on a no-op check', async () => {
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([makeSnapshot(10)]);
    const events: string[] = [];
    const detach = attachWebpack(harness.target, fakeHot.hot, {
      onUpdate: (phase) => events.push(phase),
      onDiff: (diff) => events.push(`diff:${diff.changes.length}`),
    });

    for (const status of ['check', 'idle']) {
      fakeHot.emitStatus(status);
    }
    const afterNoOp = [...events];
    for (const status of ['check', 'prepare', 'ready', 'dispose', 'apply', 'idle']) {
      fakeHot.emitStatus(status);
    }
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(afterNoOp).toEqual([]);
    expect(events).toEqual(['started', 'diff:0']);
  });

  it('still reports an update when a no-op check runs while it settles', async () => {
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([makeSnapshot(0), makeSnapshot(0), makeSnapshot(12)]);
    const onDiffCalls: Diff[] = [];
    const detach = attachWebpack(harness.target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    for (const status of ['check', 'prepare', 'ready', 'dispose', 'apply', 'idle']) {
      fakeHot.emitStatus(status);
    }
    for (const status of ['check', 'idle']) {
      fakeHot.emitStatus(status);
    }
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(onDiffCalls).toHaveLength(1);
    expect(onDiffCalls[0]?.changes[0]?.dx).toBe(12);
  });

  it('propagates timeout settleReason cleanly to compare, show, and onDiff', async () => {
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([makeSnapshot(0), makeSnapshot(0), makeSnapshot(12)]);
    const onDiffCalls: Diff[] = [];
    const detach = attachWebpack(harness.target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emitStatus('ready');
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    harness.settles[0]?.resolve('timeout');
    await flushMicrotasks();
    detach();

    expect(harness.shown).toHaveLength(1);
    expect(onDiffCalls).toHaveLength(1);
    expect(harness.shown[0]?.settleReason).toBe('timeout');
    expect(harness.shown[0]?.comparable).toBe(true);
    expect(harness.shown[0]?.summary.moved).toBe(1);
  });

  it('coalesces rapid back-to-back updates while preserving the original baseline', async () => {
    const attachBaseline = makeSnapshot(0, 0);
    const initialBefore = makeSnapshot(0, 1);
    const finalAfter = makeSnapshot(50, 2);
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([attachBaseline, initialBefore, finalAfter]);
    const onDiffCalls: Diff[] = [];
    const detach = attachWebpack(harness.target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emitStatus('prepare');
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    fakeHot.emitStatus('prepare');
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    harness.settles[1]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(harness.settles).toHaveLength(2);
    expect(harness.settles[0]?.isCancelled()).toBe(true);
    expect(harness.settles[1]?.isCancelled()).toBe(false);
    expect(harness.captureCount()).toBe(3);
    expect(harness.shown).toHaveLength(1);
    expect(onDiffCalls).toHaveLength(1);
    expect(harness.compareCalls[0]?.before).toBe(initialBefore);
    expect(harness.compareCalls[0]?.after).toBe(finalAfter);
    expect(harness.shown[0]?.changes[0]?.dx).toBe(50);
  });

  it('uses initial attach baseline when apply->idle fires without prepare/ready/dispose', async () => {
    const attachBaseline = makeSnapshot(10, 1);
    const postEdit = makeSnapshot(26, 2);
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([attachBaseline, postEdit]);
    const detach = attachWebpack(harness.target, fakeHot.hot);
    const capturesRightAfterAttach = harness.captureCount();

    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    const capturesBeforeSettle = harness.captureCount();
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(capturesRightAfterAttach).toBe(1);
    expect(capturesBeforeSettle).toBe(1);
    expect(harness.captureCount()).toBe(2);
    expect(harness.compareCalls[0]?.before).toBe(attachBaseline);
    expect(harness.compareCalls[0]?.after).toBe(postEdit);
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]?.changes[0]?.dx).toBe(16);
  });

  it('refuses to emit a fake zero-diff when attach capture fails and pre-apply statuses are missed', async () => {
    const fakeHot = createFakeWebpackHot();
    const shown: Diff[] = [];
    const onDiffCalls: Diff[] = [];
    const settles: DeferredSettle[] = [];
    let captureAttempts = 0;
    const target: MigaWebpackTarget = {
      capture() {
        captureAttempts += 1;
        if (captureAttempts === 1) {
          throw new Error('Root not mounted yet');
        }
        return makeSnapshot(40, captureAttempts);
      },
      compare(before, after, options) {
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
    const detach = attachWebpack(target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    await flushMicrotasks();
    detach();

    expect(captureAttempts).toBe(1);
    expect(settles).toHaveLength(0);
    expect(shown).toHaveLength(0);
    expect(onDiffCalls).toHaveLength(0);
  });

  it('advances lastKnownBaseline after each settled diff across consecutive missed pre-apply statuses', async () => {
    const initial = makeSnapshot(10, 1);
    const afterFirst = makeSnapshot(25, 2);
    const afterSecond = makeSnapshot(40, 3);
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([initial, afterFirst, afterSecond]);
    const detach = attachWebpack(harness.target, fakeHot.hot);

    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    harness.settles[1]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(harness.shown).toHaveLength(2);
    expect(harness.compareCalls[0]?.before).toBe(initial);
    expect(harness.compareCalls[0]?.after).toBe(afterFirst);
    expect(harness.shown[0]?.changes[0]?.dx).toBe(15);
    expect(harness.compareCalls[1]?.before).toBe(afterFirst);
    expect(harness.compareCalls[1]?.after).toBe(afterSecond);
    expect(harness.shown[1]?.changes[0]?.dx).toBe(15);
  });

  it('cancels pending settle on abort/fail, clears baseline, emits full-reload diff, and ignores trailing idle', async () => {
    const attachBaseline = makeSnapshot(0, 0);
    const baseline = makeSnapshot(10, 1);
    const fakeHotAbort = createFakeWebpackHot();
    const harnessAbort = createFakeTarget([attachBaseline, baseline, makeSnapshot(30, 2)]);
    const abortDiffs: Diff[] = [];
    const detachAbort = attachWebpack(harnessAbort.target, fakeHotAbort.hot, {
      onDiff: (diff) => abortDiffs.push(diff),
    });
    const fakeHotFail = createFakeWebpackHot();
    const harnessFail = createFakeTarget([attachBaseline, baseline, makeSnapshot(30, 2)]);
    const detachFail = attachWebpack(harnessFail.target, fakeHotFail.hot);

    fakeHotAbort.emitStatus('prepare');
    fakeHotAbort.emitStatus('apply');
    fakeHotAbort.emitStatus('idle');
    fakeHotAbort.emitStatus('abort');
    fakeHotAbort.emitStatus('idle');
    fakeHotFail.emitStatus('ready');
    fakeHotFail.emitStatus('fail');
    fakeHotFail.emitStatus('idle');
    await flushMicrotasks();
    detachAbort();
    detachFail();

    expect(harnessAbort.settles).toHaveLength(1);
    expect(harnessAbort.settles[0]?.isCancelled()).toBe(true);
    expect(harnessAbort.shown).toHaveLength(1);
    expect(abortDiffs).toHaveLength(1);
    expect(harnessAbort.shown[0]?.settleReason).toBe('full-reload');
    expect(harnessAbort.shown[0]?.comparable).toBe(false);
    expect(harnessAbort.shown[0]?.incomparableReason).toBe('full-reload');
    expect(harnessAbort.shown[0]?.changes).toHaveLength(0);
    expect(harnessFail.shown).toHaveLength(1);
    expect(harnessFail.shown[0]?.settleReason).toBe('full-reload');
    expect(harnessFail.shown[0]?.comparable).toBe(false);
  });

  it('unsubscribes handler, cancels in-flight settle, and ignores further statuses on detach', async () => {
    const fakeHotWithRemove = createFakeWebpackHot(true);
    const harnessWithRemove = createFakeTarget([
      makeSnapshot(0),
      makeSnapshot(0),
      makeSnapshot(20),
    ]);
    const detachWithRemove = attachWebpack(harnessWithRemove.target, fakeHotWithRemove.hot);
    const fakeHotWithoutRemove = createFakeWebpackHot(false);
    const harnessWithoutRemove = createFakeTarget([
      makeSnapshot(0),
      makeSnapshot(0),
      makeSnapshot(20),
    ]);
    const detachWithoutRemove = attachWebpack(
      harnessWithoutRemove.target,
      fakeHotWithoutRemove.hot,
    );

    fakeHotWithRemove.emitStatus('prepare');
    fakeHotWithRemove.emitStatus('apply');
    fakeHotWithRemove.emitStatus('idle');
    detachWithRemove();
    detachWithRemove();
    fakeHotWithRemove.emitStatus('prepare');
    fakeHotWithRemove.emitStatus('apply');
    fakeHotWithRemove.emitStatus('idle');
    fakeHotWithRemove.emitStatus('abort');
    fakeHotWithoutRemove.emitStatus('prepare');
    fakeHotWithoutRemove.emitStatus('apply');
    fakeHotWithoutRemove.emitStatus('idle');
    detachWithoutRemove();
    fakeHotWithoutRemove.emitStatus('prepare');
    fakeHotWithoutRemove.emitStatus('apply');
    fakeHotWithoutRemove.emitStatus('idle');
    fakeHotWithoutRemove.emitStatus('fail');
    await flushMicrotasks();

    expect(fakeHotWithRemove.handlerCount()).toBe(0);
    expect(harnessWithRemove.settles[0]?.isCancelled()).toBe(true);
    expect(harnessWithRemove.shown).toHaveLength(0);
    expect(harnessWithoutRemove.settles[0]?.isCancelled()).toBe(true);
    expect(harnessWithoutRemove.captureCount()).toBe(2);
    expect(harnessWithoutRemove.shown).toHaveLength(0);
  });

  it('moves the session baseline to the page just before the first edit and forwards after snapshots to onDiff', async () => {
    const initial = makeSnapshot(0, 1);
    const before1 = makeSnapshot(0, 2);
    const after1 = makeSnapshot(24, 3);
    const before2 = makeSnapshot(24, 4);
    const after2 = makeSnapshot(48, 5);
    const fakeHot = createFakeWebpackHot();
    const harness = createFakeTarget([initial, before1, after1, before2, after2]);
    const sessionBaselines: Snapshot[] = [];
    const diffAfters: Array<Snapshot | undefined> = [];
    const detach = attachWebpack(harness.target, fakeHot.hot, {
      onSessionBaseline: (snap) => sessionBaselines.push(snap),
      onDiff: (_diff, after) => diffAfters.push(after),
    });

    expect(harness.captureCount()).toBe(1);
    expect(sessionBaselines).toEqual([initial]);

    fakeHot.emitStatus('prepare');
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    fakeHot.emitStatus('prepare');
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    harness.settles[1]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(sessionBaselines).toEqual([initial, before1]);
    expect(diffAfters).toEqual([after1, after2]);
  });

  it('automatically detaches when hot.dispose fires', async () => {
    const fakeHot = createFakeWebpackHot(true);
    const harness = createFakeTarget([makeSnapshot(0), makeSnapshot(0), makeSnapshot(30)]);
    attachWebpack(harness.target, fakeHot.hot);

    fakeHot.emitStatus('prepare');
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    fakeHot.triggerDispose();
    fakeHot.emitStatus('prepare');
    fakeHot.emitStatus('apply');
    fakeHot.emitStatus('idle');
    await flushMicrotasks();

    expect(fakeHot.handlerCount()).toBe(0);
    expect(harness.settles[0]?.isCancelled()).toBe(true);
    expect(harness.shown).toHaveLength(0);
  });

  it('handles window beforeunload only when an update is in flight, deduplicates after abort, and unregisters on detach', async () => {
    const unloadListeners = new Set<() => void>();
    const stubWindow = {
      addEventListener(event: string, listener: () => void) {
        if (event === 'beforeunload') {
          unloadListeners.add(listener);
        }
      },
      removeEventListener(event: string, listener: () => void) {
        if (event === 'beforeunload') {
          unloadListeners.delete(listener);
        }
      },
    };
    const fireBeforeUnload = (): void => {
      for (const listener of [...unloadListeners]) {
        listener();
      }
    };
    vi.stubGlobal('window', stubWindow);
    try {
      const fakeHot = createFakeWebpackHot(true);
      const harness = createFakeTarget([makeSnapshot(0), makeSnapshot(10), makeSnapshot(20)]);
      const detach = attachWebpack(harness.target, fakeHot.hot);

      fireBeforeUnload();
      const shownAfterIdleUnload = harness.shown.length;
      fakeHot.emitStatus('prepare');
      fakeHot.emitStatus('apply');
      fakeHot.emitStatus('idle');
      fireBeforeUnload();
      const shownAfterInFlightUnload = harness.shown.length;
      const settleCancelled = harness.settles[0]?.isCancelled() ?? false;
      fakeHot.emitStatus('prepare');
      fakeHot.emitStatus('abort');
      fireBeforeUnload();
      const shownAfterAbortAndUnload = harness.shown.length;
      detach();
      await flushMicrotasks();

      expect(shownAfterIdleUnload).toBe(0);
      expect(settleCancelled).toBe(true);
      expect(shownAfterInFlightUnload).toBe(1);
      expect(harness.shown[0]?.settleReason).toBe('full-reload');
      expect(harness.shown[0]?.comparable).toBe(false);
      expect(shownAfterAbortAndUnload).toBe(2);
      expect(unloadListeners.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

interface RecordedEntryCall {
  readonly context: string;
  readonly entry: string;
  readonly options: Record<string, never> | undefined;
  readonly appliedTo: unknown;
}

interface FakeCompiler extends WebpackCompilerLike<FakeCompiler> {}

function createFakeCompiler(
  mode: string | undefined,
  target?: string | readonly string[],
): { compiler: FakeCompiler; calls: RecordedEntryCall[] } {
  const calls: RecordedEntryCall[] = [];
  class FakeEntryPlugin {
    private readonly context: string;
    private readonly entry: string;
    private readonly options: Record<string, never> | undefined;

    constructor(context: string, entry: string, options?: Record<string, never>) {
      this.context = context;
      this.entry = entry;
      this.options = options;
    }

    apply(compiler: FakeCompiler): void {
      calls.push({
        context: this.context,
        entry: this.entry,
        options: this.options,
        appliedTo: compiler,
      });
    }
  }
  const compiler: FakeCompiler = {
    context: '/project',
    options: {
      ...(mode !== undefined ? { mode } : {}),
      ...(target !== undefined ? { target } : {}),
    },
    webpack: {
      EntryPlugin: FakeEntryPlugin,
    },
  };
  return { compiler, calls };
}

function decodeDataUriEntry(entry: string): string {
  const prefix = 'data:text/javascript;charset=utf-8,';
  expect(entry.startsWith(prefix)).toBe(true);
  return decodeURIComponent(entry.slice(prefix.length));
}

describe('migaWebpackPlugin', () => {
  it('injects a dev-only global data URI bootstrap with frozen read-only __MIGA__ and HMR disposal', () => {
    const plugin = migaWebpackPlugin({
      rootSelector: '#app',
      ignore: ['[data-clock]'],
      quietMs: 80,
      timeoutMs: 800,
      initialOpen: true,
    });
    const { compiler, calls } = createFakeCompiler('development');

    const configCheck: WebpackConfiguration = {
      plugins: [plugin],
    };

    plugin.apply(compiler);
    const script = decodeDataUriEntry(calls[0]?.entry ?? '');

    expect(configCheck.plugins).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.context).toBe('/project');
    expect(calls[0]?.options).toEqual({});
    expect(calls[0]?.appliedTo).toBe(compiler);
    expect(script).toContain("import { createDevHook, createMiga } from 'miga-ui';");
    expect(script).toContain("from 'miga-ui/webpack'");
    expect(script).toContain('attachWebpack');
    expect(script).toContain('import.meta.webpackHot');
    expect(script).toContain('DOMContentLoaded');
    expect(script).toContain('queueMicrotask');
    expect(script).toContain('const dev = createDevHook(miga);');
    expect(script).toContain('globalThis.__MIGA__ = dev.hook;');
    expect(script).toContain('onSessionBaseline: dev.onSessionBaseline');
    expect(script).toContain('onDiff: dev.onDiff');
    expect(script).toContain('onUpdate: dev.onUpdate');
    expect(script).toContain('dev.dispose();');
    expect(script).toContain('delete globalThis.__MIGA__;');
    expect(script).toContain('"#app"');
    expect(script).toContain('"[data-clock]"');
    expect(script).toContain('"quietMs":80');
    expect(script).toContain('"timeoutMs":800');
    expect(script).toContain('"initialOpen":true');
    expect(script).not.toContain('pinBaseline');
    expect(script).not.toContain('clearBaseline');
  });

  it('skips injection for non-development modes and non-browser targets (zero production bytes)', () => {
    const plugin = migaWebpackPlugin({ rootSelector: '#app' });
    const skippedCases = [
      createFakeCompiler('production'),
      createFakeCompiler('none'),
      createFakeCompiler(undefined),
      createFakeCompiler('development', 'node'),
      createFakeCompiler('development', 'node20.11'),
      createFakeCompiler('development', 'async-node'),
      createFakeCompiler('development', ['node', 'es2022']),
      createFakeCompiler('development', 'webworker'),
      createFakeCompiler('development', 'electron-main'),
      createFakeCompiler('development', 'electron-preload'),
      createFakeCompiler('development', 'deno'),
      createFakeCompiler('development', 'bun'),
    ];

    for (const entry of skippedCases) {
      plugin.apply(entry.compiler);
    }

    expect(skippedCases.every((entry) => entry.calls.length === 0)).toBe(true);
  });

  it('escapes all < characters in serialized config to prevent script/HTML breakout', () => {
    const plugin = migaWebpackPlugin({
      rootSelector: '</script><script>alert(1)</script>',
      ignore: ['<!-- <script>'],
    });
    const { compiler, calls } = createFakeCompiler('development');

    plugin.apply(compiler);
    const script = decodeDataUriEntry(calls[0]?.entry ?? '');

    expect(script).not.toContain('</script>');
    expect(script).not.toContain('<!--');
    expect(script).toContain('\\u003c/script>');
    expect(script).toContain('\\u003c!-- \\u003cscript>');
  });
});
