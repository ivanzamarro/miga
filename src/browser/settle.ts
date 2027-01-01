// Post-update DOM settle watcher combining rAF, mutation quiet window, running animations, timeout cap, and cleanup.
import { BUILTIN_IGNORE_SELECTOR, collectShadowRoots } from './shadow';

const DEFAULT_QUIET_MS = 120;
const DEFAULT_TIMEOUT_MS = 1500;

export type SettleResult = 'settled' | 'timeout' | 'cancelled';

export interface SettleHandle {
  readonly promise: Promise<SettleResult>;
  readonly cancel: () => void;
}

export interface MutationRecordLike {
  readonly target: Node;
  readonly type?: string;
  readonly addedNodes?: ArrayLike<Node>;
  readonly removedNodes?: ArrayLike<Node>;
}

export interface MutationObserverHandle {
  disconnect(): void;
}

export interface SettleScheduler {
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(id: number): void;
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(id: number): void;
  observe(
    root: Element,
    onMutations: (records: readonly MutationRecordLike[]) => void,
  ): MutationObserverHandle;
  /** Animations in `root` and its subtree; without it, settling never waits for animations. */
  getAnimations?(root: Element): readonly Animation[];
}

export interface SettleOptions {
  readonly quietMs?: number;
  readonly timeoutMs?: number;
  readonly ignore?: readonly string[];
  readonly scheduler?: SettleScheduler;
}

function createBrowserScheduler(view: Window): SettleScheduler {
  return {
    setTimeout(callback, delayMs) {
      return view.setTimeout(callback, delayMs);
    },
    clearTimeout(id) {
      view.clearTimeout(id);
    },
    requestAnimationFrame(callback) {
      return view.requestAnimationFrame(() => callback());
    },
    cancelAnimationFrame(id) {
      view.cancelAnimationFrame(id);
    },
    observe(target, onMutations) {
      const ObserverCtor =
        (view as Window & { readonly MutationObserver?: typeof MutationObserver })
          .MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
      if (ObserverCtor === null) {
        return { disconnect() {} };
      }
      const observer = new ObserverCtor((records) => {
        onMutations(records);
      });
      for (const scope of [target, ...collectShadowRoots(target)]) {
        observer.observe(scope, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true,
        });
      }
      return {
        disconnect() {
          observer.disconnect();
        },
      };
    },
    getAnimations(target) {
      // jsdom and older engines lack Element.getAnimations.
      const own = target.getAnimations?.({ subtree: true }) ?? [];
      return own.concat(...collectShadowRoots(target).map((shadow) => shadow.getAnimations()));
    },
  };
}

function hasClosestMethod(node: unknown): node is Pick<Element, 'closest'> {
  return (
    typeof node === 'object' &&
    node !== null &&
    'closest' in node &&
    typeof (node as { closest: unknown }).closest === 'function'
  );
}

function resolveTargetElement(target: Node): Pick<Element, 'closest'> | null {
  if (hasClosestMethod(target)) {
    return target;
  }
  const parent = target.parentElement;
  if (hasClosestMethod(parent)) {
    return parent;
  }
  return null;
}

function compileIgnoreSelectors(
  root: Element,
  selectors: readonly string[] | undefined,
): readonly string[] {
  if (selectors === undefined || selectors.length === 0 || !hasClosestMethod(root)) {
    return [];
  }
  const valid: string[] = [];
  for (const raw of selectors) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }
    try {
      root.closest(trimmed);
      valid.push(trimmed);
    } catch {
      // Drop invalid user selectors so mutation callbacks never throw.
    }
  }
  return valid;
}

function isIgnoredTarget(target: Node, ignoreSelectors: readonly string[]): boolean {
  const element = resolveTargetElement(target);
  if (element === null) {
    return false;
  }
  if (element.closest(BUILTIN_IGNORE_SELECTOR) !== null) {
    return true;
  }
  for (const selector of ignoreSelectors) {
    if (element.closest(selector) !== null) {
      return true;
    }
  }
  const host = (target.getRootNode?.() as Partial<ShadowRoot> | undefined)?.host;
  return host !== undefined && isIgnoredTarget(host, ignoreSelectors);
}

function areAllNodesIgnored(
  nodes: ArrayLike<Node> | undefined,
  ignoreSelectors: readonly string[],
): boolean {
  if (nodes === undefined || nodes.length === 0) {
    return true;
  }
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node !== undefined && !isIgnoredTarget(node, ignoreSelectors)) {
      return false;
    }
  }
  return true;
}

