// Public Miga API combining snapshot capture, pure diffing, edit history, overlay, and exporters.
import {
  type CaptureOptions,
  captureSnapshot,
  createNodeRefTracker,
  type NodeRefTracker,
} from './browser/capture';
import {
  type MutationObserverHandle,
  type MutationRecordLike,
  type SettleHandle,
  type SettleOptions,
  type SettleResult,
  type SettleScheduler,
  waitForSettle as waitForDomSettle,
} from './browser/settle';
import { compareSnapshots } from './core/diff';
import {
  type AgentPromptOptions,
  exportAgentPrompt as buildAgentPrompt,
  exportJsonReport,
  exportTextSummary,
} from './core/export';
import {
  type ElementDiffGroup,
  type GroupDiffOptions,
  type GroupedDiff,
  groupDiffForReview,
  type UniformShiftCluster,
} from './core/group';
import {
  clearHistoryBaseline,
  createEditHistory,
  type EditHistoryEntry,
  type EditHistoryState,
  getCurrentHistoryEntry,
  isViewingLatestStep,
  pinHistoryBaseline,
  pushEditHistory,
  stepEditHistory,
} from './core/history';
import type {
  Change,
  ChangeKind,
  Diff,
  DiffOptions,
  DiffSummary,
  ExportChange,
  ExportReport,
  IncomparableReason,
  MatchConfidence,
  NodeRecord,
  Rect,
  SettleReason,
  Snapshot,
  StyleDelta,
  StyleSnapshot,
  TruncationReason,
  TruncationReport,
  ViewportMeta,
  WhitelistedStyleProp,
} from './core/types';
import { SCHEMA_VERSION, WHITELISTED_STYLE_PROPS } from './core/types';
import {
  mountOverlay,
  type OverlayController,
  type OverlayHistoryCallbacks,
  type OverlayOptions,
  type OverlayShowMeta,
} from './overlay/mount';
import type { PanelHistoryState } from './overlay/panel';
import { DEFAULT_OVERLAY_THEME, type OverlayTheme } from './overlay/styles';

export type {
  AgentPromptOptions,
  CaptureOptions,
  Change,
  ChangeKind,
  Diff,
  DiffOptions,
  DiffSummary,
  EditHistoryEntry,
  EditHistoryState,
  ElementDiffGroup,
  ExportChange,
  ExportReport,
  GroupDiffOptions,
  GroupedDiff,
  IncomparableReason,
  MatchConfidence,
  MutationObserverHandle,
  MutationRecordLike,
  NodeRecord,
  NodeRefTracker,
  OverlayController,
  OverlayHistoryCallbacks,
  OverlayOptions,
  OverlayShowMeta,
  OverlayTheme,
  PanelHistoryState,
  Rect,
  SettleHandle,
  SettleOptions,
  SettleReason,
  SettleResult,
  SettleScheduler,
  Snapshot,
  StyleDelta,
  StyleSnapshot,
  TruncationReason,
  TruncationReport,
  UniformShiftCluster,
  ViewportMeta,
  WhitelistedStyleProp,
};

export {
  buildAgentPrompt as exportAgentPrompt,
  clearHistoryBaseline,
  compareSnapshots,
  createEditHistory,
  DEFAULT_OVERLAY_THEME,
  exportJsonReport,
  exportTextSummary,
  getCurrentHistoryEntry,
  groupDiffForReview,
  isViewingLatestStep,
  pinHistoryBaseline,
  pushEditHistory,
  SCHEMA_VERSION,
  stepEditHistory,
  WHITELISTED_STYLE_PROPS,
};

export interface MigaOptions {
  readonly root?: Element | null;
  readonly ignore?: readonly string[];
  readonly geometryTolerancePx?: number;
  readonly viewportTolerancePx?: number;
  readonly maxNodes?: number;
  readonly maxDepth?: number;
  readonly maxStringLength?: number;
  readonly maxTimeMs?: number;
  readonly maxHistory?: number;
  readonly theme?: OverlayTheme;
  readonly container?: HTMLElement;
  readonly initialOpen?: boolean;
}

