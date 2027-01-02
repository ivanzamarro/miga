// Decoupled Next.js adapter supporting both Webpack (withMiga) and Turbopack / App Router (attachNext, startMigaNext).
import type { SettleHandle, SettleOptions } from '../browser/settle';
import { collectShadowRoots } from '../browser/shadow';
import type { Change, Diff, DiffOptions, NodeRecord, SettleReason, Snapshot } from '../core/types';
import { createDevHook, createMiga, type DevUpdatePhase, type MigaDevHook } from '../index';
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
  readonly addedNodes?: Iterable<unknown>;
  readonly removedNodes?: Iterable<unknown>;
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
  /** Called again with a newer page until the first edit: fonts and images arrive late. */
  readonly onSessionBaseline?: (snapshot: Snapshot) => void;
  readonly onDiff?: (diff: Diff, after?: Snapshot) => void;
  readonly onUpdate?: (phase: DevUpdatePhase) => void;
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
  /** Of a shadow root. */
  readonly host?: ElementLike;
  closest?: (selector: string) => unknown;
  getRootNode?: () => unknown;
}

// Miga's overlay and the Next.js dev tools float over the page: none of them is an update.
const OVERLAY_SELECTORS = ['[data-miga-overlay]', 'nextjs-portal', 'next-route-announcer'] as const;
const DEFAULT_IGNORE_SELECTORS = [...OVERLAY_SELECTORS, '[data-miga-ignore]'] as const;
// Same as waitForSettle's defaults.
const DEFAULT_QUIET_MS = 120;
const DEFAULT_TIMEOUT_MS = 1500;
// Any sub-pixel motion during the still check counts as still moving.
const STILL_CHECK: DiffOptions = { geometryTolerancePx: 0 };

function resolveElementLike(target: unknown): ElementLike | null {
  if (typeof target !== 'object' || target === null) {
    return null;
  }
  const candidate = target as ElementLike;
  if (typeof candidate.closest === 'function') {
    return candidate;
  }
  return candidate.parentElement ?? candidate.host ?? null;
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
  const { host = null } = (el.getRootNode?.() ?? {}) as ElementLike;
  return isIgnoredElement(host, selectors);
}

function classifyMutation(
  record: NextMutationRecordLike,
  head: Element | null,
  ignoreSelectors: readonly string[],
): 'head' | 'root' | null {
  const el = resolveElementLike(record.target);
  if (el === null || isIgnoredElement(el, ignoreSelectors)) {
    return null;
  }
  // Mounting an overlay mutates <body>. Other ignored nodes still count: they can push content.
  const nodes = [...(record.addedNodes ?? []), ...(record.removedNodes ?? [])];
  if (
    nodes.length > 0 &&
    nodes.every((node) => isIgnoredElement(resolveElementLike(node), OVERLAY_SELECTORS))
  ) {
    return null;
  }
  if (head !== null && (el === (head as unknown) || el.parentElement === (head as unknown))) {
    // HMR runtimes also add scripts and metadata here, before or after the actual update.
    const isStyle = (node: unknown): boolean =>
      /^(?:STYLE|LINK)$/i.test((node as ElementLike | null)?.tagName ?? '');
    return isStyle(el) || (el === (head as unknown) && nodes.some(isStyle)) ? 'head' : null;
  }
  return 'root';
}

// A new <link> is in the page before its rules are, and the old one stays until then.
function isStylesheetLoading(head: Element | null): boolean {
  const links = head?.querySelectorAll?.<HTMLLinkElement>('link[rel~="stylesheet"]') ?? [];
  return [...links].some((link) => link.sheet === null && !link.disabled);
}

type SettleDone = (before: Snapshot | null, after: Snapshot, reason: SettleReason) => void;

