import { describe, expect, it } from 'vitest';
import { compareSnapshots } from '@/core/diff';
import { exportAgentPrompt, exportJsonReport, exportTextSummary } from '@/core/export';
import { groupDiffForReview } from '@/core/group';
import { SCHEMA_VERSION } from '@/core/types';
import { createNode, createRect, createSnapshot, createStyles, createTruncation } from './fixtures';

describe('exportJsonReport', () => {
  it('returns a JSON-serializable schemaVersion 1 report with compact rects and no NodeRecord refs', () => {
    const before = createSnapshot([
      createNode({
        id: 'p-b',
        tag: 'section',
        migaKey: 'wrap',
        nodeRefId: 10,
        selector: 'section.wrap',
        docRect: createRect({ x: 0, y: 10, width: 300, height: 100 }),
      }),
      createNode({
        id: 'c-b',
        tag: 'p',
        parentId: 'p-b',
        migaKey: 'copy',
        nodeRefId: 11,
        selector: 'p.copy',
        docRect: createRect({ x: 10, y: 20, width: 200, height: 24 }),
        styles: createStyles({ color: 'rgb(0, 0, 0)' }),
      }),
      createNode({
        id: 'old-b',
        tag: 'span',
        migaKey: 'badge',
        selector: 'span.badge',
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'p-a',
        tag: 'section',
        migaKey: 'wrap',
        nodeRefId: 10,
        selector: 'section.wrap',
        docRect: createRect({ x: 0, y: 50, width: 320, height: 100 }),
      }),
      createNode({
        id: 'c-a',
        tag: 'p',
        parentId: 'p-a',
        migaKey: 'copy',
        nodeRefId: 11,
        selector: 'p.copy',
        docRect: createRect({ x: 10, y: 60, width: 200, height: 24 }),
        styles: createStyles({ color: 'rgb(255, 0, 0)' }),
      }),
      createNode({
        id: 'new-a',
        tag: 'button',
        migaKey: 'cta',
        selector: 'button.cta',
      }),
    ]);
    const diff = compareSnapshots(before, after, { settleReason: 'settled' });

    const report = exportJsonReport(diff);
    const serialized = JSON.stringify(report);
    const roundTripped = JSON.parse(serialized) as unknown;

    expect(report.schemaVersion).toBe(SCHEMA_VERSION);
    expect(report.settleReason).toBe('settled');
    expect(report.comparable).toBe(true);
    expect(report.summary).toEqual(diff.summary);
    expect(roundTripped).toEqual(report);
    expect(serialized).not.toContain('nodeRefId');
    expect(serialized).not.toContain('structuralSignature');
    const added = report.changes.find((c) => c.kind === 'added');
    const removed = report.changes.find((c) => c.kind === 'removed');
    const derived = report.changes.find((c) => c.derivedFromAncestorId !== null);
    expect(added).toMatchObject({ beforeDocRect: null, afterDocRect: createRect() });
    expect(removed).toMatchObject({ beforeDocRect: createRect(), afterDocRect: null });
    expect(derived?.selector).toBe('p.copy');
  });
});