export interface MigaInstance {
  capture(): Snapshot;
  compare(before: Snapshot, after: Snapshot, options?: DiffOptions): Diff;
  show(diff: Diff): void;
  hide(): void;
  toggle(): void;
  export(diff: Diff): ExportReport;
  exportText(diff: Diff): string;
  exportAgentPrompt(diff: Diff, options?: AgentPromptOptions): string;
  pinBaseline(snapshot?: Snapshot): void;
  clearBaseline(): void;
  getHistory(): EditHistoryState;
  waitForSettle(options?: SettleOptions): SettleHandle;
  dispose(): void;
}

export type DevReferenceOrigin = 'latest-hmr' | 'pinned-baseline' | 'session-start';

export type DevNavigationType = 'navigate' | 'reload' | 'back_forward' | 'prerender' | 'unknown';

export interface DevReferenceStatus {
  readonly available: boolean;
  readonly origin: DevReferenceOrigin;
  readonly comparable: boolean;
  readonly settleReason: SettleReason | null;
  readonly incomparableReason: IncomparableReason | null;
  readonly truncated: boolean;
}

// An update is an HMR tick, or a settled burst of DOM and stylesheet changes in the Next.js adapter.
export interface DevUpdateStatus {
  /** An update is still settling, so every report describes an older one. */
  readonly pending: boolean;
  /** Updates settled since this session started, whether or not anything visible changed. */
  readonly count: number;
  /** Which update `latest` describes. Below `count`, later ones changed nothing Miga tracks. */
  readonly latestFrom: number;
  /** Milliseconds since the last update settled, or null before the first one. */
  readonly ageMs: number | null;
}

/** `unchanged`: settled without a diff. `skipped`: dropped, for example by a route change. */
export type DevUpdatePhase = 'started' | 'unchanged' | 'skipped';

export interface MigaDevStatus {
  readonly sessionId: string;
  readonly navigationType: DevNavigationType;
  readonly historyCount: number;
  readonly hasSessionBaseline: boolean;
  readonly hasPinnedBaseline: boolean;
  readonly continuityBroken: boolean;
  readonly update: DevUpdateStatus;
  readonly latest: DevReferenceStatus;
  readonly baseline: DevReferenceStatus;
  readonly cumulative: DevReferenceStatus;
}

export interface MigaDevHook {
  readonly getLastReport: () => ExportReport | null;
  readonly getLastPrompt: () => string | null;
  readonly getBaselineReport: () => ExportReport | null;
  readonly getBaselinePrompt: () => string | null;
  readonly getCumulativeReport: () => ExportReport | null;
  readonly getCumulativePrompt: () => string | null;
  readonly getStatus: () => MigaDevStatus;
}

export interface MigaDevHookController {
  readonly hook: Readonly<MigaDevHook>;
  onSessionBaseline(snapshot: Snapshot): void;
  onDiff(diff: Diff, after?: Snapshot): void;
  onUpdate(phase: DevUpdatePhase): void;
  dispose(): void;
}

interface SnapshotPair {
  readonly before: Snapshot;
  readonly after: Snapshot;
}

function resolveRoot(options?: MigaOptions): Element | null {
  return options?.root ?? (typeof document !== 'undefined' ? document.body : null);
}

function omitUndefined<T extends Record<string, unknown>>(source: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as Partial<T>;
}

function buildCaptureOptions(
  nodeRefTracker: NodeRefTracker,
  options?: MigaOptions,
): CaptureOptions {
  return {
    nodeRefTracker,
    ...omitUndefined({
      maxNodes: options?.maxNodes,
      maxDepth: options?.maxDepth,
      maxStringLength: options?.maxStringLength,
      maxTimeMs: options?.maxTimeMs,
      ignore: options?.ignore,
    }),
  } as CaptureOptions;
}

