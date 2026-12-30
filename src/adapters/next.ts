// Decoupled Next.js adapter supporting both Webpack (withMiga) and Turbopack / App Router (attachNext, startMigaNext).
import type { SettleHandle, SettleOptions } from '../browser/settle';
import type { Diff, DiffOptions, SettleReason, Snapshot } from '../core/types';
import { createDevHook, createMiga, type MigaDevHook } from '../index';
import {
  type DetachFn,
  type MigaWebpackPluginOptions,
  migaWebpackPlugin,
  type WebpackPluginLike,
} from './webpack';

export type { DetachFn };

export interface MigaNextTarget {
  capture(): Snapshot;
  compare(before: Snapshot, after: Snapshot, options?: DiffOptions): Diff;
  show(diff: Diff): void;
  waitForSettle(options?: SettleOptions): SettleHandle;
}

export interface NextMutationRecordLike {
  readonly target: unknown;
}

export interface NextMutationObserverLike {
  observe(target: unknown, options: MutationObserverInit): void;
  disconnect(): void;
}

export type NextMutationObserverFactory = (
  callback: (records: readonly NextMutationRecordLike[]) => void,
) => NextMutationObserverLike;

export interface AttachNextOptions {
  readonly root?: Element | null;
  readonly head?: Element | null;
  readonly ignore?: readonly string[];
  readonly quietMs?: number;
  readonly timeoutMs?: number;
  readonly geometryTolerancePx?: number;
  readonly viewportTolerancePx?: number;
  readonly createObserver?: NextMutationObserverFactory;
  readonly getRoute?: () => string;
  readonly onSessionBaseline?: (snapshot: Snapshot) => void;
  readonly onDiff?: (diff: Diff, after?: Snapshot) => void;
}

export interface StartMigaNextOptions {
  readonly enabled?: boolean;
  readonly rootSelector?: string;
  readonly ignore?: readonly string[];
  readonly quietMs?: number;
  readonly timeoutMs?: number;
  readonly initialOpen?: boolean;
}

export interface NextWebpackConfigLike {
  plugins?: WebpackPluginLike[];
  [key: string]: unknown;
}

export interface NextWebpackContextLike {
  readonly dev: boolean;
  readonly isServer: boolean;
  readonly [key: string]: unknown;
}

export interface NextConfigLike {
  webpack?: (
    config: NextWebpackConfigLike,
    context: NextWebpackContextLike,
  ) => NextWebpackConfigLike;
  [key: string]: unknown;
}

interface ElementLike {
  readonly tagName?: string;
  readonly parentElement?: ElementLike | null;
  closest?: (selector: string) => unknown;
}

const DEFAULT_IGNORE_SELECTORS = ['[data-miga-overlay]', '[data-miga-ignore]'] as const;

function resolveElementLike(target: unknown): ElementLike | null {
  if (typeof target !== 'object' || target === null) {
    return null;
  }
  const candidate = target as ElementLike;
  if (typeof candidate.closest === 'function') {
    return candidate;
  }
  return candidate.parentElement ?? null;
}

function isIgnoredElement(el: ElementLike | null, selectors: readonly string[]): boolean {
  if (el === null || typeof el.closest !== 'function') {
    return false;
  }
  for (const selector of selectors) {
    try {
      if (el.closest(selector) !== null) {
        return true;
      }
    } catch {
      // Ignore malformed custom selectors safely.
    }
  }
  return false;
}

function isRelevantMutation(
  record: NextMutationRecordLike,
  head: Element | null,
  ignoreSelectors: readonly string[],
): boolean {
  const el = resolveElementLike(record.target);
  if (el === null || isIgnoredElement(el, ignoreSelectors)) {
    return false;
  }
  if (head !== null && (el === (head as unknown) || el.parentElement === (head as unknown))) {
    const tag = el.tagName?.toUpperCase() ?? '';
    return tag === 'HEAD' || tag === 'STYLE' || tag === 'LINK';
  }
  return true;
}

function buildSettleOptions(options?: AttachNextOptions): SettleOptions {
  const settleOptions: { quietMs?: number; timeoutMs?: number; ignore?: readonly string[] } = {};
  if (options?.quietMs !== undefined) {
    settleOptions.quietMs = options.quietMs;
  }
  if (options?.timeoutMs !== undefined) {
    settleOptions.timeoutMs = options.timeoutMs;
  }
  if (options?.ignore !== undefined) {
    settleOptions.ignore = options.ignore;
  }
  return settleOptions;
}

