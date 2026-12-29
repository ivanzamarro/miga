// Pure immutable bounded ring buffer for multi-edit review history and pinned baselines.
import type { Diff, Snapshot } from './types';

export interface EditHistoryEntry {
  readonly index: number;
  readonly stepNumber: number;
  readonly label: string;
  readonly before: Snapshot;
  readonly after: Snapshot;
  readonly diff: Diff;
  readonly capturedAtMs: number;
}

export interface EditHistoryState {
  readonly entries: readonly EditHistoryEntry[];
  readonly cursor: number;
  readonly pinnedBaseline: Snapshot | null;
  readonly maxEntries: number;
}

const DEFAULT_MAX_ENTRIES = 10;

function normalizeMaxEntries(maxEntries: number | undefined): number {
  if (maxEntries === undefined || !Number.isFinite(maxEntries)) {
    return DEFAULT_MAX_ENTRIES;
  }
  return Math.max(1, Math.floor(maxEntries));
}

export function createEditHistory(maxEntries?: number): EditHistoryState {
  return {
    entries: [],
    cursor: -1,
    pinnedBaseline: null,
    maxEntries: normalizeMaxEntries(maxEntries),
  };
}

export function pushEditHistory(
  state: EditHistoryState,
  before: Snapshot,
  after: Snapshot,
  diff: Diff,
  label?: string,
): EditHistoryState {
  const lastEntry = state.entries[state.entries.length - 1];
  const stepNumber = (lastEntry?.stepNumber ?? 0) + 1;
  const trimmedLabel = label?.trim() ?? '';
  const entryLabel = trimmedLabel.length > 0 ? trimmedLabel : `Edit #${stepNumber}`;
  const appended: EditHistoryEntry[] = [
    ...state.entries,
    {
      index: state.entries.length,
      stepNumber,
      label: entryLabel,
      before,
      after,
      diff,
      capturedAtMs: after.capturedAtMs,
    },
  ];
  const trimmed =
    appended.length > state.maxEntries
      ? appended
          .slice(appended.length - state.maxEntries)
          .map((entry, index) => ({ ...entry, index }))
      : appended;
  return {
    entries: trimmed,
    cursor: trimmed.length - 1,
    pinnedBaseline: state.pinnedBaseline,
    maxEntries: state.maxEntries,
  };
}

export function stepEditHistory(state: EditHistoryState, nextCursor: number): EditHistoryState {
  if (state.entries.length === 0 || !Number.isFinite(nextCursor)) {
    return state;
  }
  const clamped = Math.min(state.entries.length - 1, Math.max(0, Math.trunc(nextCursor)));
  if (clamped === state.cursor) {
    return state;
  }
  return {
    ...state,
    cursor: clamped,
  };
}

export function getCurrentHistoryEntry(state: EditHistoryState): EditHistoryEntry | null {
  if (state.cursor < 0 || state.cursor >= state.entries.length) {
    return null;
  }
  return state.entries[state.cursor] ?? null;
}

export function isViewingLatestStep(state: EditHistoryState): boolean {
  if (state.entries.length === 0) {
    return true;
  }
  return state.cursor === state.entries.length - 1;
}

export function pinHistoryBaseline(state: EditHistoryState, snapshot?: Snapshot): EditHistoryState {
  const pinnedBaseline = snapshot ?? getCurrentHistoryEntry(state)?.before ?? null;
  if (pinnedBaseline === state.pinnedBaseline) {
    return state;
  }
  return {
    ...state,
    pinnedBaseline,
  };
}

export function clearHistoryBaseline(state: EditHistoryState): EditHistoryState {
  if (state.pinnedBaseline === null) {
    return state;
  }
  return {
    ...state,
    pinnedBaseline: null,
  };
}