function buildDiffOptions(defaults?: MigaOptions, overrides?: DiffOptions): DiffOptions {
  return omitUndefined({
    geometryTolerancePx: overrides?.geometryTolerancePx ?? defaults?.geometryTolerancePx,
    viewportTolerancePx: overrides?.viewportTolerancePx ?? defaults?.viewportTolerancePx,
    settleReason: overrides?.settleReason,
  }) as DiffOptions;
}

function buildOverlayOptions(
  options: MigaOptions | undefined,
  historyCallbacks: OverlayHistoryCallbacks,
): OverlayOptions {
  return {
    ...omitUndefined({
      theme: options?.theme,
      container: options?.container,
      initialOpen: options?.initialOpen,
    }),
    historyCallbacks,
  } as OverlayOptions;
}

function mergeIgnoreSelectors(
  base?: readonly string[],
  extra?: readonly string[],
): readonly string[] | undefined {
  if (base !== undefined && extra !== undefined) {
    return [...base, ...extra];
  }
  return extra ?? base;
}

function buildSettleOptions(defaults?: MigaOptions, overrides?: SettleOptions): SettleOptions {
  return omitUndefined({
    quietMs: overrides?.quietMs,
    timeoutMs: overrides?.timeoutMs,
    ignore: mergeIgnoreSelectors(defaults?.ignore, overrides?.ignore),
    scheduler: overrides?.scheduler,
  }) as SettleOptions;
}

function toPanelHistoryState(
  state: EditHistoryState,
  comparingToBaseline: boolean,
): PanelHistoryState | null {
  if (state.entries.length === 0) {
    return null;
  }
  const entry = getCurrentHistoryEntry(state);
  const baselineActive = comparingToBaseline && state.pinnedBaseline !== null;
  return {
    count: state.entries.length,
    currentIndex: state.cursor,
    currentStepNumber: entry?.stepNumber ?? state.cursor + 1,
    isHistorical: !baselineActive && !isViewingLatestStep(state),
    hasPinnedBaseline: state.pinnedBaseline !== null,
    comparingToBaseline: baselineActive,
  };
}

