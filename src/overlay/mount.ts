// Shadow DOM overlay lifecycle controller with rAF-coalesced scroll/resize syncing.
import { exportAgentPrompt, exportJsonReport } from '../core/export';
import { type GroupedDiff, groupDiffForReview } from '../core/group';
import type { ChangeKind, Diff } from '../core/types';
import {
  createInspectorPanel,
  findGroupById,
  groupMatchesFilter,
  type PanelHistoryState,
} from './panel';
import { renderMarksLayer } from './render';
import { buildOverlayStyles, type OverlayTheme } from './styles';

const SVG_NS = 'http://www.w3.org/2000/svg';
const LIVE_VIEWPORT_TOLERANCE_PX = 2;
const ALL_CHANGE_KINDS: readonly ChangeKind[] = [
  'added',
  'removed',
  'moved',
  'resized',
  'style-changed',
];

export interface OverlayHistoryCallbacks {
  readonly onStepHistory?: (delta: -1 | 1) => void;
  readonly onJumpLatest?: () => void;
  readonly onToggleBaseline?: () => void;
}

export interface OverlayShowMeta {
  readonly history?: PanelHistoryState | null;
}

export interface OverlayOptions {
  readonly theme?: OverlayTheme;
  readonly container?: HTMLElement;
  readonly initialOpen?: boolean;
  readonly historyCallbacks?: OverlayHistoryCallbacks;
}

export interface OverlayController {
  show(diff: Diff, meta?: OverlayShowMeta): void;
  setHistoryView(history: PanelHistoryState | null): void;
  hide(): void;
  toggle(): void;
  isVisible(): boolean;
  isPanelOpen(): boolean;
  setPanelOpen(open: boolean): void;
  getHost(): HTMLElement | null;
  dispose(): void;
}

function createNoopController(): OverlayController {
  return {
    show() {},
    setHistoryView() {},
    hide() {},
    toggle() {},
    isVisible: () => false,
    isPanelOpen: () => false,
    setPanelOpen() {},
    getHost: () => null,
    dispose() {},
  };
}

function isLiveViewportComparable(diff: Diff, win: Window | null): boolean {
  if (!diff.comparable) {
    return false;
  }
  if (win === null) {
    return true;
  }
  return (
    Math.abs(win.innerWidth - diff.afterViewport.width) <= LIVE_VIEWPORT_TOLERANCE_PX &&
    Math.abs(win.innerHeight - diff.afterViewport.height) <= LIVE_VIEWPORT_TOLERANCE_PX
  );
}

function reconcileSelectedGroupId(
  diff: Diff | null,
  grouped: GroupedDiff | null,
  activeKinds: ReadonlySet<ChangeKind>,
  currentSelectedId: string | null,
  panelOpen: boolean,
): string | null {
  if (diff === null || grouped === null) {
    return null;
  }
  const existing = findGroupById(grouped, currentSelectedId);
  if (existing !== null && groupMatchesFilter(existing, activeKinds, diff.comparable)) {
    return existing.id;
  }
  if (!panelOpen) {
    return null;
  }
  const firstPrimary = grouped.primary.find((group) =>
    groupMatchesFilter(group, activeKinds, diff.comparable),
  );
  if (firstPrimary !== undefined) {
    return firstPrimary.id;
  }
  if (activeKinds.has('moved')) {
    return grouped.uniformShifts[0]?.items[0]?.id ?? null;
  }
  return null;
}

function pruneFlaggedGroupIds(
  flagged: Set<string>,
  grouped: GroupedDiff | null,
  comparable: boolean,
): void {
  if (grouped === null) {
    flagged.clear();
    return;
  }
  const primary = comparable
    ? grouped.primary
    : grouped.primary.filter((item) => item.primaryKind !== 'removed');
  const validIds = new Set<string>([
    ...primary.map((item) => item.id),
    ...grouped.uniformShifts.flatMap((cluster) => cluster.items.map((item) => item.id)),
  ]);
  for (const id of [...flagged]) {
    if (!validIds.has(id)) {
      flagged.delete(id);
    }
  }
}

