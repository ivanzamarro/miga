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
  let history = createEditHistory(options?.maxHistory ?? 10);
  let comparingToBaseline = false;
  let overlay: OverlayController | null = null;
  let disposed = false;

  const showHistoryView = (): void => {
    if (disposed || overlay === null) {
      return;
    }
    const latest = history.entries[history.entries.length - 1] ?? null;
    if (comparingToBaseline && history.pinnedBaseline !== null && latest !== null) {
      const baselineDiff = compareSnapshots(
        history.pinnedBaseline,
        latest.after,
        buildDiffOptions(options),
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
      if (pair !== undefined && getCurrentHistoryEntry(history)?.diff !== diff) {
        history = pushEditHistory(history, pair.before, pair.after, diff);
      }
      const ctrl = ensureOverlay();
      if (ctrl === null) {
        return;
      }
      const latest = history.entries[history.entries.length - 1] ?? null;
      if (comparingToBaseline && history.pinnedBaseline !== null && latest !== null) {
        const baselineDiff = compareSnapshots(
          history.pinnedBaseline,
          latest.after,
          buildDiffOptions(options),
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
      comparingToBaseline = false;
    },
  };
}