export function createMiga(options?: MigaOptions): MigaInstance {
  const nodeRefTracker = createNodeRefTracker();
  const activeSettles = new Set<SettleHandle>();
  const diffPairs = new WeakMap<Diff, SnapshotPair>();
  let brokenSnapshots = new WeakSet<Snapshot>();
  let history = createEditHistory(options?.maxHistory ?? 10);
  let comparingToBaseline = false;
  let overlay: OverlayController | null = null;
  let disposed = false;

  const markReloadSnapshots = (): void => {
    if (history.pinnedBaseline !== null) {
      brokenSnapshots.add(history.pinnedBaseline);
    }
    for (const entry of history.entries) {
      brokenSnapshots.add(entry.before);
      brokenSnapshots.add(entry.after);
    }
  };

  const resolveBaselineSettleReason = (latest: EditHistoryEntry): SettleReason => {
    if (history.pinnedBaseline !== null && brokenSnapshots.has(history.pinnedBaseline)) {
      return 'full-reload';
    }
    return latest.diff.settleReason;
  };

  const showHistoryView = (): void => {
    if (disposed || overlay === null) {
      return;
    }
    const latest = history.entries[history.entries.length - 1] ?? null;
    if (comparingToBaseline && history.pinnedBaseline !== null && latest !== null) {
      const baselineDiff = compareSnapshots(
        history.pinnedBaseline,
        latest.after,
        buildDiffOptions(options, { settleReason: resolveBaselineSettleReason(latest) }),
      );
      overlay.show(baselineDiff, { history: toPanelHistoryState(history, true) });
      return;
    }
    const current = getCurrentHistoryEntry(history);
    if (current !== null) {
      overlay.show(current.diff, { history: toPanelHistoryState(history, false) });
    }
  };

  const historyCallbacks: OverlayHistoryCallbacks = {
    onStepHistory: (delta) => {
      comparingToBaseline = false;
      history = stepEditHistory(history, history.cursor + delta);
      showHistoryView();
    },
    onJumpLatest: () => {
      comparingToBaseline = false;
      if (history.entries.length > 0) {
        history = stepEditHistory(history, history.entries.length - 1);
      }
      showHistoryView();
    },
    onToggleBaseline: () => {
      if (comparingToBaseline) {
        comparingToBaseline = false;
      } else {
        if (history.pinnedBaseline === null) {
          history = pinHistoryBaseline(history);
        }
        if (history.pinnedBaseline !== null) {
          comparingToBaseline = true;
        }
      }
      showHistoryView();
    },
  };

  const ensureOverlay = (): OverlayController | null => {
    if (disposed) {
      return null;
    }
    if (overlay === null) {
      overlay = mountOverlay(buildOverlayOptions(options, historyCallbacks));
    }
    return overlay;
  };

  return {
    capture(): Snapshot {
      const root = resolveRoot(options);
      if (root === null) {
        throw new Error(
          'Miga capture() requires a root Element or a browser environment with document.body.',
        );
      }
      return captureSnapshot(root, buildCaptureOptions(nodeRefTracker, options));
    },
    compare(before: Snapshot, after: Snapshot, diffOptions?: DiffOptions): Diff {
      const diff = compareSnapshots(before, after, buildDiffOptions(options, diffOptions));
      diffPairs.set(diff, { before, after });
      return diff;
    },
    show(diff: Diff): void {
      if (disposed) {
        return;
      }
      const pair = diffPairs.get(diff);
      if (pair !== undefined && !history.entries.some((entry) => entry.diff === diff)) {
        history = pushEditHistory(history, pair.before, pair.after, diff);
      }
      if (diff.settleReason === 'full-reload') {
        markReloadSnapshots();
      }
      const ctrl = ensureOverlay();
      if (ctrl === null) {
        return;
      }
      const latest = history.entries[history.entries.length - 1] ?? null;
      if (
        pair !== undefined &&
        comparingToBaseline &&
        history.pinnedBaseline !== null &&
        latest !== null
      ) {
        const baselineDiff = compareSnapshots(
          history.pinnedBaseline,
          latest.after,
          buildDiffOptions(options, { settleReason: resolveBaselineSettleReason(latest) }),
        );
        ctrl.show(baselineDiff, { history: toPanelHistoryState(history, true) });
        return;
      }
      ctrl.show(diff, { history: toPanelHistoryState(history, false) });
    },
    hide(): void {
      if (!disposed) {
        overlay?.hide();
      }
    },
    toggle(): void {
      if (!disposed) {
        overlay?.toggle();
      }
    },
    export(diff: Diff): ExportReport {
      return exportJsonReport(diff);
    },
    exportText(diff: Diff): string {
      return exportTextSummary(diff);
    },
    exportAgentPrompt(diff: Diff, promptOptions?: AgentPromptOptions): string {
      return buildAgentPrompt(diff, promptOptions);
    },
    pinBaseline(snapshot?: Snapshot): void {
      if (disposed) {
        return;
      }
      history = pinHistoryBaseline(history, snapshot);
      if (comparingToBaseline) {
        showHistoryView();
      } else {
        overlay?.setHistoryView(toPanelHistoryState(history, false));
      }
    },
    clearBaseline(): void {
      if (disposed) {
        return;
      }
      const wasComparing = comparingToBaseline;
      comparingToBaseline = false;
      history = clearHistoryBaseline(history);
      if (wasComparing) {
        showHistoryView();
      } else {
        overlay?.setHistoryView(toPanelHistoryState(history, false));
      }
    },
    getHistory(): EditHistoryState {
      return history;
    },
    waitForSettle(settleOptions?: SettleOptions): SettleHandle {
      if (disposed) {
        return { promise: Promise.resolve('cancelled'), cancel() {} };
      }
      const root = resolveRoot(options);
      if (root === null) {
        return { promise: Promise.resolve('settled'), cancel() {} };
      }
      const handle = waitForDomSettle(root, buildSettleOptions(options, settleOptions));
      activeSettles.add(handle);
      const release = (): void => {
        activeSettles.delete(handle);
      };
      void handle.promise.then(release, release);
      return {
        promise: handle.promise,
        cancel() {
          activeSettles.delete(handle);
          handle.cancel();
        },
      };
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const handle of activeSettles) {
        handle.cancel();
      }
      activeSettles.clear();
      overlay?.dispose();
      overlay = null;
      history = createEditHistory(options?.maxHistory ?? 10);
      brokenSnapshots = new WeakSet<Snapshot>();
      comparingToBaseline = false;
    },
  };
}