function isIgnoredChildListMutation(
  record: MutationRecordLike,
  ignoreSelectors: readonly string[],
): boolean {
  const addedCount = record.addedNodes?.length ?? 0;
  const removedCount = record.removedNodes?.length ?? 0;
  if (addedCount === 0 && removedCount === 0) {
    return false;
  }
  return (
    areAllNodesIgnored(record.addedNodes, ignoreSelectors) &&
    areAllNodesIgnored(record.removedNodes, ignoreSelectors)
  );
}

function hasRelevantMutation(
  records: readonly MutationRecordLike[],
  ignoreSelectors: readonly string[],
): boolean {
  for (const record of records) {
    if (isIgnoredTarget(record.target, ignoreSelectors)) {
      continue;
    }
    if (isIgnoredChildListMutation(record, ignoreSelectors)) {
      continue;
    }
    return true;
  }
  return false;
}

// Frozen (rate 0), infinite (endTime Infinity), and scroll-driven (percentage endTime) animations never finish on their own.
function hasRunningAnimation(
  animations: readonly Animation[],
  ignoreSelectors: readonly string[],
): boolean {
  return animations.some((animation) => {
    const effect = animation.effect as KeyframeEffect | null;
    const target = effect?.target;
    return (
      animation.playState === 'running' &&
      animation.playbackRate !== 0 &&
      Number.isFinite(effect?.getComputedTiming().endTime) &&
      !(target && isIgnoredTarget(target, ignoreSelectors))
    );
  });
}

function resolveScheduler(
  root: Element,
  custom: SettleScheduler | undefined,
): SettleScheduler | null {
  if (custom !== undefined) {
    return custom;
  }
  const view = root.ownerDocument?.defaultView ?? null;
  return view !== null ? createBrowserScheduler(view) : null;
}

export function waitForSettle(root: Element, options?: SettleOptions): SettleHandle {
  const scheduler = resolveScheduler(root, options?.scheduler);
  if (scheduler === null) {
    return {
      promise: Promise.resolve('settled'),
      cancel() {},
    };
  }
  const quietMs = Math.max(0, options?.quietMs ?? DEFAULT_QUIET_MS);
  const timeoutMs = Math.max(0, options?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const ignoreSelectors = compileIgnoreSelectors(root, options?.ignore);
  let finishRef: ((result: SettleResult) => void) | null = null;
  const promise = new Promise<SettleResult>((resolve) => {
    let done = false;
    let frameSettled = false;
    let rafId: number | null = null;
    let quietTimerId: number | null = null;
    let timeoutTimerId: number | null = null;
    let observer: MutationObserverHandle | null = null;
    const finish = (result: SettleResult): void => {
      if (done) {
        return;
      }
      done = true;
      if (rafId !== null) {
        scheduler.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (quietTimerId !== null) {
        scheduler.clearTimeout(quietTimerId);
        quietTimerId = null;
      }
      if (timeoutTimerId !== null) {
        scheduler.clearTimeout(timeoutTimerId);
        timeoutTimerId = null;
      }
      if (observer !== null) {
        observer.disconnect();
        observer = null;
      }
      resolve(result);
    };
    // A quiet DOM still paints stale values while finite transitions run, so poll them per frame.
    const settleUnlessAnimating = (): void => {
      quietTimerId = null;
      rafId = null;
      if (hasRunningAnimation(scheduler.getAnimations?.(root) ?? [], ignoreSelectors)) {
        rafId = scheduler.requestAnimationFrame(settleUnlessAnimating);
        return;
      }
      finish('settled');
    };
    const scheduleQuiet = (): void => {
      if (quietTimerId !== null) {
        scheduler.clearTimeout(quietTimerId);
      }
      if (rafId !== null) {
        scheduler.cancelAnimationFrame(rafId);
        rafId = null;
      }
      quietTimerId = scheduler.setTimeout(settleUnlessAnimating, quietMs);
    };
    finishRef = finish;
    observer = scheduler.observe(root, (records) => {
      if (done || !hasRelevantMutation(records, ignoreSelectors)) {
        return;
      }
      if (frameSettled) {
        scheduleQuiet();
      }
    });
    timeoutTimerId = scheduler.setTimeout(() => {
      timeoutTimerId = null;
      finish('timeout');
    }, timeoutMs);
    if (done) {
      return;
    }
    rafId = scheduler.requestAnimationFrame(() => {
      rafId = null;
      if (done) {
        return;
      }
      frameSettled = true;
      scheduleQuiet();
    });
  });
  return {
    promise,
    cancel() {
      finishRef?.('cancelled');
    },
  };
}