function buildDiffOptions(settleReason: SettleReason, options?: AttachNextOptions): DiffOptions {
  const diffOptions: {
    settleReason: SettleReason;
    geometryTolerancePx?: number;
    viewportTolerancePx?: number;
  } = { settleReason };
  if (options?.geometryTolerancePx !== undefined) {
    diffOptions.geometryTolerancePx = options.geometryTolerancePx;
  }
  if (options?.viewportTolerancePx !== undefined) {
    diffOptions.viewportTolerancePx = options.viewportTolerancePx;
  }
  return diffOptions;
}

function readBrowserRoute(): string {
  if (typeof window === 'undefined' || typeof window.location === 'undefined') {
    return '';
  }
  return `${window.location.pathname}${window.location.search}`;
}

function createDefaultObserver(
  callback: (records: readonly NextMutationRecordLike[]) => void,
): NextMutationObserverLike | null {
  if (typeof MutationObserver === 'undefined') {
    return null;
  }
  const observer = new MutationObserver((records) => {
    callback(records);
  });
  return {
    observe(target: unknown, opts: MutationObserverInit): void {
      observer.observe(target as Node, opts);
    },
    disconnect(): void {
      observer.disconnect();
    },
  };
}

function shouldEmitDiff(diff: Diff): boolean {
  return diff.changes.length > 0 || diff.settleReason === 'timeout' || !diff.comparable;
}

export function attachNext(miga: MigaNextTarget, options?: AttachNextOptions): DetachFn {
  const captureSafely = (): Snapshot | null => {
    try {
      return miga.capture();
    } catch {
      return null;
    }
  };

  const root = options?.root ?? (typeof document !== 'undefined' ? document.body : null);
  const head =
    options?.head !== undefined
      ? options.head
      : typeof document !== 'undefined'
        ? document.head
        : null;
  const ignoreSelectors = [...DEFAULT_IGNORE_SELECTORS, ...(options?.ignore ?? [])];
  const getRoute = options?.getRoute ?? readBrowserRoute;
  const settleOptions = buildSettleOptions(options);

  let active = true;
  let sessionBaselineSent = false;
  let pendingBefore: Snapshot | null = null;
  let lastKnownBaseline: Snapshot | null = captureSafely();
  let lastRoute = getRoute();
  let activeSettle: SettleHandle | null = null;

  const emitSessionBaselineIfReady = (snapshot: Snapshot | null): void => {
    if (!sessionBaselineSent && snapshot !== null && snapshot.nodes.length > 0) {
      sessionBaselineSent = true;
      options?.onSessionBaseline?.(snapshot);
    }
  };
  emitSessionBaselineIfReady(lastKnownBaseline);

  const cancelActiveSettle = (): void => {
    if (activeSettle !== null) {
      const handle = activeSettle;
      activeSettle = null;
      handle.cancel();
    }
  };

  const emitDiff = (diff: Diff, after?: Snapshot): void => {
    miga.show(diff);
    options?.onDiff?.(diff, after);
  };

  const handleSettleResult = (
    handle: SettleHandle,
    result: Awaited<SettleHandle['promise']>,
  ): void => {
    if (!active || activeSettle !== handle) {
      return;
    }
    activeSettle = null;
    if (result === 'cancelled') {
      return;
    }
    const resolvedBefore = pendingBefore;
    pendingBefore = null;
    const after = captureSafely();
    if (after === null) {
      return;
    }
    const currentRoute = getRoute();
    if (currentRoute !== lastRoute) {
      lastRoute = currentRoute;
      lastKnownBaseline = after;
      emitSessionBaselineIfReady(after);
      return;
    }
    emitSessionBaselineIfReady(after);
    lastKnownBaseline = after;
    if (resolvedBefore === null || resolvedBefore.nodes.length === 0) {
      return;
    }
    const diff = miga.compare(resolvedBefore, after, buildDiffOptions(result, options));
    if (shouldEmitDiff(diff)) {
      emitDiff(diff, after);
    }
  };

  const scheduleSettle = (): void => {
    if (!active) {
      return;
    }
    cancelActiveSettle();
    if (pendingBefore === null) {
      pendingBefore = lastKnownBaseline ?? captureSafely();
      emitSessionBaselineIfReady(pendingBefore);
    }
    const handle = miga.waitForSettle(settleOptions);
    activeSettle = handle;
    void handle.promise.then((result) => {
      handleSettleResult(handle, result);
    });
  };

  const onMutations = (records: readonly NextMutationRecordLike[]): void => {
    if (!active) {
      return;
    }
    for (const record of records) {
      if (isRelevantMutation(record, head, ignoreSelectors)) {
        scheduleSettle();
        return;
      }
    }
  };

  const observer = options?.createObserver
    ? options.createObserver(onMutations)
    : createDefaultObserver(onMutations);
  if (observer !== null && root !== null) {
    observer.observe(root, { childList: true, subtree: true, attributes: true });
    if (head !== null && head !== root) {
      observer.observe(head, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      });
    }
  }

  const onBeforeUnload = (): void => {
    if (!active || (activeSettle === null && pendingBefore === null)) {
      return;
    }
    cancelActiveSettle();
    const baseline = pendingBefore ?? lastKnownBaseline ?? captureSafely();
    pendingBefore = null;
    lastKnownBaseline = null;
    if (baseline !== null) {
      emitDiff(
        miga.compare(baseline, baseline, buildDiffOptions('full-reload', options)),
        baseline,
      );
    }
  };

  const hostWindow = typeof window !== 'undefined' ? window : null;
  hostWindow?.addEventListener('beforeunload', onBeforeUnload);

  return () => {
    if (!active) {
      return;
    }
    active = false;
    cancelActiveSettle();
    observer?.disconnect();
    pendingBefore = null;
    lastKnownBaseline = null;
    hostWindow?.removeEventListener('beforeunload', onBeforeUnload);
  };
}

