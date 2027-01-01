// Decoupled Webpack HMR adapter coordinating status transitions via public Miga ports.
import type { SettleHandle, SettleOptions } from '../browser/settle';
import type { Diff, DiffOptions, SettleReason, Snapshot } from '../core/types';

export interface WebpackHotLike {
  status?(): string;
  addStatusHandler(handler: (status: string) => void): void;
  removeStatusHandler?(handler: (status: string) => void): void;
  dispose?(listener: () => void): void;
}

export type DetachFn = () => void;

export interface MigaWebpackTarget {
  capture(): Snapshot;
  compare(before: Snapshot, after: Snapshot, options?: DiffOptions): Diff;
  show(diff: Diff): void;
  waitForSettle(options?: SettleOptions): SettleHandle;
}

export interface AttachWebpackOptions {
  readonly quietMs?: number;
  readonly timeoutMs?: number;
  readonly geometryTolerancePx?: number;
  readonly viewportTolerancePx?: number;
  /** Called again with a newer page until the first edit: fonts and images arrive late. */
  readonly onSessionBaseline?: (snapshot: Snapshot) => void;
  readonly onDiff?: (diff: Diff, after?: Snapshot) => void;
  /** An update is being applied; `onDiff` follows once it settles. */
  readonly onUpdate?: (phase: 'started') => void;
}

export function isWebpackHotLike(value: unknown): value is WebpackHotLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'addStatusHandler' in value &&
    typeof (value as { addStatusHandler: unknown }).addStatusHandler === 'function'
  );
}

function buildSettleOptions(options?: AttachWebpackOptions): SettleOptions {
  const settleOptions: { quietMs?: number; timeoutMs?: number } = {};
  if (options?.quietMs !== undefined) {
    settleOptions.quietMs = options.quietMs;
  }
  if (options?.timeoutMs !== undefined) {
    settleOptions.timeoutMs = options.timeoutMs;
  }
  return settleOptions;
}