function applyKindFilter(activeKinds: Set<ChangeKind>, filter: ChangeKind | 'all'): void {
  if (filter === 'all') {
    for (const kind of ALL_CHANGE_KINDS) {
      activeKinds.add(kind);
    }
    return;
  }
  if (activeKinds.size === 1 && activeKinds.has(filter)) {
    for (const kind of ALL_CHANGE_KINDS) {
      activeKinds.add(kind);
    }
    return;
  }
  activeKinds.clear();
  activeKinds.add(filter);
}

function copyTextToClipboard(
  win: Window | null,
  text: string,
  onResult: (ok: boolean) => void,
): void {
  const clipboard = win?.navigator.clipboard;
  if (clipboard === undefined) {
    onResult(false);
    return;
  }
  clipboard.writeText(text).then(
    () => onResult(true),
    () => onResult(false),
  );
}

export function mountOverlay(options?: OverlayOptions): OverlayController {
  if (typeof document === 'undefined') {
    return createNoopController();
  }
  // Beside <body>, not in it: one child more there changes what `:last-child` means to the page.
  const container = options?.container ?? document.documentElement;
  if (container === null) {
    return createNoopController();
  }
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  let host: HTMLDivElement | null = doc.createElement('div');
  host.setAttribute('data-miga-overlay', 'true');
  const shadow = host.attachShadow({ mode: 'open' });
  // Not a <style>: the security policy of the page (`style-src`) can forbid those.
  const styles = new (win ?? globalThis).CSSStyleSheet();
  styles.replaceSync(buildOverlayStyles(options?.theme));
  shadow.adoptedStyleSheets = [styles];
  const svgLayer = doc.createElementNS(SVG_NS, 'svg');
  svgLayer.setAttribute('class', 'miga-arrows');
  svgLayer.setAttribute('aria-hidden', 'true');
  svgLayer.style.display = 'none';
  const marksLayer = doc.createElement('div');
  marksLayer.className = 'miga-marks';
  marksLayer.dataset.migaMarks = 'true';
  marksLayer.hidden = true;
  const marksWorld = doc.createElement('div');
  marksWorld.className = 'miga-marks-world';
  marksLayer.append(marksWorld);

  const activeKinds = new Set<ChangeKind>(ALL_CHANGE_KINDS);
  const flaggedGroupIds = new Set<string>();
  let currentDiff: Diff | null = null;
  let currentGrouped: GroupedDiff | null = null;
  let currentHistory: PanelHistoryState | null = null;
  let visible = false;
  let panelOpen = options?.initialOpen ?? false;
  let selectedGroupId: string | null = null;
  let hoveredGroupIds: readonly string[] | null = null;
  let rafId: number | null = null;
  let renderedScrollX = 0;
  let renderedScrollY = 0;
  let lastScrollX = win !== null ? win.scrollX : 0;
  let lastScrollY = win !== null ? win.scrollY : 0;
  let pendingResize = false;
  let disposed = false;

  const getSelectedGroupIds = (): ReadonlySet<string> | undefined => {
    if (hoveredGroupIds !== null && hoveredGroupIds.length > 0) {
      return new Set(hoveredGroupIds);
    }
    if (panelOpen && selectedGroupId !== null) {
      return new Set([selectedGroupId]);
    }
    return undefined;
  };

  const resetWorldTransform = (): void => {
    marksWorld.style.transform = '';
    svgLayer.style.transform = '';
  };

  const renderMarks = (): void => {
    if (disposed || currentDiff === null) {
      marksWorld.replaceChildren();
      svgLayer.replaceChildren();
      resetWorldTransform();
      marksLayer.hidden = true;
      svgLayer.style.display = 'none';
      return;
    }
    const scrollX = win !== null ? win.scrollX : 0;
    const scrollY = win !== null ? win.scrollY : 0;
    renderedScrollX = scrollX;
    renderedScrollY = scrollY;
    lastScrollX = scrollX;
    lastScrollY = scrollY;
    resetWorldTransform();
    const selectedGroupIds = getSelectedGroupIds();
    renderMarksLayer(marksWorld, svgLayer, currentDiff, {
      visible,
      activeKinds,
      comparable: isLiveViewportComparable(currentDiff, win),
      grouped: currentGrouped,
      selectedId: null,
      ...(selectedGroupIds !== undefined ? { selectedGroupIds } : {}),
      historicalMode: currentHistory?.isHistorical === true && !currentHistory.comparingToBaseline,
      scrollX,
      scrollY,
      viewportWidth: win !== null ? win.innerWidth : 0,
      viewportHeight: win !== null ? win.innerHeight : 0,
    });
    marksLayer.hidden = marksWorld.hidden;
    marksLayer.classList.toggle(
      'miga-marks-has-selection',
      marksWorld.classList.contains('miga-marks-has-selection'),
    );
  };

  const syncScrollFrame = (): void => {
    rafId = null;
    if (disposed || !visible || currentDiff === null || win === null) {
      return;
    }
    if (pendingResize) {
      pendingResize = false;
      renderMarks();
      return;
    }
    const scrollX = win.scrollX;
    const scrollY = win.scrollY;
    if (scrollX === lastScrollX && scrollY === lastScrollY) {
      return;
    }
    lastScrollX = scrollX;
    lastScrollY = scrollY;
    const dx = renderedScrollX - scrollX;
    const dy = renderedScrollY - scrollY;
    // GPU-composited scroll keeps 60–120fps; re-cull DOM only after scrolling past half a screen.
    if (Math.abs(dx) > 480 || Math.abs(dy) > 480) {
      renderMarks();
      return;
    }
    const transform = `translate3d(${dx}px, ${dy}px, 0)`;
    marksWorld.style.transform = transform;
    svgLayer.style.transform = transform;
  };

  const scheduleScrollSync = (event: Event): void => {
    if (disposed || !visible || currentDiff === null) {
      return;
    }
    // Ignore nested scrollable containers (such as the inspector list itself).
    if (
      event.target !== doc &&
      event.target !== doc.documentElement &&
      event.target !== doc.body &&
      event.target !== win
    ) {
      return;
    }
    if (win === null) {
      renderMarks();
      return;
    }
    if (rafId !== null) {
      return;
    }
    rafId = win.requestAnimationFrame(syncScrollFrame);
  };

  const scheduleResizeRedraw = (): void => {
    if (disposed || !visible || currentDiff === null) {
      return;
    }
    if (win === null) {
      renderMarks();
      return;
    }
    pendingResize = true;
    if (rafId !== null) {
      return;
    }
    rafId = win.requestAnimationFrame(syncScrollFrame);
  };

  const historyCallbacks = options?.historyCallbacks;
  const panel = createInspectorPanel(doc, {
    onToggleMarks: () => {
      visible = !visible;
      syncAll();
    },
    onTogglePanel: () => {
      panelOpen = !panelOpen;
      if (panelOpen && selectedGroupId === null) {
        selectedGroupId = reconcileSelectedGroupId(
          currentDiff,
          currentGrouped,
          activeKinds,
          selectedGroupId,
          true,
        );
      }
      syncAll();
      if (panelOpen) {
        panel.focusDrawer();
      }
    },
    onSetFilter: (filter) => {
      applyKindFilter(activeKinds, filter);
      hoveredGroupIds = null;
      selectedGroupId = reconcileSelectedGroupId(
        currentDiff,
        currentGrouped,
        activeKinds,
        selectedGroupId,
        panelOpen,
      );
      syncAll();
    },
    onSelectGroup: (groupId) => {
      hoveredGroupIds = null;
      selectedGroupId = groupId;
      syncAll();
    },
    onHoverGroup: (groupIds) => {
      const next = groupIds === null ? null : typeof groupIds === 'string' ? [groupIds] : groupIds;
      const same =
        hoveredGroupIds === next ||
        (hoveredGroupIds !== null &&
          next !== null &&
          hoveredGroupIds.length === next.length &&
          hoveredGroupIds.every((id, idx) => id === next[idx]));
      if (same) {
        return;
      }
      hoveredGroupIds = next;
      renderMarks();
    },
    onToggleFlag: (groupId) => {
      if (flaggedGroupIds.has(groupId)) {
        flaggedGroupIds.delete(groupId);
      } else {
        flaggedGroupIds.add(groupId);
      }
      syncPanel();
    },
    onCopyAgentPrompt: () => {
      if (currentDiff === null) {
        return;
      }
      const payload = exportAgentPrompt(currentDiff, { flaggedGroupIds });
      copyTextToClipboard(win, payload, (ok) => {
        if (disposed) {
          return;
        }
        panel.flashCopyStatus('agent', ok ? 'Copied!' : 'Unavailable');
      });
    },
    onCopyJson: () => {
      if (currentDiff === null) {
        return;
      }
      const payload = JSON.stringify(exportJsonReport(currentDiff), null, 2);
      copyTextToClipboard(win, payload, (ok) => {
        if (disposed) {
          return;
        }
        panel.flashCopyStatus('json', ok ? 'Copied!' : 'Unavailable');
      });
    },
    onClose: () => {
      panelOpen = false;
      hoveredGroupIds = null;
      syncAll();
    },
    ...(historyCallbacks?.onStepHistory !== undefined
      ? { onStepHistory: historyCallbacks.onStepHistory }
      : {}),
    ...(historyCallbacks?.onJumpLatest !== undefined
      ? { onJumpLatest: historyCallbacks.onJumpLatest }
      : {}),
    ...(historyCallbacks?.onToggleBaseline !== undefined
      ? { onToggleBaseline: historyCallbacks.onToggleBaseline }
      : {}),
  });

  const syncPanel = (): void => {
    if (disposed) {
      return;
    }
    panel.update({
      diff: currentDiff,
      grouped: currentGrouped,
      marksVisible: visible,
      open: panelOpen,
      activeKinds,
      selectedGroupId,
      flaggedGroupIds,
      history: currentHistory,
    });
  };

  const syncAll = (): void => {
    if (disposed) {
      return;
    }
    renderMarks();
    syncPanel();
  };

  shadow.append(svgLayer, marksLayer, panel.root);
  container.append(host);
  if (win !== null) {
    win.addEventListener('scroll', scheduleScrollSync, { passive: true });
    win.addEventListener('resize', scheduleResizeRedraw, { passive: true });
  }
  syncPanel();

  return {
    show(diff: Diff, meta?: OverlayShowMeta): void {
      if (disposed) {
        return;
      }
      currentDiff = diff;
      currentGrouped = groupDiffForReview(diff);
      if (meta?.history !== undefined) {
        currentHistory = meta.history;
      }
      visible = true;
      hoveredGroupIds = null;
      pruneFlaggedGroupIds(flaggedGroupIds, currentGrouped, diff.comparable);
      selectedGroupId = reconcileSelectedGroupId(
        diff,
        currentGrouped,
        activeKinds,
        selectedGroupId,
        panelOpen,
      );
      syncAll();
    },
    setHistoryView(history: PanelHistoryState | null): void {
      if (disposed) {
        return;
      }
      currentHistory = history;
      syncAll();
    },
    hide(): void {
      if (disposed) {
        return;
      }
      visible = false;
      panelOpen = false;
      syncAll();
    },
    toggle(): void {
      if (disposed) {
        return;
      }
      visible = !visible;
      syncAll();
    },
    isVisible: () => !disposed && visible,
    isPanelOpen: () => !disposed && panelOpen,
    setPanelOpen(open: boolean): void {
      if (disposed) {
        return;
      }
      panelOpen = open;
      if (panelOpen && selectedGroupId === null) {
        selectedGroupId = reconcileSelectedGroupId(
          currentDiff,
          currentGrouped,
          activeKinds,
          selectedGroupId,
          true,
        );
      }
      syncAll();
    },
    getHost: () => host,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      if (win !== null) {
        if (rafId !== null) {
          win.cancelAnimationFrame(rafId);
          rafId = null;
        }
        win.removeEventListener('scroll', scheduleScrollSync);
        win.removeEventListener('resize', scheduleResizeRedraw);
      }
      panel.dispose();
      host?.remove();
      host = null;
      currentDiff = null;
      currentGrouped = null;
      currentHistory = null;
      flaggedGroupIds.clear();
      visible = false;
      panelOpen = false;
      selectedGroupId = null;
      hoveredGroupIds = null;
    },
  };
}
