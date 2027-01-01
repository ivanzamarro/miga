import { describe, expect, it } from 'vitest';
import { attachVite, type MigaViteTarget, migaVitePlugin, type ViteHotLike } from '@/adapters/vite';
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

interface FakeHot {
  readonly hot: ViteHotLike;
  emit(event: string): void;
  triggerDispose(): void;
  listenerCount(event: string): number;
}

function createFakeHot(includeOff = true): FakeHot {
  const listeners = new Map<string, Set<() => void>>();
  const disposeCallbacks: Array<() => void> = [];
  const hot: ViteHotLike = {
    on(event, listener) {
      const bucket = listeners.get(event) ?? new Set<() => void>();
      bucket.add(listener);
      listeners.set(event, bucket);
    },
    dispose(listener) {
      disposeCallbacks.push(listener);
    },
  };
  if (includeOff) {
    hot.off = (event, listener) => {
      listeners.get(event)?.delete(listener);
    };
  }
  return {
    hot,
    emit(event) {
      for (const listener of [...(listeners.get(event) ?? [])]) {
        listener();
      }
    },
    triggerDispose() {
      for (const callback of [...disposeCallbacks]) {
        callback();
      }
    },
    listenerCount(event) {
      return listeners.get(event)?.size ?? 0;
    },
  };
}