function buildDiffOptions(settleReason: SettleReason, options?: AttachWebpackOptions): DiffOptions {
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

function isPreApplyStatus(status: string): boolean {
  return status === 'prepare' || status === 'ready' || status === 'dispose';
}

export function attachWebpack(
  miga: MigaWebpackTarget,
  hot: WebpackHotLike,
  options?: AttachWebpackOptions,
): DetachFn {
  const captureSafely = (): Snapshot | null => {
    try {
      return miga.capture();
    } catch {
      return null;
    }
  };

  let active = true;
  let sawApply = false;
  let sessionBaselineSent = false;
  let edited = false;
  let pendingBefore: Snapshot | null = null;
  const emitSessionBaselineIfReady = (snapshot: Snapshot | null): void => {
    if (!(sessionBaselineSent && edited) && snapshot !== null && snapshot.nodes.length > 0) {
      sessionBaselineSent = true;
      options?.onSessionBaseline?.(snapshot);
    }
  };
  let lastKnownBaseline: Snapshot | null = captureSafely();
  emitSessionBaselineIfReady(lastKnownBaseline);
  let activeSettle: SettleHandle | null = null;
  const settleOptions = buildSettleOptions(options);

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

  const onPreApply = (): void => {
    cancelActiveSettle();
    if (pendingBefore === null) {
      const captured = captureSafely();
      if (captured !== null) {
        pendingBefore = captured;
        lastKnownBaseline = captured;
        emitSessionBaselineIfReady(captured);
      }
    }
  };

  const onIdleAfterApply = (): void => {
    cancelActiveSettle();
    const before = pendingBefore ?? lastKnownBaseline;
    if (before === null) {
      return;
    }
    pendingBefore = before;
    const handle = miga.waitForSettle(settleOptions);
    activeSettle = handle;
    void handle.promise.then((result) => {
      if (!active || activeSettle !== handle) {
        return;
      }
      activeSettle = null;
      if (result === 'cancelled') {
        return;
      }
      const resolvedBefore = pendingBefore;
      pendingBefore = null;
      if (resolvedBefore === null) {
        return;
      }
      const after = captureSafely();
      if (after === null) {
        return;
      }
      lastKnownBaseline = after;
      emitDiff(miga.compare(resolvedBefore, after, buildDiffOptions(result, options)), after);
    });
  };

  const onIdle = (): void => {
    if (sawApply) {
      sawApply = false;
      onIdleAfterApply();
    } else if (activeSettle === null) {
      // A no-op check (e.g. polling) must not drop the update that is still settling.
      pendingBefore = null;
    }
  };

  const onFullReload = (): void => {
    cancelActiveSettle();
    sawApply = false;
    const baseline = pendingBefore ?? lastKnownBaseline ?? captureSafely();
    pendingBefore = null;
    lastKnownBaseline = null;
    if (baseline === null) {
      return;
    }
    emitDiff(miga.compare(baseline, baseline, buildDiffOptions('full-reload', options)), baseline);
  };

  const onStatus = (status: string): void => {
    if (!active) {
      return;
    }
    if (isPreApplyStatus(status)) {
      onPreApply();
      return;
    }
    if (status === 'apply') {
      cancelActiveSettle();
      sawApply = true;
      edited = true;
      options?.onUpdate?.('started');
      return;
    }
    if (status === 'abort' || status === 'fail') {
      onFullReload();
      return;
    }
    if (status === 'idle') {
      onIdle();
    }
  };

  // WDS v6 calls hot.apply({ ignoreUnaccepted: true }) and reloads without emitting 'abort'.
  const onBeforeUnload = (): void => {
    if (!active) {
      return;
    }
    if (activeSettle !== null || pendingBefore !== null || sawApply) {
      onFullReload();
    }
  };
  const hostWindow = typeof window !== 'undefined' ? window : null;

  const detach: DetachFn = () => {
    if (!active) {
      return;
    }
    active = false;
    sawApply = false;
    cancelActiveSettle();
    pendingBefore = null;
    lastKnownBaseline = null;
    hot.removeStatusHandler?.(onStatus);
    hostWindow?.removeEventListener('beforeunload', onBeforeUnload);
  };

  hot.addStatusHandler(onStatus);
  hostWindow?.addEventListener('beforeunload', onBeforeUnload);
  hot.dispose?.(detach);
  return detach;
}

export interface WebpackCompilerLike<TCompiler = never> {
  readonly context?: string;
  readonly options?: {
    readonly mode?: string | undefined;
    readonly target?: string | readonly string[] | false | undefined;
  };
  readonly webpack?: {
    readonly EntryPlugin?: new (
      context: string,
      entry: string,
      options?: Record<string, never>,
    ) => { apply(compiler: TCompiler): void };
  };
}

export interface WebpackPluginLike {
  apply<TCompiler extends WebpackCompilerLike<TCompiler>>(compiler: TCompiler): void;
}

export interface MigaWebpackPluginOptions {
  readonly rootSelector?: string;
  readonly ignore?: readonly string[];
  readonly quietMs?: number;
  readonly timeoutMs?: number;
  readonly initialOpen?: boolean;
}

const NON_BROWSER_TARGET_PREFIXES = [
  'node',
  'async-node',
  'electron-main',
  'electron-preload',
  'deno',
  'bun',
] as const;

function isNonBrowserTarget(target: unknown): boolean {
  if (typeof target === 'string') {
    return (
      target === 'webworker' ||
      NON_BROWSER_TARGET_PREFIXES.some((prefix) => target.startsWith(prefix))
    );
  }
  if (Array.isArray(target)) {
    return target.some((item) => isNonBrowserTarget(item));
  }
  return false;
}

function buildPluginBootstrap(
  options: MigaWebpackPluginOptions | undefined,
  framework: 'webpack' | 'next',
): string {
  const config: {
    rootSelector?: string;
    ignore?: readonly string[];
    quietMs?: number;
    timeoutMs?: number;
    initialOpen?: boolean;
  } = {};
  if (options?.rootSelector !== undefined) {
    config.rootSelector = options.rootSelector;
  }
  if (options?.ignore !== undefined) {
    config.ignore = options.ignore;
  }
  if (options?.quietMs !== undefined) {
    config.quietMs = options.quietMs;
  }
  if (options?.timeoutMs !== undefined) {
    config.timeoutMs = options.timeoutMs;
  }
  if (options?.initialOpen !== undefined) {
    config.initialOpen = options.initialOpen;
  }
  const serialized = JSON.stringify(config).replace(/</g, '\\u003c');
  return [
    "import { createDevHook, createMiga } from 'miga-ui';",
    framework === 'next'
      ? "import { attachNext } from 'miga-ui/next';"
      : "import { attachWebpack } from 'miga-ui/webpack';",
    `const cfg = ${serialized};`,
    'const hot = import.meta.webpackHot;',
    'if (hot) {',
    '  let disposed = false;',
    '  let cleanup = null;',
    '  const boot = () => {',
    "    if (disposed || typeof document === 'undefined') return;",
    '    const root = cfg.rootSelector ? document.querySelector(cfg.rootSelector) : document.body;',
    '    const miga = createMiga({ root, ignore: cfg.ignore, initialOpen: cfg.initialOpen });',
    '    const dev = createDevHook(miga);',
    '    globalThis.__MIGA__ = dev.hook;',
    framework === 'next'
      ? '    const detach = attachNext(miga, { root, ignore: cfg.ignore,'
      : '    const detach = attachWebpack(miga, hot, {',
    '      quietMs: cfg.quietMs,',
    '      timeoutMs: cfg.timeoutMs,',
    '      onSessionBaseline: dev.onSessionBaseline,',
    '      onDiff: dev.onDiff,',
    '      onUpdate: dev.onUpdate,',
    '    });',
    '    cleanup = () => {',
    '      detach();',
    '      dev.dispose();',
    '      miga.dispose();',
    '      delete globalThis.__MIGA__;',
    '    };',
    '  };',
    '  const scheduleBoot = () => { queueMicrotask(boot); };',
    "  if (typeof document !== 'undefined') {",
    "    if (document.readyState === 'loading') {",
    "      document.addEventListener('DOMContentLoaded', scheduleBoot, { once: true });",
    '    } else {',
    '      scheduleBoot();',
    '    }',
    '  }',
    '  hot.dispose(() => {',
    '    disposed = true;',
    "    if (typeof document !== 'undefined') {",
    "      document.removeEventListener('DOMContentLoaded', scheduleBoot);",
    '    }',
    '    cleanup?.();',
    '  });',
    '}',
  ].join('\n');
}

/** `framework` is set by `withMiga()`: Next.js applies server component edits without webpack HMR. */
export function migaWebpackPlugin(
  options?: MigaWebpackPluginOptions,
  framework: 'webpack' | 'next' = 'webpack',
): WebpackPluginLike {
  const entryUri = `data:text/javascript;charset=utf-8,${encodeURIComponent(buildPluginBootstrap(options, framework))}`;
  return {
    apply<TCompiler extends WebpackCompilerLike<TCompiler>>(compiler: TCompiler): void {
      if (compiler.options?.mode !== 'development') {
        return;
      }
      if (isNonBrowserTarget(compiler.options.target)) {
        return;
      }
      const EntryPlugin = compiler.webpack?.EntryPlugin;
      if (typeof EntryPlugin !== 'function') {
        return;
      }
      new EntryPlugin(compiler.context ?? '', entryUri, {}).apply(compiler);
    },
  };
}
