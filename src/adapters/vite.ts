// Decoupled Vite HMR adapter coordinating before/after/full-reload updates via public Miga ports.
import type { SettleHandle, SettleOptions } from '../browser/settle';
import type { Diff, DiffOptions, SettleReason, Snapshot } from '../core/types';

export interface ViteHotLike {
  on(event: string, listener: () => void): void;
  off?(event: string, listener: () => void): void;
  dispose?(listener: () => void): void;
}

export type DetachFn = () => void;

export interface MigaViteTarget {
  capture(): Snapshot;
  compare(before: Snapshot, after: Snapshot, options?: DiffOptions): Diff;
  show(diff: Diff): void;
  waitForSettle(options?: SettleOptions): SettleHandle;
}

export interface AttachViteOptions {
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

export function isViteHotLike(value: unknown): value is ViteHotLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'on' in value &&
    typeof (value as { on: unknown }).on === 'function'
  );
}

function buildSettleOptions(options?: AttachViteOptions): SettleOptions {
  const settleOptions: { quietMs?: number; timeoutMs?: number } = {};
  if (options?.quietMs !== undefined) {
    settleOptions.quietMs = options.quietMs;
  }
  if (options?.timeoutMs !== undefined) {
    settleOptions.timeoutMs = options.timeoutMs;
  }
  return settleOptions;
}

function buildDiffOptions(settleReason: SettleReason, options?: AttachViteOptions): DiffOptions {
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

export function attachVite(
  miga: MigaViteTarget,
  hot: ViteHotLike,
  options?: AttachViteOptions,
): DetachFn {
  const captureSafely = (): Snapshot | null => {
    try {
      return miga.capture();
    } catch {
      return null;
    }
  };

  let active = true;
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

  const onBeforeUpdate = (): void => {
    if (!active) {
      return;
    }
    options?.onUpdate?.('started');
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

  const onAfterUpdate = (): void => {
    if (!active) {
      return;
    }
    edited = true;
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

  const onBeforeFullReload = (): void => {
    if (!active) {
      return;
    }
    cancelActiveSettle();
    const baseline = pendingBefore ?? lastKnownBaseline ?? captureSafely();
    pendingBefore = null;
    lastKnownBaseline = null;
    if (baseline === null) {
      return;
    }
    emitDiff(miga.compare(baseline, baseline, buildDiffOptions('full-reload', options)), baseline);
  };

  const detach: DetachFn = () => {
    if (!active) {
      return;
    }
    active = false;
    cancelActiveSettle();
    pendingBefore = null;
    lastKnownBaseline = null;
    hot.off?.('vite:beforeUpdate', onBeforeUpdate);
    hot.off?.('vite:afterUpdate', onAfterUpdate);
    hot.off?.('vite:beforeFullReload', onBeforeFullReload);
  };

  hot.on('vite:beforeUpdate', onBeforeUpdate);
  hot.on('vite:afterUpdate', onAfterUpdate);
  hot.on('vite:beforeFullReload', onBeforeFullReload);
  hot.dispose?.(detach);
  return detach;
}

export interface ViteHtmlTagDescriptor {
  tag: 'script';
  attrs?: Record<string, string | boolean | undefined>;
  children?: string;
  injectTo?: 'head' | 'body' | 'head-prepend' | 'body-prepend';
}

export interface VitePluginLike {
  name: string;
  apply: 'serve';
  configResolved?(config: { readonly base?: string }): void;
  resolveId(id: string): string | undefined;
  load(id: string): string | undefined;
  transformIndexHtml(): ViteHtmlTagDescriptor[];
}

const VIRTUAL_BOOTSTRAP_URL = '/@miga/bootstrap';
const VIRTUAL_BOOTSTRAP_ID = '\0miga:bootstrap';

export interface MigaVitePluginOptions {
  readonly rootSelector?: string;
  readonly ignore?: readonly string[];
  readonly quietMs?: number;
  readonly timeoutMs?: number;
  readonly initialOpen?: boolean;
}

function buildPluginBootstrap(options?: MigaVitePluginOptions): string {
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
    "import { attachVite } from 'miga-ui/vite';",
    `const cfg = ${serialized};`,
    'const root = cfg.rootSelector ? document.querySelector(cfg.rootSelector) : document.body;',
    'const miga = createMiga({ root, ignore: cfg.ignore, initialOpen: cfg.initialOpen });',
    'if (import.meta.hot) {',
    '  const dev = createDevHook(miga);',
    '  globalThis.__MIGA__ = dev.hook;',
    '  const detach = attachVite(miga, import.meta.hot, {',
    '    quietMs: cfg.quietMs,',
    '    timeoutMs: cfg.timeoutMs,',
    '    onSessionBaseline: dev.onSessionBaseline,',
    '    onDiff: dev.onDiff,',
    '    onUpdate: dev.onUpdate,',
    '  });',
    '  import.meta.hot.dispose(() => {',
    '    detach();',
    '    dev.dispose();',
    '    miga.dispose();',
    '    delete globalThis.__MIGA__;',
    '  });',
    '}',
  ].join('\n');
}

function normalizeBase(base: string | undefined): string {
  if (base === undefined || base.length === 0 || base === './' || base === '.') {
    return '/';
  }
  const leading = base.startsWith('/') ? base : `/${base}`;
  return leading.endsWith('/') ? leading : `${leading}/`;
}

export function migaVitePlugin(options?: MigaVitePluginOptions): VitePluginLike {
  const bootstrap = buildPluginBootstrap(options);
  let resolvedBase = '/';
  return {
    name: 'miga-ui',
    apply: 'serve',
    configResolved(config: { readonly base?: string }): void {
      resolvedBase = normalizeBase(config.base);
    },
    resolveId(id: string): string | undefined {
      return id === VIRTUAL_BOOTSTRAP_URL ? VIRTUAL_BOOTSTRAP_ID : undefined;
    },
    load(id: string): string | undefined {
      return id === VIRTUAL_BOOTSTRAP_ID ? bootstrap : undefined;
    },
    transformIndexHtml(): ViteHtmlTagDescriptor[] {
      return [
        {
          tag: 'script',
          attrs: { type: 'module', src: `${resolvedBase}${VIRTUAL_BOOTSTRAP_URL.slice(1)}` },
          injectTo: 'body',
        },
      ];
    },
  };
}