function toReferenceStatus(origin: DevReferenceOrigin, diff: Diff | null): DevReferenceStatus {
  if (diff === null) {
    return {
      available: false,
      origin,
      comparable: false,
      settleReason: null,
      incomparableReason: null,
      truncated: false,
    };
  }
  return {
    available: true,
    origin,
    comparable: diff.comparable,
    settleReason: diff.settleReason,
    incomparableReason: diff.incomparableReason,
    truncated: diff.beforeTruncation.truncated || diff.afterTruncation.truncated,
  };
}

interface CachedBaselineDiff {
  readonly baseline: Snapshot;
  readonly after: Snapshot;
  readonly settleReason: SettleReason;
  readonly diff: Diff;
}

function recordBrokenSnapshots(
  target: WeakSet<Snapshot>,
  sessionBaseline: Snapshot | null,
  lastAfter: Snapshot | null,
  history: EditHistoryState,
): void {
  if (sessionBaseline !== null) {
    target.add(sessionBaseline);
  }
  if (lastAfter !== null) {
    target.add(lastAfter);
  }
  if (history.pinnedBaseline !== null) {
    target.add(history.pinnedBaseline);
  }
  for (const entry of history.entries) {
    target.add(entry.before);
    target.add(entry.after);
  }
}

const VALID_NAV_TYPES: ReadonlySet<DevNavigationType> = new Set([
  'navigate',
  'reload',
  'back_forward',
  'prerender',
]);

let devSessionSeq = 0;

function createDevSessionId(): string {
  devSessionSeq += 1;
  const origin =
    typeof performance !== 'undefined' && typeof performance.timeOrigin === 'number'
      ? Math.round(performance.timeOrigin)
      : Date.now();
  return `miga-${origin.toString(36)}-${devSessionSeq}`;
}

function readNavigationType(): DevNavigationType {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return 'unknown';
  }
  const entry = performance.getEntriesByType('navigation')[0] as
    | { readonly type?: unknown }
    | undefined;
  const raw = entry?.type;
  return typeof raw === 'string' && VALID_NAV_TYPES.has(raw as DevNavigationType)
    ? (raw as DevNavigationType)
    : 'unknown';
}

