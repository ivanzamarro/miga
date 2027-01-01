import { describe, expect, it } from 'vitest';
import type { MutationRecordLike, SettleScheduler } from '@/browser/settle';
import { waitForSettle } from '@/browser/settle';

interface ScheduledTimer {
  readonly id: number;
  readonly runAt: number;
  readonly callback: () => void;
}

interface FakeSchedulerHarness {
  readonly scheduler: SettleScheduler;
  readonly activeTimerCount: () => number;
  readonly activeRafCount: () => number;
  readonly isObserverConnected: () => boolean;
  flushNextRaf(): void;
  advanceBy(ms: number): void;
  emitMutations(records: readonly MutationRecordLike[]): void;
}

interface FakeAnimation {
  playState: AnimationPlayState;
  readonly playbackRate: number;
  readonly effect: {
    readonly target: Element | null;
    getComputedTiming(): { readonly endTime: unknown };
  };
}

function createFakeAnimation(
  overrides: {
    playState?: AnimationPlayState;
    playbackRate?: number;
    endTime?: unknown;
    target?: Element;
  } = {},
): FakeAnimation {
  const endTime = overrides.endTime ?? 300;
  return {
    playState: overrides.playState ?? 'running',
    playbackRate: overrides.playbackRate ?? 1,
    effect: {
      target: overrides.target ?? createFakeElement(),
      getComputedTiming: () => ({ endTime }),
    },
  };
}

function createFakeScheduler(animations?: readonly FakeAnimation[]): FakeSchedulerHarness {
  let now = 0;
  let nextTimerId = 1;
  let nextRafId = 1;
  const timers = new Map<number, ScheduledTimer>();
  const rafs = new Map<number, () => void>();
  let observerConnected = false;
  let mutationListener: ((records: readonly MutationRecordLike[]) => void) | null = null;
  const scheduler: SettleScheduler = {
    setTimeout(callback, delayMs) {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, { id, runAt: now + delayMs, callback });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame(callback) {
      const id = nextRafId;
      nextRafId += 1;
      rafs.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      rafs.delete(id);
    },
    observe(_root, onMutations) {
      observerConnected = true;
      mutationListener = onMutations;
      return {
        disconnect() {
          observerConnected = false;
          mutationListener = null;
        },
      };
    },
    ...(animations === undefined
      ? {}
      : { getAnimations: () => animations as unknown as readonly Animation[] }),
  };
  return {
    scheduler,
    activeTimerCount: () => timers.size,
    activeRafCount: () => rafs.size,
    isObserverConnected: () => observerConnected,
    flushNextRaf() {
      const first = rafs.entries().next();
      if (first.done) {
        return;
      }
      const [id, callback] = first.value;
      rafs.delete(id);
      callback();
    },
    advanceBy(ms) {
      const targetTime = now + ms;
      while (true) {
        let earliest: ScheduledTimer | null = null;
        for (const timer of timers.values()) {
          if (timer.runAt <= targetTime && (earliest === null || timer.runAt < earliest.runAt)) {
            earliest = timer;
          }
        }
        if (earliest === null) {
          break;
        }
        now = earliest.runAt;
        timers.delete(earliest.id);
        earliest.callback();
      }
      now = targetTime;
    },
    emitMutations(records) {
      mutationListener?.(records);
    },
  };
}

function createFakeElement(matchingSelectors: readonly string[] = []): Element {
  const matched = new Set(matchingSelectors);
  const stub = {
    closest(selector: string) {
      if (selector.includes('[')) {
        const balanced = selector.split('[').length === selector.split(']').length;
        if (!balanced) {
          throw new SyntaxError(`Invalid selector: ${selector}`);
        }
      }
      for (const candidate of selector.split(',').map((part) => part.trim())) {
        if (matched.has(candidate)) {
          return stub;
        }
      }
      return null;
    },
  };
  return stub as unknown as Element;
}

