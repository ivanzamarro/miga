// Pure JSON, plain-text, and agent-prompt exporters for Miga diffs.
import type { ElementDiffGroup } from './group';
import { groupDiffForReview } from './group';
import type { Change, Diff, ExportChange, ExportReport, Rect, TruncationReport } from './types';

export interface AgentPromptOptions {
  readonly flaggedGroupIds?: ReadonlySet<string> | readonly string[];
}

function cloneRect(rect: Rect | null): Rect | null {
  if (rect === null) {
    return null;
  }
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function toExportChange(change: Change): ExportChange {
  return {
    id: change.id,
    kind: change.kind,
    selector: change.selector,
    tag: change.tag,
    confidence: change.confidence,
    beforeDocRect: cloneRect(change.before !== null ? change.before.docRect : null),
    afterDocRect: cloneRect(change.after !== null ? change.after.docRect : null),
    dx: change.dx,
    dy: change.dy,
    dw: change.dw,
    dh: change.dh,
    styleDeltas: change.styleDeltas.map((delta) => ({
      property: delta.property,
      before: delta.before,
      after: delta.after,
    })),
    derivedFromAncestorId: change.derivedFromAncestorId,
    ambiguous: change.ambiguous,
  };
}

export function exportJsonReport(diff: Diff): ExportReport {
  return {
    schemaVersion: diff.schemaVersion,
    settleReason: diff.settleReason,
    comparable: diff.comparable,
    incomparableReason: diff.incomparableReason,
    beforeViewport: { ...diff.beforeViewport },
    afterViewport: { ...diff.afterViewport },
    beforeTruncation: { ...diff.beforeTruncation },
    afterTruncation: { ...diff.afterTruncation },
    summary: { ...diff.summary },
    changes: diff.changes.map(toExportChange),
  };
}

function formatSignedPx(value: number): string {
  if (value > 0) {
    return `+${value}px`;
  }
  return `${value}px`;
}

function formatPlural(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

function formatTruncationSide(label: 'before' | 'after', report: TruncationReport): string | null {
  if (!report.truncated) {
    return null;
  }
  if (report.reason === 'max-time') {
    return `${label}: ${report.reason} (${report.elapsedMs}ms)`;
  }
  if (report.reason === 'max-nodes') {
    return `${label}: ${report.reason} (${report.capturedNodes}/${report.maxNodes})`;
  }
  return `${label}: ${report.reason} (depth ${report.maxDepth})`;
}

function formatChangeLine(
  change: Change,
  derivedCountByAncestorId: ReadonlyMap<string, number>,
): string | null {
  if (change.derivedFromAncestorId !== null) {
    return null;
  }
  const ambiguousSuffix = change.ambiguous ? ' [ambiguous]' : '';
  switch (change.kind) {
    case 'added':
      return `+ ${change.selector} (${change.tag})${ambiguousSuffix}`;
    case 'removed':
      return `- ${change.selector} (${change.tag})${ambiguousSuffix}`;
    case 'moved': {
      const derivedCount = derivedCountByAncestorId.get(change.id) ?? 0;
      const derivedSuffix =
        derivedCount > 0 ? ` (+${formatPlural(derivedCount, 'derived shift')})` : '';
      return `-> ${change.selector} moved (${formatSignedPx(change.dx)}, ${formatSignedPx(change.dy)}) [${change.confidence}]${ambiguousSuffix}${derivedSuffix}`;
    }
    case 'resized':
      return `~ ${change.selector} resized (${formatSignedPx(change.dw)}, ${formatSignedPx(change.dh)}) [${change.confidence}]${ambiguousSuffix}`;
    case 'style-changed': {
      const styles = change.styleDeltas
        .map((delta) => `${delta.property}: ${delta.before} -> ${delta.after}`)
        .join(', ');
      const inheritedCount = derivedCountByAncestorId.get(change.id) ?? 0;
      const inheritedSuffix = inheritedCount > 0 ? ` (+${inheritedCount} inherited)` : '';
      return `~ ${change.selector} style ${styles} [${change.confidence}]${ambiguousSuffix}${inheritedSuffix}`;
    }
  }
}

export function exportTextSummary(diff: Diff): string {
  const lines: string[] = [];
  const { summary } = diff;
  const counts = `+${summary.added} added, -${summary.removed} removed, ->${summary.moved} moved, ~${summary.resized} resized, ~${summary.styleChanged} style`;
  const derivedNote = [
    [summary.derivedShifts, 'derived shift'] as const,
    [summary.derivedStyles, 'inherited style'] as const,
  ]
    .map(([count, noun]) => (count > 0 ? `, ${formatPlural(count, noun)}` : ''))
    .join('');
  if (!diff.comparable) {
    lines.push(
      `Miga Diff (incomparable: ${diff.incomparableReason ?? 'unknown'}, settle: ${diff.settleReason}): ${formatPlural(summary.total, 'change')} (${counts}${derivedNote})`,
    );
  } else {
    lines.push(
      `Miga Diff (settle: ${diff.settleReason}): ${formatPlural(summary.total, 'change')} (${counts}${derivedNote})`,
    );
  }
  const truncationParts = [
    formatTruncationSide('before', diff.beforeTruncation),
    formatTruncationSide('after', diff.afterTruncation),
  ].filter((part): part is string => part !== null);
  if (truncationParts.length > 0) {
    lines.push(`Notice: snapshot truncated (${truncationParts.join('; ')})`);
  }
  const derivedCountByAncestorId = new Map<string, number>();
  for (const change of diff.changes) {
    if (change.derivedFromAncestorId !== null) {
      const current = derivedCountByAncestorId.get(change.derivedFromAncestorId) ?? 0;
      derivedCountByAncestorId.set(change.derivedFromAncestorId, current + 1);
    }
  }
  const changeLines: string[] = [];
  for (const change of diff.changes) {
    const line = formatChangeLine(change, derivedCountByAncestorId);
    if (line !== null) {
      changeLines.push(line);
    }
  }
  if (changeLines.length === 0 && diff.comparable) {
    lines.push('No changes detected.');
  } else {
    lines.push(...changeLines);
  }
  return lines.join('\n');
}

function formatTruncationNotice(diff: Diff): string | null {
  const parts = [
    formatTruncationSide('before', diff.beforeTruncation),
    formatTruncationSide('after', diff.afterTruncation),
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? `Notice: snapshot truncated (${parts.join('; ')}).` : null;
}

function formatAgentGroupBullet(group: ElementDiffGroup): string {
  const selectorPart =
    group.selector.length > 0 && group.selector !== group.label ? ` (\`${group.selector}\`)` : '';
  const deltas = group.summaryChips.join(', ');
  const ambiguousSuffix = group.ambiguous ? ' [ambiguous]' : '';
  return `- **${group.label}**${selectorPart}: ${deltas}${ambiguousSuffix}`;
}

function toIdSet(ids: ReadonlySet<string> | readonly string[] | undefined): ReadonlySet<string> {
  if (ids === undefined) {
    return new Set<string>();
  }
  return ids instanceof Set ? ids : new Set(ids);
}

function formatIncomparableAgentPrompt(
  diff: Diff,
  primary: readonly ElementDiffGroup[],
  truncationNotice: string | null,
  flaggedIds: ReadonlySet<string>,
): string {
  const reason = diff.incomparableReason ?? 'unknown';
  const lines = [
    `## UI diff incomplete (${reason})`,
    `Snapshots could not be fully compared (${reason}, settle: ${diff.settleReason}).`,
  ];
  if (truncationNotice !== null) {
    lines.push(truncationNotice);
  }
  const visible = primary.filter((group) => group.primaryKind !== 'removed');
  const flagged = flaggedIds.size > 0 ? visible.filter((group) => flaggedIds.has(group.id)) : [];
  const items = flagged.length > 0 ? flagged : visible;
  for (const group of items) {
    lines.push(formatAgentGroupBullet(group));
  }
  if (flagged.length > 0 && visible.length > flagged.length) {
    lines.push(
      `Unflagged: ${formatPlural(visible.length - flagged.length, 'other changed element')} omitted.`,
    );
  }
  return lines.join('\n');
}

function formatPromptNotices(diff: Diff, truncationNotice: string | null): readonly string[] {
  const notices: string[] = [];
  if (diff.settleReason === 'timeout') {
    notices.push('Notice: settle timed out (DOM may still be changing).');
  }
  if (truncationNotice !== null) {
    notices.push(truncationNotice);
  }
  return notices;
}

function formatFlaggedAgentPrompt(
  flaggedGroups: readonly ElementDiffGroup[],
  totalElements: number,
  notices: readonly string[],
): string {
  const lines = ['## Flagged UI changes to review / revert', ...notices];
  for (const group of flaggedGroups) {
    lines.push(formatAgentGroupBullet(group));
  }
  const unflaggedCount = totalElements - flaggedGroups.length;
  if (unflaggedCount > 0) {
    lines.push(`Unflagged: ${formatPlural(unflaggedCount, 'other changed element')} omitted.`);
  }
  return lines.join('\n');
}

export function exportAgentPrompt(diff: Diff, options?: AgentPromptOptions): string {
  const truncationNotice = formatTruncationNotice(diff);
  const grouped = groupDiffForReview(diff);
  const flaggedIds = toIdSet(options?.flaggedGroupIds);
  if (!diff.comparable) {
    return formatIncomparableAgentPrompt(diff, grouped.primary, truncationNotice, flaggedIds);
  }
  const notices = formatPromptNotices(diff, truncationNotice);
  if (flaggedIds.size > 0) {
    const allGroups = [
      ...grouped.primary,
      ...grouped.uniformShifts.flatMap((cluster) => cluster.items),
    ];
    const flaggedGroups = allGroups.filter((group) => flaggedIds.has(group.id));
    if (flaggedGroups.length > 0) {
      return formatFlaggedAgentPrompt(flaggedGroups, grouped.totalElements, notices);
    }
  }
  const lines = [
    `## Observed UI changes (${formatPlural(grouped.totalElements, 'element')})`,
    ...notices,
  ];
  if (grouped.totalElements === 0) {
    lines.push('No observable DOM changes detected.');
    return lines.join('\n');
  }
  for (const group of grouped.primary) {
    lines.push(formatAgentGroupBullet(group));
  }
  for (const cluster of grouped.uniformShifts) {
    lines.push(`+ ${cluster.label}`);
  }
  return lines.join('\n');
}