export function createDevHook(miga: MigaInstance): MigaDevHookController {
  const sessionId = createDevSessionId();
  const navigationType = readNavigationType();
  let sessionBaseline: Snapshot | null = null;
  let lastDiff: Diff | null = null;
  let lastAfter: Snapshot | null = null;
  let continuityBroken = false;
  let brokenSnapshots = new WeakSet<Snapshot>();
  let pinnedCache: CachedBaselineDiff | null = null;
  let cumulativeCache: CachedBaselineDiff | null = null;
  let pending = false;
  let count = 0;
  let latestFrom = 0;
  let settledAtMs: number | null = null;
  let disposed = false;

  const finishUpdate = (): void => {
    pending = false;
    count += 1;
    settledAtMs = Date.now();
  };

  const resolveAfter = (): Snapshot | null => {
    if (lastAfter !== null) {
      return lastAfter;
    }
    const entries = miga.getHistory().entries;
    const latestEntry = entries[entries.length - 1];
    return latestEntry !== undefined && latestEntry.diff === lastDiff ? latestEntry.after : null;
  };

  const compareFromBaseline = (
    baseline: Snapshot | null,
    broken: boolean,
    cache: CachedBaselineDiff | null,
  ): CachedBaselineDiff | null => {
    if (disposed || baseline === null || lastDiff === null) {
      return null;
    }
    const after = resolveAfter();
    if (after === null) {
      return null;
    }
    const settleReason: SettleReason = broken ? 'full-reload' : lastDiff.settleReason;
    if (
      cache !== null &&
      cache.baseline === baseline &&
      cache.after === after &&
      cache.settleReason === settleReason
    ) {
      return cache;
    }
    return {
      baseline,
      after,
      settleReason,
      diff: miga.compare(baseline, after, { settleReason }),
    };
  };

  const getPinnedDiff = (): Diff | null => {
    const pinned = miga.getHistory().pinnedBaseline;
    const pinnedBroken = continuityBroken && pinned !== null && brokenSnapshots.has(pinned);
    pinnedCache = compareFromBaseline(pinned, pinnedBroken, pinnedCache);
    return pinnedCache?.diff ?? null;
  };

  const getCumulativeDiff = (): Diff | null => {
    cumulativeCache = compareFromBaseline(sessionBaseline, continuityBroken, cumulativeCache);
    return cumulativeCache?.diff ?? null;
  };

  const hook: Readonly<MigaDevHook> = Object.freeze({
    getLastReport: () => (!disposed && lastDiff !== null ? miga.export(lastDiff) : null),
    getLastPrompt: () => (!disposed && lastDiff !== null ? miga.exportAgentPrompt(lastDiff) : null),
    getBaselineReport: () => {
      const diff = getPinnedDiff();
      return diff !== null ? miga.export(diff) : null;
    },
    getBaselinePrompt: () => {
      const diff = getPinnedDiff();
      return diff !== null ? miga.exportAgentPrompt(diff) : null;
    },
    getCumulativeReport: () => {
      const diff = getCumulativeDiff();
      return diff !== null ? miga.export(diff) : null;
    },
    getCumulativePrompt: () => {
      const diff = getCumulativeDiff();
      return diff !== null ? miga.exportAgentPrompt(diff) : null;
    },
    getStatus: (): MigaDevStatus => {
      const history = miga.getHistory();
      const latest = !disposed ? lastDiff : null;
      return {
        sessionId,
        navigationType,
        historyCount: disposed ? 0 : history.entries.length,
        hasSessionBaseline: !disposed && sessionBaseline !== null,
        hasPinnedBaseline: !disposed && history.pinnedBaseline !== null,
        continuityBroken: !disposed && continuityBroken,
        update: {
          pending,
          count,
          latestFrom,
          ageMs: settledAtMs !== null ? Date.now() - settledAtMs : null,
        },
        latest: toReferenceStatus('latest-hmr', latest),
        baseline: toReferenceStatus('pinned-baseline', getPinnedDiff()),
        cumulative: toReferenceStatus('session-start', getCumulativeDiff()),
      };
    },
  });

  return {
    hook,
    onSessionBaseline(snapshot: Snapshot): void {
      // Before the first diff, a newer page is a better start: fonts and images arrive late.
      if (disposed || continuityBroken || (sessionBaseline !== null && lastDiff !== null)) {
        return;
      }
      sessionBaseline = snapshot;
    },
    onDiff(diff: Diff, after?: Snapshot): void {
      if (disposed) {
        return;
      }
      lastDiff = diff;
      lastAfter = after ?? null;
      finishUpdate();
      latestFrom = count;
      if (diff.settleReason === 'full-reload') {
        continuityBroken = true;
        recordBrokenSnapshots(brokenSnapshots, sessionBaseline, lastAfter, miga.getHistory());
      }
    },
    onUpdate(phase: DevUpdatePhase): void {
      if (disposed) {
        return;
      }
      // Only a started update can end unchanged: a follow-up check of a reported one is not new.
      if (phase === 'unchanged' && pending) {
        finishUpdate();
      }
      pending = phase === 'started';
    },
    dispose(): void {
      disposed = true;
      pending = false;
      count = 0;
      latestFrom = 0;
      settledAtMs = null;
      sessionBaseline = null;
      lastDiff = null;
      lastAfter = null;
      continuityBroken = false;
      brokenSnapshots = new WeakSet<Snapshot>();
      pinnedCache = null;
      cumulativeCache = null;
    },
  };
}