export type NextConfigWithMiga<TConfig extends NextConfigLike> = Omit<TConfig, 'webpack'> & {
  webpack: (
    config: NextWebpackConfigLike,
    context: NextWebpackContextLike,
  ) => NextWebpackConfigLike;
};

export function withMiga<TConfig extends NextConfigLike = NextConfigLike>(
  nextConfig?: TConfig,
  options?: MigaWebpackPluginOptions,
): NextConfigWithMiga<TConfig> {
  const base = (nextConfig ?? {}) as TConfig;
  const userWebpack = base.webpack;
  const plugin = migaWebpackPlugin(options);
  return {
    ...base,
    webpack(config: NextWebpackConfigLike, context: NextWebpackContextLike): NextWebpackConfigLike {
      const next = typeof userWebpack === 'function' ? userWebpack(config, context) : config;
      if (context.dev && !context.isServer) {
        if (!Array.isArray(next.plugins)) {
          next.plugins = [];
        }
        next.plugins.push(plugin);
      }
      return next;
    },
  };
}

const GLOBAL_HOOK_KEY = '__MIGA__';

interface GlobalWithMiga {
  [GLOBAL_HOOK_KEY]?: Readonly<MigaDevHook>;
}

export function startMigaNext(options?: StartMigaNextOptions): DetachFn {
  if (options?.enabled === false || typeof document === 'undefined') {
    return () => {};
  }
  const host = globalThis as GlobalWithMiga;
  if (host[GLOBAL_HOOK_KEY] !== undefined) {
    return () => {};
  }
  const root = options?.rootSelector ? document.querySelector(options.rootSelector) : document.body;
  if (root === null) {
    return () => {};
  }
  const migaOptions: {
    root: Element;
    ignore?: readonly string[];
    initialOpen?: boolean;
  } = { root };
  if (options?.ignore !== undefined) {
    migaOptions.ignore = options.ignore;
  }
  if (options?.initialOpen !== undefined) {
    migaOptions.initialOpen = options.initialOpen;
  }
  const miga = createMiga(migaOptions);
  const dev = createDevHook(miga);
  host[GLOBAL_HOOK_KEY] = dev.hook;
  const attachOptions: {
    root: Element;
    ignore?: readonly string[];
    quietMs?: number;
    timeoutMs?: number;
    onSessionBaseline: (snapshot: Snapshot) => void;
    onDiff: (diff: Diff, after?: Snapshot) => void;
  } = {
    root,
    onSessionBaseline: dev.onSessionBaseline,
    onDiff: dev.onDiff,
  };
  if (options?.ignore !== undefined) {
    attachOptions.ignore = options.ignore;
  }
  if (options?.quietMs !== undefined) {
    attachOptions.quietMs = options.quietMs;
  }
  if (options?.timeoutMs !== undefined) {
    attachOptions.timeoutMs = options.timeoutMs;
  }
  const detach = attachNext(miga, attachOptions);
  let stopped = false;
  return () => {
    if (stopped) {
      return;
    }
    stopped = true;
    detach();
    dev.dispose();
    miga.dispose();
    if (host[GLOBAL_HOOK_KEY] === dev.hook) {
      delete host[GLOBAL_HOOK_KEY];
    }
  };
}