interface FakeTargetHarness {
  readonly target: MigaViteTarget;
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
  const target: MigaViteTarget = {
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

describe('attachVite', () => {
  it('captures before and after update, settles, and calls show and onDiff', async () => {
    const initial = makeSnapshot(0, 0);
    const before = makeSnapshot(10, 1);
    const after = makeSnapshot(34, 2);
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([initial, before, after]);
    const onDiffCalls: Diff[] = [];
    const detach = attachVite(harness.target, fakeHot.hot, {
      quietMs: 80,
      timeoutMs: 900,
      geometryTolerancePx: 2,
      viewportTolerancePx: 4,
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    detach();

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

  it('signals that an update started before its diff, even when nothing changed', async () => {
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([makeSnapshot(10)]);
    const events: string[] = [];
    const detach = attachVite(harness.target, fakeHot.hot, {
      onUpdate: (phase) => events.push(phase),
      onDiff: (diff) => events.push(`diff:${diff.changes.length}`),
    });

    fakeHot.emit('vite:beforeUpdate');
    const beforeSettling = [...events];
    fakeHot.emit('vite:afterUpdate');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    detach();
    fakeHot.emit('vite:beforeUpdate');

    expect(beforeSettling).toEqual(['started']);
    expect(events).toEqual(['started', 'diff:0']);
  });

  it('propagates timeout settleReason cleanly to compare, show, and onDiff', async () => {
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([makeSnapshot(0), makeSnapshot(0), makeSnapshot(12)]);
    const onDiffCalls: Diff[] = [];
    const detach = attachVite(harness.target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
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
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([attachBaseline, initialBefore, finalAfter]);
    const onDiffCalls: Diff[] = [];
    const detach = attachVite(harness.target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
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

  it('uses the initial attach baseline when afterUpdate fires without beforeUpdate', async () => {
    const attachBaseline = makeSnapshot(10, 1);
    const postEdit = makeSnapshot(26, 2);
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([attachBaseline, postEdit]);
    const detach = attachVite(harness.target, fakeHot.hot);
    const capturesRightAfterAttach = harness.captureCount();

    fakeHot.emit('vite:afterUpdate');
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

  it('refuses to emit a fake zero-diff when attach capture fails and beforeUpdate is missed', async () => {
    const fakeHot = createFakeHot();
    const shown: Diff[] = [];
    const onDiffCalls: Diff[] = [];
    const settles: DeferredSettle[] = [];
    let captureAttempts = 0;
    const target: MigaViteTarget = {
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
    const detach = attachVite(target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emit('vite:afterUpdate');
    await flushMicrotasks();
    detach();

    expect(captureAttempts).toBe(1);
    expect(settles).toHaveLength(0);
    expect(shown).toHaveLength(0);
    expect(onDiffCalls).toHaveLength(0);
  });

  it('advances lastKnownBaseline after each settled diff across consecutive missed beforeUpdate events', async () => {
    const initial = makeSnapshot(10, 1);
    const afterFirst = makeSnapshot(25, 2);
    const afterSecond = makeSnapshot(40, 3);
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([initial, afterFirst, afterSecond]);
    const detach = attachVite(harness.target, fakeHot.hot);

    fakeHot.emit('vite:afterUpdate');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    fakeHot.emit('vite:afterUpdate');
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

  it('cancels pending settle on beforeFullReload, clears baseline, and emits a non-comparable full-reload diff', async () => {
    const attachBaseline = makeSnapshot(0, 0);
    const baseline = makeSnapshot(10, 1);
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([attachBaseline, baseline, makeSnapshot(30, 2)]);
    const onDiffCalls: Diff[] = [];
    const detach = attachVite(harness.target, fakeHot.hot, {
      onDiff: (diff) => onDiffCalls.push(diff),
    });

    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
    fakeHot.emit('vite:beforeFullReload');
    fakeHot.emit('vite:afterUpdate');
    await flushMicrotasks();
    detach();

    expect(harness.settles).toHaveLength(1);
    expect(harness.settles[0]?.isCancelled()).toBe(true);
    expect(harness.captureCount()).toBe(2);
    expect(harness.shown).toHaveLength(1);
    expect(onDiffCalls).toHaveLength(1);
    expect(harness.shown[0]?.settleReason).toBe('full-reload');
    expect(harness.shown[0]?.comparable).toBe(false);
    expect(harness.shown[0]?.incomparableReason).toBe('full-reload');
    expect(harness.shown[0]?.changes).toHaveLength(0);
  });

  it('unsubscribes listeners, cancels in-flight settle, and ignores further events on detach', async () => {
    const fakeHotWithOff = createFakeHot(true);
    const harnessWithOff = createFakeTarget([makeSnapshot(0), makeSnapshot(0), makeSnapshot(20)]);
    const detachWithOff = attachVite(harnessWithOff.target, fakeHotWithOff.hot);
    const fakeHotWithoutOff = createFakeHot(false);
    const harnessWithoutOff = createFakeTarget([
      makeSnapshot(0),
      makeSnapshot(0),
      makeSnapshot(20),
    ]);
    const detachWithoutOff = attachVite(harnessWithoutOff.target, fakeHotWithoutOff.hot);

    fakeHotWithOff.emit('vite:beforeUpdate');
    fakeHotWithOff.emit('vite:afterUpdate');
    detachWithOff();
    detachWithOff();
    fakeHotWithOff.emit('vite:beforeUpdate');
    fakeHotWithOff.emit('vite:afterUpdate');
    fakeHotWithOff.emit('vite:beforeFullReload');
    fakeHotWithoutOff.emit('vite:beforeUpdate');
    fakeHotWithoutOff.emit('vite:afterUpdate');
    detachWithoutOff();
    fakeHotWithoutOff.emit('vite:beforeUpdate');
    fakeHotWithoutOff.emit('vite:afterUpdate');
    fakeHotWithoutOff.emit('vite:beforeFullReload');
    await flushMicrotasks();

    expect(fakeHotWithOff.listenerCount('vite:beforeUpdate')).toBe(0);
    expect(fakeHotWithOff.listenerCount('vite:afterUpdate')).toBe(0);
    expect(fakeHotWithOff.listenerCount('vite:beforeFullReload')).toBe(0);
    expect(harnessWithOff.settles[0]?.isCancelled()).toBe(true);
    expect(harnessWithOff.shown).toHaveLength(0);
    expect(harnessWithoutOff.settles[0]?.isCancelled()).toBe(true);
    expect(harnessWithoutOff.captureCount()).toBe(2);
    expect(harnessWithoutOff.shown).toHaveLength(0);
  });

  it('moves the session baseline to the page just before the first edit and forwards after snapshots to onDiff', async () => {
    const initial = makeSnapshot(0, 1);
    const before1 = makeSnapshot(0, 2);
    const after1 = makeSnapshot(24, 3);
    const before2 = makeSnapshot(24, 4);
    const after2 = makeSnapshot(48, 5);
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([initial, before1, after1, before2, after2]);
    const sessionBaselines: Snapshot[] = [];
    const diffAfters: Array<Snapshot | undefined> = [];
    const detach = attachVite(harness.target, fakeHot.hot, {
      onSessionBaseline: (snap) => sessionBaselines.push(snap),
      onDiff: (_diff, after) => diffAfters.push(after),
    });

    expect(harness.captureCount()).toBe(1);
    expect(sessionBaselines).toEqual([initial]);

    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
    harness.settles[1]?.resolve('settled');
    await flushMicrotasks();
    detach();

    expect(sessionBaselines).toEqual([initial, before1]);
    expect(diffAfters).toEqual([after1, after2]);
  });

  it('keeps the first session baseline when the page is empty just before the first edit', async () => {
    const initial = makeSnapshot(0, 1);
    const empty: Snapshot = { ...makeSnapshot(0, 2), nodes: [] };
    const fakeHot = createFakeHot();
    const harness = createFakeTarget([initial, empty, makeSnapshot(24, 3), makeSnapshot(24, 4)]);
    const sessionBaselines: Snapshot[] = [];
    const detach = attachVite(harness.target, fakeHot.hot, {
      onSessionBaseline: (snap) => sessionBaselines.push(snap),
    });

    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
    harness.settles[0]?.resolve('settled');
    await flushMicrotasks();
    fakeHot.emit('vite:beforeUpdate');
    detach();

    expect(sessionBaselines).toEqual([initial]);
  });

  it('automatically detaches when hot.dispose fires', async () => {
    const fakeHot = createFakeHot(true);
    const harness = createFakeTarget([makeSnapshot(0), makeSnapshot(0), makeSnapshot(30)]);
    attachVite(harness.target, fakeHot.hot);

    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
    fakeHot.triggerDispose();
    fakeHot.emit('vite:beforeUpdate');
    fakeHot.emit('vite:afterUpdate');
    await flushMicrotasks();

    expect(fakeHot.listenerCount('vite:beforeUpdate')).toBe(0);
    expect(fakeHot.listenerCount('vite:afterUpdate')).toBe(0);
    expect(fakeHot.listenerCount('vite:beforeFullReload')).toBe(0);
    expect(harness.settles[0]?.isCancelled()).toBe(true);
    expect(harness.shown).toHaveLength(0);
  });
});

describe('migaVitePlugin', () => {
  it('returns a serve-only Vite plugin injecting a virtual module bootstrap with HMR disposal', () => {
    const plugin = migaVitePlugin({
      rootSelector: '#app',
      ignore: ['[data-clock]'],
      quietMs: 80,
      timeoutMs: 800,
      initialOpen: true,
    });

    const tags = plugin.transformIndexHtml();
    const scriptTag = tags[0];
    const src = typeof scriptTag?.attrs?.src === 'string' ? scriptTag.attrs.src : '';
    const resolvedId = plugin.resolveId(src);
    const loaded = resolvedId !== undefined ? plugin.load(resolvedId) : undefined;

    expect(plugin.name).toBe('miga-ui');
    expect(plugin.apply).toBe('serve');
    expect(tags).toHaveLength(1);
    expect(scriptTag?.tag).toBe('script');
    expect(scriptTag?.attrs).toEqual({ type: 'module', src: '/@miga/bootstrap' });
    expect(plugin.resolveId('/unrelated')).toBeUndefined();
    expect(plugin.load('/unrelated')).toBeUndefined();
    expect(loaded).toContain("from 'miga-ui'");
    expect(loaded).toContain("from 'miga-ui/vite'");
    expect(loaded).toContain('createMiga');
    expect(loaded).toContain('const detach = attachVite');
    expect(loaded).toContain('import.meta.hot.dispose');
    expect(loaded).toContain('detach();');
    expect(loaded).toContain('miga.dispose();');
    expect(loaded).toContain('"#app"');
    expect(loaded).toContain('"[data-clock]"');
    expect(loaded).toContain('"quietMs":80');
    expect(loaded).toContain('"timeoutMs":800');
    expect(loaded).toContain('"initialOpen":true');
  });

  it('wires read-only createDevHook onto globalThis.__MIGA__ and cleans up on HMR dispose', () => {
    const plugin = migaVitePlugin({ rootSelector: '#app' });

    const resolvedId = plugin.resolveId('/@miga/bootstrap') ?? '';
    const script = plugin.load(resolvedId) ?? '';

    expect(script).toContain("import { createDevHook, createMiga } from 'miga-ui';");
    expect(script).toContain('const dev = createDevHook(miga);');
    expect(script).toContain('globalThis.__MIGA__ = dev.hook;');
    expect(script).toContain('onSessionBaseline: dev.onSessionBaseline');
    expect(script).toContain('onDiff: dev.onDiff');
    expect(script).toContain('onUpdate: dev.onUpdate');
    expect(script).toContain('dev.dispose();');
    expect(script).toContain('delete globalThis.__MIGA__;');
    expect(script).not.toContain('pinBaseline');
    expect(script).not.toContain('clearBaseline');
  });

  it('escapes all < characters so </script> and <!-- <script> breakouts are impossible', () => {
    const plugin = migaVitePlugin({
      rootSelector: '</script><script>alert(1)</script>',
      ignore: ['<!-- <script>'],
    });

    const resolvedId = plugin.resolveId('/@miga/bootstrap') ?? '';
    const script = plugin.load(resolvedId) ?? '';

    expect(script).not.toContain('</script>');
    expect(script).not.toContain('<!--');
    expect(script).toContain('\\u003c/script>');
    expect(script).toContain('\\u003c!-- \\u003cscript>');
  });
});