describe('exportTextSummary', () => {
  it('formats +, -, ->, and ~ markers with counts and grouped derived shifts', () => {
    const before = createSnapshot([
      createNode({
        id: 'p-b',
        tag: 'section',
        migaKey: 'wrap',
        selector: 'section.wrap',
        docRect: createRect({ x: 0, y: 10, width: 300, height: 100 }),
      }),
      createNode({
        id: 'c-b',
        tag: 'p',
        parentId: 'p-b',
        migaKey: 'copy',
        selector: 'p.copy',
        docRect: createRect({ x: 10, y: 20, width: 200, height: 24 }),
        styles: createStyles({ paddingTop: '4px' }),
      }),
      createNode({
        id: 'old-b',
        tag: 'span',
        migaKey: 'old',
        selector: 'span.old',
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'p-a',
        tag: 'section',
        migaKey: 'wrap',
        selector: 'section.wrap',
        docRect: createRect({ x: 0, y: 40, width: 350, height: 100 }),
      }),
      createNode({
        id: 'c-a',
        tag: 'p',
        parentId: 'p-a',
        migaKey: 'copy',
        selector: 'p.copy',
        docRect: createRect({ x: 10, y: 50, width: 200, height: 24 }),
        styles: createStyles({ paddingTop: '12px' }),
      }),
      createNode({
        id: 'new-a',
        tag: 'button',
        migaKey: 'cta',
        selector: 'button.cta',
      }),
    ]);
    const diff = compareSnapshots(before, after, { settleReason: 'settled' });

    const text = exportTextSummary(diff);

    expect(text).toContain('Miga Diff (settle: settled): 5 changes');
    expect(text).toContain('1 derived shift');
    expect(text).toContain('+ button.cta (button)');
    expect(text).toContain('- span.old (span)');
    expect(text).toContain('-> section.wrap moved (0px, +30px) [explicit-key] (+1 derived shift)');
    expect(text).toContain('~ section.wrap resized (+50px, 0px) [explicit-key]');
    expect(text).toContain('~ p.copy style paddingTop: 4px -> 12px [explicit-key]');
    expect(text).not.toContain('-> p.copy moved');
  });

  it('prints No changes detected for an empty comparable diff', () => {
    const node = createNode({ id: 'n1', migaKey: 'hero' });
    const diff = compareSnapshots(createSnapshot([node]), createSnapshot([node]));

    const text = exportTextSummary(diff);

    expect(text).toContain('0 changes');
    expect(text).toContain('No changes detected.');
  });

  it('reports incomparable reasons and truncation notices explicitly', () => {
    const before = createSnapshot([createNode({ id: 'b1' })], {
      truncation: createTruncation(500, {
        truncated: true,
        reason: 'max-nodes',
        maxNodes: 500,
      }),
    });
    const after = createSnapshot([createNode({ id: 'a1' })], {
      truncation: createTruncation(120, {
        truncated: true,
        reason: 'max-time',
        elapsedMs: 55,
      }),
    });
    const diff = compareSnapshots(before, after, { settleReason: 'full-reload' });

    const text = exportTextSummary(diff);

    expect(text).toContain('incomparable: full-reload');
    expect(text).toContain('Notice: snapshot truncated');
    expect(text).toContain('before: max-nodes');
    expect(text).toContain('after: max-time');
  });

  it('annotates ambiguous additions and removals in text summary and isolates exported JSON clones', () => {
    const sig = 'path=ul>li|role=-|classes=item';
    const before = createSnapshot([
      createNode({ id: 'ul-b', tag: 'ul', migaKey: 'list' }),
      createNode({
        id: 'b1',
        tag: 'li',
        parentId: 'ul-b',
        classes: ['item'],
        docRect: createRect({ y: 0 }),
        structuralSignature: sig,
      }),
      createNode({
        id: 'b2',
        tag: 'li',
        parentId: 'ul-b',
        classes: ['item'],
        docRect: createRect({ y: 40 }),
        structuralSignature: sig,
      }),
    ]);
    const after = createSnapshot([
      createNode({ id: 'ul-a', tag: 'ul', migaKey: 'list' }),
      createNode({
        id: 'a1',
        tag: 'li',
        parentId: 'ul-a',
        classes: ['item'],
        docRect: createRect({ y: 20 }),
        structuralSignature: sig,
      }),
    ]);
    const diff = compareSnapshots(before, after);

    const text = exportTextSummary(diff);
    const report = exportJsonReport(diff);

    expect(text).toContain('- li#b1 (li) [ambiguous]');
    expect(text).toContain('+ li#a1 (li) [ambiguous]');
    expect(report.changes.every((change) => change.ambiguous)).toBe(true);
    expect(report.summary).not.toBe(diff.summary);
  });
});