// Pins each geometry or style property that `moving` (held -> later) saw change back to its `before`
// value, so a timeout reports only what came to rest, including edits on nodes that keep moving.
function freezeMoving(
  miga: MigaNextTarget,
  before: Snapshot,
  held: Snapshot,
  moving: readonly Change[],
): Snapshot {
  const prior = new Map(
    miga.compare(before, held, STILL_CHECK).changes.map((c) => [c.after, c.before]),
  );
  const pinned = new Map<NodeRecord, NodeRecord>();
  for (const { before: node, kind, styleDeltas } of moving) {
    const old = node && prior.get(node);
    if (node && old) {
      const current = pinned.get(node) ?? node;
      const styles = { ...current.styles };
      for (const { property } of styleDeltas) {
        // Only a pseudo-element's `content` can be missing, and that means it was not there.
        styles[property] = old.styles[property] ?? 'none';
      }
      const docRect = kind === 'style-changed' ? current.docRect : old.docRect;
      pinned.set(node, { ...current, docRect, styles });
    }
  }
  return { ...held, nodes: held.nodes.map((node) => pinned.get(node) ?? node) };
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

// The images and fonts of the page, without the fonts of the Next.js dev tools.
function listPageAssets(page: Document | null): readonly string[] {
  return [...(page?.images ?? []), ...(page?.fonts ?? [])]
    .map((asset) => ('src' in asset ? asset.src : `${asset.family} ${asset.weight}`))
    .filter((name) => !name.includes('__nextjs'));
}

function shouldEmitDiff(diff: Diff): boolean {
  return diff.changes.length > 0 || !diff.comparable;
}

export function attachNext(miga: MigaNextTarget, options?: AttachNextOptions): DetachFn {
  const captureSafely = (): Snapshot | null => {
    try {
      return miga.capture();
    } catch {
      return null;
    }
  };

  const page = typeof document !== 'undefined' ? document : null;
  const root = options?.root ?? page?.body ?? null;
  const head = options?.head !== undefined ? options.head : (page?.head ?? null);
  const ignoreSelectors = [...DEFAULT_IGNORE_SELECTORS, ...(options?.ignore ?? [])];
  const getRoute = options?.getRoute ?? readBrowserRoute;
  const settleOptions = buildSettleOptions(options);

  let active = true;
  let sessionBaselineSent = false;
  let edited = false;
  let pendingBefore: Snapshot | null = null;
  let lastKnownBaseline: Snapshot | null = captureSafely();
  let lastRoute = getRoute();
  let activeSettle: SettleHandle | null = null;
  let updateStarted = false;
  let burstStartedAtMs = 0;
  let headChurned = false;
  // What kept changing through a whole settle, by mutated node and by selector. It is background: it
  // neither starts an update nor keeps one open. `seen` collects it during the still check.
  let restless: ReadonlySet<unknown> = new Set();
  let seen: Set<unknown> | null = null;

  let watchShadowRoots: () => void = () => {};

  const signal = (phase: DevUpdatePhase): void => {
    if (updateStarted !== (phase === 'started')) {
      updateStarted = phase === 'started';
      options?.onUpdate?.(phase);
    }
  };

  const isOverdue = (): boolean =>
    Date.now() - burstStartedAtMs >= (options?.timeoutMs ?? DEFAULT_TIMEOUT_MS);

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
    updateStarted = false;
    edited = true;
    miga.show(diff);
    options?.onDiff?.(diff, after);
  };

  const startSettle = (settle: SettleOptions, done: SettleDone): void => {
    const handle = miga.waitForSettle(settle);
    activeSettle = handle;
    void handle.promise.then((result) => {
      handleSettleResult(handle, result, done);
    });
  };

  const handleSettleResult = (
    handle: SettleHandle,
    result: Awaited<SettleHandle['promise']>,
    done: SettleDone,
  ): void => {
    if (!active || activeSettle !== handle) {
      return;
    }
    activeSettle = null;
    if (result === 'cancelled') {
      return;
    }
    if (isStylesheetLoading(head) && !isOverdue()) {
      startSettle(settleOptions, done);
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
      watchShadowRoots();
      emitSessionBaselineIfReady(after);
      restless = new Set();
      signal('skipped');
      return;
    }
    emitSessionBaselineIfReady(after);
    done(resolvedBefore, after, result);
  };

  const reportDiff = (
    before: Snapshot | null,
    after: Snapshot,
    reason: SettleReason,
    stillMoving = false,
  ): void => {
    lastKnownBaseline = after;
    watchShadowRoots();
    if (before === null || before.nodes.length === 0) {
      signal('skipped');
      return;
    }
    const diff = miga.compare(before, after, buildDiffOptions(reason, options));
    if (shouldEmitDiff(diff)) {
      emitDiff(diff, after);
    } else if (!stillMoving) {
      signal('unchanged');
    }
  };

  const reportOrCheckStill: SettleDone = (before, after, reason) => {
    // With something restless on the page, a quiet window can also be a stalled frame: look twice.
    if (before === null || (reason !== 'timeout' && !headChurned && restless.size === 0)) {
      reportDiff(before, after, reason);
      return;
    }
    // Still mutating (e.g. a JS animation): look again one quiet window later and report only what held still.
    pendingBefore = before;
    const mutated = new Set<unknown>();
    seen = mutated;
    startSettle(
      { ...settleOptions, timeoutMs: options?.quietMs ?? DEFAULT_QUIET_MS },
      (_, later) => {
        const moving = miga.compare(after, later, STILL_CHECK).changes;
        const changing = new Set([...mutated, ...moving.map((change) => change.selector)]);
        // CSS transitions move without mutating, and they do end.
        const endsAlone = mutated.size === 0;
        const isBackground = !endsAlone && [...changing].every((item) => restless.has(item));
        const stillMoving = moving.length > 0 && !isBackground;
        const atRest = isBackground || changing.size === 0;
        restless = endsAlone ? new Set() : changing;
        seen = null;
        const held = freezeMoving(miga, before, after, moving);
        reportDiff(before, held, atRest ? 'settled' : 'timeout', stillMoving);
        // A CSS transition ends without mutations, so keep settling until what moved comes to rest.
        if (stillMoving) {
          signal('started');
          scheduleSettle();
        }
      },
    );
  };

  const scheduleSettle = (): void => {
    if (!active) {
      return;
    }
    cancelActiveSettle();
    seen = null;
    headChurned = false;
    if (pendingBefore === null) {
      burstStartedAtMs = Date.now();
      pendingBefore = lastKnownBaseline ?? captureSafely();
      emitSessionBaselineIfReady(pendingBefore);
    }
    startSettle(settleOptions, reportOrCheckStill);
  };

  const readMutations = (
    records: readonly NextMutationRecordLike[],
  ): ReadonlySet<'head' | 'root'> => {
    const places = new Set<'head' | 'root'>();
    for (const record of records) {
      const place = classifyMutation(record, head, ignoreSelectors);
      if (place !== null) {
        places.add(place);
        seen?.add(record.target);
        if (!restless.has(record.target)) {
          signal('started');
        }
      }
    }
    return places;
  };

  const onMutations = (records: readonly NextMutationRecordLike[]): void => {
    const places = active ? readMutations(records) : new Set<string>();
    if (places.size === 0) {
      return;
    }
    // A running settle already watches the root (restarting it on every batch starved its timeout),
    // but not <head>, so a stylesheet change restarts it, unless they never stop coming.
    if (activeSettle === null || (places.has('head') && !isOverdue())) {
      scheduleSettle();
    } else {
      headChurned ||= places.has('head');
    }
  };

  const observer = options?.createObserver
    ? options.createObserver(onMutations)
    : createDefaultObserver(onMutations);
  // characterData: React rewrites the text node in place when a label changes.
  const watched = { childList: true, subtree: true, characterData: true, attributes: true };
  if (observer !== null && root !== null) {
    observer.observe(root, watched);
    if (head !== null && head !== root) {
      observer.observe(head, watched);
    }
  }
  // An observer stops at each shadow root. Watching one twice changes nothing.
  watchShadowRoots = (): void => {
    for (const shadow of root === null ? [] : collectShadowRoots(root)) {
      observer?.observe(shadow, watched);
    }
  };
  watchShadowRoots();

  // The page's own fonts and images can arrive after the first capture, and they move it without a
  // mutation. One that was not there at first is part of an edit, so then the page is left alone.
  const ownAssets = new Set(listPageAssets(page));
  const onPageLoaded = (): void => {
    if (!active || activeSettle !== null || !listPageAssets(page).every((a) => ownAssets.has(a))) {
      return;
    }
    const captured = captureSafely();
    if (captured?.nodes.length) {
      lastKnownBaseline = captured;
      sessionBaselineSent &&= edited;
      emitSessionBaselineIfReady(captured);
    }
  };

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
  hostWindow?.addEventListener('load', onPageLoaded);
  void page?.fonts?.ready.then(onPageLoaded);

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
    hostWindow?.removeEventListener('load', onPageLoaded);
  };
}

/** An object: not the function or the promise that Next.js takes too. */
type ConfigObject = object & { readonly call?: never; readonly then?: never };

export function withMiga<TConfig extends ConfigObject = NextConfigLike & ConfigObject>(
  nextConfig?: TConfig,
  options?: MigaWebpackPluginOptions,
): TConfig {
  const base = (nextConfig ?? {}) as TConfig & NextConfigLike;
  // Next.js sets this before it reads the config. Its production build uses Turbopack, which stops on
  // a config with a `webpack` function, and ours would have nothing to do there.
  if (process.env.NODE_ENV === 'production') {
    return base;
  }
  const userWebpack = base.webpack;
  const plugin = migaWebpackPlugin(options, 'next');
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
    onUpdate: (phase: DevUpdatePhase) => void;
  } = {
    root,
    onSessionBaseline: dev.onSessionBaseline,
    onDiff: dev.onDiff,
    onUpdate: dev.onUpdate,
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
