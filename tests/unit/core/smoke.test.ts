import { describe, expect, it } from 'vitest';
import { attachVite, isViteHotLike } from '@/adapters/vite';
import {
  createEditHistory,
  createMiga,
  exportAgentPrompt,
  groupDiffForReview,
  SCHEMA_VERSION,
  type Snapshot,
} from '@/index';

function emptySnapshot(capturedAtMs = 0): Snapshot {
  return {
    capturedAtMs,
    viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0, devicePixelRatio: 1 },
    nodes: [],
    truncation: {
      truncated: false,
      reason: 'none',
      capturedNodes: 0,
      maxNodes: 1000,
      maxDepth: 32,
      elapsedMs: 0,
    },
  };
}

describe('miga core entrypoints', () => {
  it('imports and initializes createMiga safely in Node without DOM globals', async () => {
    const miga = createMiga();
    const snap1 = emptySnapshot(10);
    const snap2 = emptySnapshot(20);

    const diff = miga.compare(snap1, snap2);
    miga.show(diff);
    const report = miga.export(diff);
    const text = miga.exportText(diff);
    const prompt = miga.exportAgentPrompt(diff);
    const grouped = groupDiffForReview(diff);
    const emptyHistory = createEditHistory(5);

    expect(miga.getHistory().entries).toHaveLength(1);
    expect(miga.getHistory().pinnedBaseline).toBeNull();
    miga.pinBaseline(snap1);
    expect(miga.getHistory().pinnedBaseline).toBe(snap1);
    miga.clearBaseline();
    expect(miga.getHistory().pinnedBaseline).toBeNull();

    const settled = await miga.waitForSettle().promise;
    const detach = attachVite(miga, { on: () => undefined });
    detach();
    miga.hide();
    miga.toggle();
    miga.dispose();
    miga.dispose();
    const cancelledAfterDispose = await miga.waitForSettle().promise;

    expect(SCHEMA_VERSION).toBe(1);
    expect(isViteHotLike({ on: () => undefined })).toBe(true);
    expect(isViteHotLike(null)).toBe(false);
    expect(() => miga.capture()).toThrow(/root Element|document\.body/);
    expect(report.schemaVersion).toBe(SCHEMA_VERSION);
    expect(text).toContain('No changes detected.');
    expect(prompt).toBe(exportAgentPrompt(diff));
    expect(prompt).toContain('No observable DOM changes detected.');
    expect(grouped.totalElements).toBe(0);
    expect(emptyHistory.maxEntries).toBe(5);
    expect(settled).toBe('settled');
    expect(cancelledAfterDispose).toBe('cancelled');
  });
});