describe('waitForSettle', () => {
  it('waits for at least one animation frame and resolves settled after quietMs of silence', async () => {
    const harness = createFakeScheduler();
    const root = createFakeElement();
    let settledResult: string | null = null;

    const handle = waitForSettle(root, {
      quietMs: 120,
      timeoutMs: 1500,
      scheduler: harness.scheduler,
    });
    void handle.promise.then((result) => {
      settledResult = result;
    });
    harness.advanceBy(200);
    await Promise.resolve();

    expect(settledResult).toBeNull();
    expect(harness.isObserverConnected()).toBe(true);

    harness.flushNextRaf();
    harness.advanceBy(119);
    await Promise.resolve();
    expect(settledResult).toBeNull();

    harness.advanceBy(1);
    const finalResult = await handle.promise;

    expect(finalResult).toBe('settled');
    expect(harness.isObserverConnected()).toBe(false);
    expect(harness.activeTimerCount()).toBe(0);
    expect(harness.activeRafCount()).toBe(0);
  });

  it('resets the quiet window whenever a relevant mutation occurs', async () => {
    const harness = createFakeScheduler();
    const root = createFakeElement();
    const target = createFakeElement();
    let resolved: string | null = null;

    const handle = waitForSettle(root, {
      quietMs: 100,
      timeoutMs: 1000,
      scheduler: harness.scheduler,
    });
    void handle.promise.then((result) => {
      resolved = result;
    });
    harness.flushNextRaf();
    harness.advanceBy(80);
    harness.emitMutations([{ target }]);
    harness.advanceBy(80);
    await Promise.resolve();

    expect(resolved).toBeNull();

    harness.advanceBy(20);
    const result = await handle.promise;

    expect(result).toBe('settled');
    expect(harness.isObserverConnected()).toBe(false);
    expect(harness.activeTimerCount()).toBe(0);
  });

  it('ignores mutations inside overlay, data-miga-ignore, and configured ignore selectors', async () => {
    const harness = createFakeScheduler();
    const root = createFakeElement();
    const overlayNode = createFakeElement(['[data-miga-overlay]']);
    const ignoredNode = createFakeElement(['[data-miga-ignore]']);
    const customIgnoredNode = createFakeElement(['.live-clock']);
    const textInsideIgnored = { parentElement: ignoredNode } as unknown as Node;

    const handle = waitForSettle(root, {
      quietMs: 100,
      timeoutMs: 1000,
      ignore: ['.live-clock', '[invalid-selector'],
      scheduler: harness.scheduler,
    });
    harness.flushNextRaf();
    harness.advanceBy(80);
    harness.emitMutations([
      { target: overlayNode },
      { target: ignoredNode },
      { target: customIgnoredNode },
      { target: textInsideIgnored },
    ]);
    harness.advanceBy(20);
    const result = await handle.promise;

    expect(result).toBe('settled');
    expect(harness.isObserverConnected()).toBe(false);
    expect(harness.activeTimerCount()).toBe(0);
  });

  it('resolves timeout at timeoutMs even when relevant mutations keep arriving', async () => {
    const harness = createFakeScheduler();
    const root = createFakeElement();
    const target = createFakeElement();

    const handle = waitForSettle(root, {
      quietMs: 120,
      timeoutMs: 300,
      scheduler: harness.scheduler,
    });
    harness.flushNextRaf();
    harness.advanceBy(100);
    harness.emitMutations([{ target }]);
    harness.advanceBy(100);
    harness.emitMutations([{ target }]);
    harness.advanceBy(100);
    const result = await handle.promise;

    expect(result).toBe('timeout');
    expect(harness.isObserverConnected()).toBe(false);
    expect(harness.activeTimerCount()).toBe(0);
    expect(harness.activeRafCount()).toBe(0);
  });

  it('resolves cancelled immediately on cancel and cleans up observer, timers, and rAF', async () => {
    const harness = createFakeScheduler();
    const root = createFakeElement();

    const handle = waitForSettle(root, {
      quietMs: 120,
      timeoutMs: 1500,
      scheduler: harness.scheduler,
    });
    handle.cancel();
    handle.cancel();
    const result = await handle.promise;

    expect(result).toBe('cancelled');
    expect(harness.isObserverConnected()).toBe(false);
    expect(harness.activeTimerCount()).toBe(0);
    expect(harness.activeRafCount()).toBe(0);
  });

  it('waits for running finite animations after the quiet window and settles on the frame they finish', async () => {
    const transition = createFakeAnimation();
    const harness = createFakeScheduler([transition]);
    const root = createFakeElement();
    let resolved: string | null = null;

    const handle = waitForSettle(root, {
      quietMs: 100,
      timeoutMs: 1500,
      scheduler: harness.scheduler,
    });
    void handle.promise.then((result) => {
      resolved = result;
    });
    harness.flushNextRaf();
    harness.advanceBy(100);
    harness.flushNextRaf();
    await Promise.resolve();

    expect(resolved).toBeNull();

    transition.playState = 'finished';
    harness.flushNextRaf();
    const result = await handle.promise;

    expect(result).toBe('settled');
    expect(harness.isObserverConnected()).toBe(false);
    expect(harness.activeTimerCount()).toBe(0);
    expect(harness.activeRafCount()).toBe(0);
  });

  it('never waits for infinite, paused, frozen, finished, scroll-driven, or ignored animations', async () => {
    const harness = createFakeScheduler([
      createFakeAnimation({ endTime: Number.POSITIVE_INFINITY }),
      createFakeAnimation({ playState: 'paused' }),
      createFakeAnimation({ playbackRate: 0 }),
      createFakeAnimation({ playState: 'finished' }),
      createFakeAnimation({ endTime: { value: 100, unit: 'percent' } }),
      createFakeAnimation({ target: createFakeElement(['[data-miga-overlay]']) }),
      createFakeAnimation({ target: createFakeElement(['[data-miga-ignore]']) }),
      createFakeAnimation({ target: createFakeElement(['.ticker']) }),
    ]);
    const root = createFakeElement();

    const handle = waitForSettle(root, {
      quietMs: 100,
      timeoutMs: 1500,
      ignore: ['.ticker'],
      scheduler: harness.scheduler,
    });
    harness.flushNextRaf();
    harness.advanceBy(100);
    const result = await handle.promise;

    expect(result).toBe('settled');
    expect(harness.activeTimerCount()).toBe(0);
    expect(harness.activeRafCount()).toBe(0);
  });

  it('restarts the quiet window when the DOM mutates while waiting for animations', async () => {
    const transition = createFakeAnimation();
    const harness = createFakeScheduler([transition]);
    const root = createFakeElement();
    let resolved: string | null = null;

    const handle = waitForSettle(root, {
      quietMs: 100,
      timeoutMs: 1500,
      scheduler: harness.scheduler,
    });
    void handle.promise.then((result) => {
      resolved = result;
    });
    harness.flushNextRaf();
    harness.advanceBy(100);
    harness.emitMutations([{ target: createFakeElement() }]);
    transition.playState = 'finished';
    harness.flushNextRaf();
    harness.advanceBy(99);
    await Promise.resolve();

    expect(resolved).toBeNull();
    expect(harness.activeRafCount()).toBe(0);

    harness.advanceBy(1);
    const result = await handle.promise;

    expect(result).toBe('settled');
  });

  it('resolves timeout at timeoutMs while a finite animation is still running and cleans up its frame', async () => {
    const harness = createFakeScheduler([createFakeAnimation({ endTime: 5000 })]);
    const root = createFakeElement();

    const handle = waitForSettle(root, {
      quietMs: 100,
      timeoutMs: 400,
      scheduler: harness.scheduler,
    });
    harness.flushNextRaf();
    harness.advanceBy(100);
    harness.flushNextRaf();
    harness.advanceBy(300);
    const result = await handle.promise;

    expect(result).toBe('timeout');
    expect(harness.isObserverConnected()).toBe(false);
    expect(harness.activeTimerCount()).toBe(0);
    expect(harness.activeRafCount()).toBe(0);
  });

  it('resolves cancelled while waiting for animations and cleans up its frame', async () => {
    const harness = createFakeScheduler([createFakeAnimation()]);
    const root = createFakeElement();

    const handle = waitForSettle(root, {
      quietMs: 100,
      timeoutMs: 1500,
      scheduler: harness.scheduler,
    });
    harness.flushNextRaf();
    harness.advanceBy(100);
    handle.cancel();
    const result = await handle.promise;

    expect(result).toBe('cancelled');
    expect(harness.isObserverConnected()).toBe(false);
    expect(harness.activeTimerCount()).toBe(0);
    expect(harness.activeRafCount()).toBe(0);
  });
});