describe('exportAgentPrompt', () => {
  it('emits concise element-grouped markdown with folded uniform shifts and zero 0px noise', () => {
    const before = createSnapshot([
      createNode({
        id: 'b-cta',
        tag: 'button',
        migaKey: 'hero-cta',
        selector: 'section.hero > button.cta',
        docRect: createRect({ x: 20, y: 40, width: 120, height: 40 }),
        styles: createStyles({
          paddingTop: '8px',
          paddingRight: '8px',
          paddingBottom: '8px',
          paddingLeft: '8px',
        }),
      }),
      createNode({
        id: 'b-1',
        tag: 'p',
        migaKey: 'row-1',
        selector: 'main > p.row-1',
        docRect: createRect({ x: 0, y: 100, width: 300, height: 20 }),
      }),
      createNode({
        id: 'b-2',
        tag: 'p',
        migaKey: 'row-2',
        selector: 'main > p.row-2',
        docRect: createRect({ x: 0, y: 130, width: 300, height: 20 }),
      }),
      createNode({
        id: 'b-3',
        tag: 'p',
        migaKey: 'row-3',
        selector: 'main > p.row-3',
        docRect: createRect({ x: 0, y: 160, width: 300, height: 20 }),
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'a-cta',
        tag: 'button',
        migaKey: 'hero-cta',
        selector: 'section.hero > button.cta',
        docRect: createRect({ x: 20, y: 40, width: 136, height: 56 }),
        styles: createStyles({
          paddingTop: '16px',
          paddingRight: '16px',
          paddingBottom: '16px',
          paddingLeft: '16px',
        }),
      }),
      createNode({
        id: 'a-1',
        tag: 'p',
        migaKey: 'row-1',
        selector: 'main > p.row-1',
        docRect: createRect({ x: 0, y: 74, width: 300, height: 20 }),
      }),
      createNode({
        id: 'a-2',
        tag: 'p',
        migaKey: 'row-2',
        selector: 'main > p.row-2',
        docRect: createRect({ x: 0, y: 104, width: 300, height: 20 }),
      }),
      createNode({
        id: 'a-3',
        tag: 'p',
        migaKey: 'row-3',
        selector: 'main > p.row-3',
        docRect: createRect({ x: 0, y: 134, width: 300, height: 20 }),
      }),
    ]);

    const diff = compareSnapshots(before, after, { settleReason: 'settled' });
    const prompt = exportAgentPrompt(diff);

    expect(prompt).toContain('## Observed UI changes (4 elements)');
    expect(prompt).toContain(
      '- **hero-cta** (`section.hero > button.cta`): Padding 8px → 16px, Size +16×16px',
    );
    expect(prompt).toContain('+ 3 elements shifted ↑ 26px');
    expect(prompt).not.toContain('0px');
    expect(prompt).not.toContain('<button');
    expect(prompt).not.toContain('nodeRefId');
  });

  it('outputs only flagged elements plus a 1-line unflagged summary when flaggedGroupIds is non-empty', () => {
    const before = createSnapshot([
      createNode({
        id: 'b-1',
        tag: 'button',
        migaKey: 'save-btn',
        selector: 'form > button.save',
        styles: createStyles({ color: 'rgb(0, 0, 0)' }),
      }),
      createNode({
        id: 'b-2',
        tag: 'div',
        migaKey: 'card',
        selector: 'main > div.card',
        docRect: createRect({ width: 300, height: 100 }),
      }),
    ]);
    const after = createSnapshot([
      createNode({
        id: 'a-1',
        tag: 'button',
        migaKey: 'save-btn',
        selector: 'form > button.save',
        styles: createStyles({ color: 'rgb(220, 38, 38)' }),
      }),
      createNode({
        id: 'a-2',
        tag: 'div',
        migaKey: 'card',
        selector: 'main > div.card',
        docRect: createRect({ width: 340, height: 100 }),
      }),
    ]);

    const diff = compareSnapshots(before, after);
    const grouped = groupDiffForReview(diff);
    const saveGroup = grouped.primary.find((group) => group.label === 'save-btn');
    expect(saveGroup).toBeDefined();

    const prompt = exportAgentPrompt(diff, {
      flaggedGroupIds: new Set(saveGroup ? [saveGroup.id] : []),
    });

    expect(prompt).toContain('## Flagged UI changes to review / revert');
    expect(prompt).toContain('save-btn');
    expect(prompt).toContain('Color rgb(0, 0, 0) → rgb(220, 38, 38)');
    expect(prompt).not.toContain('div.card');
    expect(prompt).toContain('1 other changed element');
  });

  it('reports incomparable full-reload diffs and truncation notices honestly without raw HTML or PII', () => {
    const before = createSnapshot([createNode({ id: 'b1', selector: 'input#[redacted]' })], {
      truncation: createTruncation(500, {
        truncated: true,
        reason: 'max-nodes',
        maxNodes: 500,
      }),
    });
    const after = createSnapshot([createNode({ id: 'a1', selector: 'input#[redacted]' })]);
    const diff = compareSnapshots(before, after, { settleReason: 'full-reload' });

    const prompt = exportAgentPrompt(diff);

    expect(prompt).toContain('full-reload');
    expect(prompt).toContain('truncated');
    expect(prompt).toContain('before: max-nodes');
    expect(prompt).not.toContain('<input');
  });

  it('handles empty comparable diffs and viewport-changed diffs with style deltas', () => {
    const node = createNode({
      id: 'n1',
      migaKey: 'title',
      selector: 'h1.title',
      styles: createStyles({ fontSize: '20px' }),
    });
    const emptyPrompt = exportAgentPrompt(
      compareSnapshots(createSnapshot([node]), createSnapshot([node])),
    );
    expect(emptyPrompt).toContain('## Observed UI changes (0 elements)');
    expect(emptyPrompt).toContain('No observable DOM changes detected.');

    const before = createSnapshot([node], {
      viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0, devicePixelRatio: 1 },
    });
    const after = createSnapshot(
      [createNode({ ...node, styles: createStyles({ fontSize: '28px' }) })],
      { viewport: { width: 768, height: 800, scrollX: 0, scrollY: 0, devicePixelRatio: 1 } },
    );
    const viewportPrompt = exportAgentPrompt(compareSnapshots(before, after));
    expect(viewportPrompt).toContain('viewport-changed');
    expect(viewportPrompt).toContain('Font size 20px → 28px');
  });

  it('surfaces settle timeout notices on zero-change and flagged prompts so timed-out captures never look clean', () => {
    const node = createNode({
      id: 'n1',
      migaKey: 'cta',
      selector: 'button.cta',
      styles: createStyles({ color: 'rgb(0, 0, 0)' }),
    });
    const zeroTimeoutDiff = compareSnapshots(createSnapshot([node]), createSnapshot([node]), {
      settleReason: 'timeout',
    });
    const zeroPrompt = exportAgentPrompt(zeroTimeoutDiff);
    expect(zeroPrompt).toContain('Notice: settle timed out (DOM may still be changing).');
    expect(zeroPrompt).toContain('No observable DOM changes detected.');

    const changedNode = createNode({
      id: 'n1',
      migaKey: 'cta',
      selector: 'button.cta',
      styles: createStyles({ color: 'rgb(220, 38, 38)' }),
    });
    const flaggedTimeoutDiff = compareSnapshots(
      createSnapshot([node]),
      createSnapshot([changedNode]),
      { settleReason: 'timeout' },
    );
    const group = groupDiffForReview(flaggedTimeoutDiff).primary[0];
    expect(group).toBeDefined();
    const flaggedPrompt = exportAgentPrompt(flaggedTimeoutDiff, {
      flaggedGroupIds: new Set(group ? [group.id] : []),
    });
    expect(flaggedPrompt).toContain('## Flagged UI changes to review / revert');
    expect(flaggedPrompt).toContain('Notice: settle timed out (DOM may still be changing).');
  });
});
