import { describe, expect, it } from 'vitest';
import { compareSnapshots } from '@/core/diff';
import {
  clearHistoryBaseline,
  createEditHistory,
  getCurrentHistoryEntry,
  isViewingLatestStep,
  pinHistoryBaseline,
  pushEditHistory,
  stepEditHistory,
} from '@/core/history';
import { createNode, createRect, createSnapshot } from './fixtures';

function makeSnap(capturedAtMs: number, y: number) {
  return createSnapshot(
    [
      createNode({
        id: 'n1',
        migaKey: 'box',
        selector: 'div.box',
        docRect: createRect({ y }),
      }),
    ],
    { capturedAtMs },
  );
}

describe('edit history ring buffer', () => {
  it('starts empty with cursor -1, no current entry, and latest flag true', () => {
    const history = createEditHistory();

    expect(history.entries).toEqual([]);
    expect(history.cursor).toBe(-1);
    expect(history.pinnedBaseline).toBeNull();
    expect(history.maxEntries).toBe(10);
    expect(getCurrentHistoryEntry(history)).toBeNull();
    expect(isViewingLatestStep(history)).toBe(true);
  });

  it('pushes immutable entries, evicts oldest at maxEntries, and advances cursor to latest', () => {
    const initial = createEditHistory(3);
    const s0 = makeSnap(100, 0);
    const s1 = makeSnap(200, 10);
    const s2 = makeSnap(300, 20);
    const s3 = makeSnap(400, 30);
    const s4 = makeSnap(500, 40);

    const h1 = pushEditHistory(initial, s0, s1, compareSnapshots(s0, s1), 'Header edit');
    const h2 = pushEditHistory(h1, s1, s2, compareSnapshots(s1, s2));
    const h3 = pushEditHistory(h2, s2, s3, compareSnapshots(s2, s3));
    const h4 = pushEditHistory(h3, s3, s4, compareSnapshots(s3, s4));

    // Immutability: earlier states are untouched
    expect(initial.entries).toHaveLength(0);
    expect(h1.entries).toHaveLength(1);
    expect(h3.entries.map((entry) => entry.stepNumber)).toEqual([1, 2, 3]);

    // Ring buffer eviction at maxEntries = 3
    expect(h4.entries).toHaveLength(3);
    expect(h4.entries.map((entry) => entry.stepNumber)).toEqual([2, 3, 4]);
    expect(h4.entries.map((entry) => entry.index)).toEqual([0, 1, 2]);
    expect(h4.cursor).toBe(2);
    expect(isViewingLatestStep(h4)).toBe(true);

    const latest = getCurrentHistoryEntry(h4);
    expect(latest?.stepNumber).toBe(4);
    expect(latest?.label).toBe('Edit #4');
    expect(latest?.capturedAtMs).toBe(500);
    expect(h1.entries[0]?.label).toBe('Header edit');
  });

  it('steps cursor with clamping and reports isViewingLatestStep accurately', () => {
    const s0 = makeSnap(100, 0);
    const s1 = makeSnap(200, 10);
    const s2 = makeSnap(300, 20);
    const s3 = makeSnap(400, 30);

    let state = createEditHistory(5);
    expect(stepEditHistory(state, 2).cursor).toBe(-1);

    state = pushEditHistory(state, s0, s1, compareSnapshots(s0, s1));
    state = pushEditHistory(state, s1, s2, compareSnapshots(s1, s2));
    state = pushEditHistory(state, s2, s3, compareSnapshots(s2, s3));

    const steppedBack = stepEditHistory(state, 1);
    expect(steppedBack.cursor).toBe(1);
    expect(isViewingLatestStep(steppedBack)).toBe(false);
    expect(getCurrentHistoryEntry(steppedBack)?.stepNumber).toBe(2);

    const clampedLow = stepEditHistory(steppedBack, -10);
    expect(clampedLow.cursor).toBe(0);
    expect(isViewingLatestStep(clampedLow)).toBe(false);

    const clampedHigh = stepEditHistory(clampedLow, 99);
    expect(clampedHigh.cursor).toBe(2);
    expect(isViewingLatestStep(clampedHigh)).toBe(true);

    // Pushing while viewing an older step jumps cursor back to latest
    const s4 = makeSnap(500, 40);
    const afterPush = pushEditHistory(steppedBack, s3, s4, compareSnapshots(s3, s4));
    expect(afterPush.cursor).toBe(3);
    expect(isViewingLatestStep(afterPush)).toBe(true);
  });

  it('pins current before snapshot or explicit snapshot and clears baseline immutably', () => {
    const s0 = makeSnap(100, 0);
    const s1 = makeSnap(200, 10);
    const s2 = makeSnap(300, 20);

    let state = createEditHistory(5);
    expect(pinHistoryBaseline(state).pinnedBaseline).toBeNull();

    state = pushEditHistory(state, s0, s1, compareSnapshots(s0, s1));
    state = pushEditHistory(state, s1, s2, compareSnapshots(s1, s2));

    const pinnedCurrent = pinHistoryBaseline(state);
    expect(pinnedCurrent.pinnedBaseline).toBe(s1);
    expect(state.pinnedBaseline).toBeNull();

    const pinnedExplicit = pinHistoryBaseline(pinnedCurrent, s0);
    expect(pinnedExplicit.pinnedBaseline).toBe(s0);

    const cleared = clearHistoryBaseline(pinnedExplicit);
    expect(cleared.pinnedBaseline).toBeNull();
    expect(pinnedExplicit.pinnedBaseline).toBe(s0);
  });
});
