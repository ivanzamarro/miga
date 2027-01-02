// Isolated Shadow DOM stylesheet builder for Miga's Playful Editorial floating inspector.

export interface OverlayTheme {
  readonly added?: string;
  readonly removed?: string;
  readonly moved?: string;
  readonly resized?: string;
  readonly styleChanged?: string;
}

export const DEFAULT_OVERLAY_THEME: Readonly<Required<OverlayTheme>> = {
  added: '#5f7416',
  removed: '#b84735',
  moved: '#3d5a99',
  resized: '#8a5e06',
  styleChanged: '#1f7a6e',
};

const DEFAULT_EDITORIAL_FILLS = {
  added: '#d9ea76',
  removed: '#f3a494',
  moved: '#b3c4e8',
  resized: '#f7cd64',
  styleChanged: '#b7e4d8',
} as const;

const SAFE_CSS_COLOR_RE =
  /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]{3,20}$|^(?:rgba?|hsla?|oklch|oklab)\([0-9.,%\s/+-]+\)$/;

function sanitizeColor(value: string | undefined, fallback: string): string {
  if (value === undefined) {
    return fallback;
  }
  const trimmed = value.trim();
  return SAFE_CSS_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

function resolveColorAndFill(
  override: string | undefined,
  defaultStroke: string,
  defaultFill: string,
  cssVarName: string,
): { readonly stroke: string; readonly fill: string } {
  const stroke = sanitizeColor(override, defaultStroke);
  const fill =
    stroke === defaultStroke
      ? defaultFill
      : `color-mix(in srgb, var(${cssVarName}) 30%, var(--miga-paper-crisp))`;
  return { stroke, fill };
}

export function buildOverlayStyles(theme?: OverlayTheme): string {
  const added = resolveColorAndFill(
    theme?.added,
    DEFAULT_OVERLAY_THEME.added,
    DEFAULT_EDITORIAL_FILLS.added,
    '--miga-added',
  );
  const removed = resolveColorAndFill(
    theme?.removed,
    DEFAULT_OVERLAY_THEME.removed,
    DEFAULT_EDITORIAL_FILLS.removed,
    '--miga-removed',
  );
  const moved = resolveColorAndFill(
    theme?.moved,
    DEFAULT_OVERLAY_THEME.moved,
    DEFAULT_EDITORIAL_FILLS.moved,
    '--miga-moved',
  );
  const resized = resolveColorAndFill(
    theme?.resized,
    DEFAULT_OVERLAY_THEME.resized,
    DEFAULT_EDITORIAL_FILLS.resized,
    '--miga-resized',
  );
  const styleChanged = resolveColorAndFill(
    theme?.styleChanged,
    DEFAULT_OVERLAY_THEME.styleChanged,
    DEFAULT_EDITORIAL_FILLS.styleChanged,
    '--miga-style',
  );

  // Out of the page's layout: as an item of a grid or flex container, the host would move the app.
  // `!important` wins over the page here. Not `fixed`, which would put every layer in one stack.
  return `:host {
  all: initial !important;
  position: absolute !important;
  top: 0 !important;
  left: 0 !important;
  --miga-scale: 1;
  --miga-added: ${added.stroke};
  --miga-removed: ${removed.stroke};
  --miga-moved: ${moved.stroke};
  --miga-resized: ${resized.stroke};
  --miga-style: ${styleChanged.stroke};
  --miga-added-fill: ${added.fill};
  --miga-removed-fill: ${removed.fill};
  --miga-moved-fill: ${moved.fill};
  --miga-resized-fill: ${resized.fill};
  --miga-style-fill: ${styleChanged.fill};
  --miga-paper: #f8f3e6;
  --miga-paper-crisp: #fffdf8;
  --miga-paper-warm: #efe8d5;
  --miga-ink: #252820;
  --miga-muted: #505448;
  --miga-subtle: #63675b;
  --miga-rule: rgba(37, 40, 32, 0.16);
  --miga-lime: #d9ea76;
  --miga-coral: #f3a494;
  --miga-butter: #f7cd64;
  --miga-blue: #b3c4e8;
  --miga-sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  --miga-mono: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Monaco, Consolas, monospace;
  --miga-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --miga-ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
  font-family: var(--miga-sans) !important;
  color-scheme: light !important;
}
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
.miga-marks, .miga-arrows {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483646;
  contain: layout style;
}
.miga-marks { overflow: hidden; }
.miga-marks-world {
  position: absolute;
  inset: 0;
  pointer-events: none;
  will-change: transform;
}
.miga-arrows { width: 100%; height: 100%; overflow: visible; will-change: transform; }
.miga-box {
  position: absolute;
  pointer-events: none;
  border-radius: 6px;
  border: 1.5px dashed currentColor;
  box-shadow: 0 0 0 1px rgba(255, 253, 248, 0.72);
  contain: layout style;
  transition: opacity 140ms var(--miga-ease-out);
}
.miga-box-added {
  color: var(--miga-added);
  background: color-mix(in srgb, var(--miga-added-fill) 14%, transparent);
}
.miga-box-moved {
  color: var(--miga-moved);
  border-style: solid;
  background: color-mix(in srgb, var(--miga-moved-fill) 12%, transparent);
}
.miga-box-resized {
  color: var(--miga-resized);
  background: color-mix(in srgb, var(--miga-resized-fill) 12%, transparent);
}
.miga-box-style-changed {
  color: var(--miga-style);
  background: color-mix(in srgb, var(--miga-style-fill) 8%, transparent);
}
.miga-box-removed {
  color: var(--miga-removed);
  background: repeating-linear-gradient(
    -45deg,
    color-mix(in srgb, var(--miga-removed-fill) 24%, transparent) 0 4px,
    transparent 4px 9px
  );
}
.miga-box-origin {
  color: var(--miga-moved);
  border-width: 1.5px;
  background: color-mix(in srgb, var(--miga-moved-fill) 10%, transparent);
}
.miga-box-selected {
  z-index: 2;
  border-width: 2px;
  border-style: solid;
  box-shadow: 0 0 0 2px var(--miga-paper-crisp), 0 0 0 4px var(--miga-ink);
}
.miga-count-added { color: var(--miga-added); }
.miga-count-removed { color: var(--miga-removed); }
.miga-count-moved { color: var(--miga-moved); }
.miga-count-resized { color: var(--miga-resized); }
.miga-count-style-changed { color: var(--miga-style); }
.miga-marks-has-selection .miga-box:not(.miga-box-selected):not(.miga-box-origin-selected),
.miga-marks-has-selection .miga-badge:not(.miga-badge-selected),
.miga-arrows-has-selection .miga-arrow:not(.miga-arrow-selected) { opacity: 0.24; }
.miga-marks-has-selection .miga-badge-pip:not(.miga-badge-selected) { opacity: 0; }
.miga-arrow {
  filter: drop-shadow(0 0 1px rgba(255, 253, 248, 0.92));
  transition: opacity 140ms var(--miga-ease-out);
}
.miga-arrow-line {
  fill: none;
  stroke: var(--miga-moved);
  stroke-width: 2;
  stroke-linecap: round;
}
.miga-arrow-selected .miga-arrow-line { stroke-width: 2.5; }
.miga-arrow-dot, .miga-arrow-head { fill: var(--miga-moved); }
.miga-badge, .miga-pill-counts, .miga-settle-label, .miga-chip, .miga-row-tag, .miga-row-sym, .miga-delta-val, .miga-history-step, .miga-tech-code, .miga-meta-tag, .miga-kbd-hint {
  font-family: var(--miga-mono);
  font-variant-numeric: tabular-nums;
}
.miga-badge, .miga-badge-text, .miga-pill-total, .miga-title, .miga-row-label, .miga-row-chips, .miga-detail-title, .miga-tech-code {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.miga-badge {
  position: absolute;
  pointer-events: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 240px;
  padding: 3px 9px;
  border-radius: 7px;
  background: var(--miga-paper-crisp);
  color: var(--miga-ink);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.2;
  border: 1.5px solid var(--miga-ink);
  box-shadow: 0 0 0 1px rgba(248, 243, 230, 0.85), 2px 2px 0 var(--miga-ink);
  contain: layout style;
  transition: opacity 140ms var(--miga-ease-out);
}
.miga-badge-added { background: var(--miga-added-fill); }
.miga-badge-removed { background: var(--miga-removed-fill); }
.miga-badge-moved { background: var(--miga-moved-fill); }
.miga-badge-resized { background: var(--miga-resized-fill); }
.miga-badge-style-changed { background: var(--miga-style-fill); }
.miga-badge-pip {
  width: 18px;
  height: 18px;
  padding: 0;
  justify-content: center;
  border-radius: 5px;
  font-size: 11px;
  line-height: 1;
  box-shadow: 1.5px 1.5px 0 var(--miga-ink);
}
.miga-badge-selected {
  z-index: 3;
  box-shadow: 0 0 0 2px var(--miga-paper-crisp), 3px 3px 0 var(--miga-ink);
}
.miga-badge-sym { font-weight: 700; }
.miga-dock {
  position: fixed;
  bottom: 16px;
  right: 16px;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  color: var(--miga-ink);
  font-family: var(--miga-sans);
  font-size: calc(13.5px * var(--miga-scale));
  line-height: 1.48;
  -webkit-font-smoothing: antialiased;
}
.miga-pill {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 6px 9px 6px 12px;
  border-radius: 12px;
  background: var(--miga-paper);
  border: 1.5px solid var(--miga-ink);
  box-shadow: 0 0 0 1.5px rgba(248, 243, 230, 0.92), 3px 3px 0 var(--miga-ink);
  contain: layout style;
}
.miga-brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  overflow: hidden;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.miga-emblem { width: 20px; height: 18px; flex-shrink: 0; }
.miga-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
  border: 1.25px solid var(--miga-ink);
  background: var(--miga-paper-warm);
}
.miga-dot-settled { background: var(--miga-lime); }
.miga-dot-manual { background: var(--miga-blue); }
.miga-dot-timeout { background: var(--miga-butter); }
.miga-dot-full-reload { background: var(--miga-coral); }
.miga-pill-total { font-size: calc(13px * var(--miga-scale)); font-weight: 700; color: var(--miga-ink); }
.miga-pill-counts { display: inline-flex; align-items: center; gap: 7px; font-size: calc(12px * var(--miga-scale)); font-weight: 600; }
.miga-sep { width: 1.5px; height: 16px; background: var(--miga-rule); }
.miga-btn {
  appearance: none;
  border: 1.5px solid var(--miga-ink);
  margin: 0;
  padding: 5px 10px;
  border-radius: 8px;
  background: var(--miga-paper-crisp);
  color: var(--miga-ink);
  font-family: var(--miga-sans);
  font-size: calc(12.5px * var(--miga-scale));
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 2px 2px 0 var(--miga-ink);
  transition: background-color 120ms var(--miga-ease-out), transform 100ms var(--miga-ease-out), box-shadow 100ms var(--miga-ease-out);
}
.miga-btn:hover:not(:disabled) { background: var(--miga-paper-warm); }
.miga-btn:active:not(:disabled) { transform: translate(1.5px, 1.5px); box-shadow: 0.5px 0.5px 0 var(--miga-ink); }
.miga-btn:disabled { opacity: 0.42; cursor: default; box-shadow: none; }
.miga-btn-primary, .miga-cta-agent { background: var(--miga-lime); color: var(--miga-ink); }
.miga-btn-primary:hover:not(:disabled), .miga-cta-agent:hover:not(:disabled) { background: var(--miga-butter); }
.miga-btn-quiet { background: var(--miga-paper-crisp); box-shadow: none; border-color: var(--miga-rule); color: var(--miga-muted); }
.miga-btn-quiet:hover:not(:disabled) { color: var(--miga-ink); border-color: var(--miga-ink); background: var(--miga-paper-warm); }
.miga-btn-icon { padding: 3px 7px; background: transparent; border-color: transparent; box-shadow: none; color: var(--miga-muted); }
.miga-btn-icon:hover:not(:disabled) { color: var(--miga-ink); background: var(--miga-paper-crisp); border-color: var(--miga-rule); }
.miga-cta-agent { font-weight: 700; }
.miga-drawer {
  position: relative;
  width: 440px;
  max-width: calc(100vw - 32px);
  max-height: min(640px, calc(100vh - 88px));
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  overflow: hidden;
  background: var(--miga-paper-crisp);
  border: 1.5px solid var(--miga-ink);
  box-shadow: 0 0 0 1.5px rgba(248, 243, 230, 0.92), 4px 4px 0 var(--miga-ink);
  contain: layout style;
  transform-origin: bottom right;
  animation: miga-pop 160ms var(--miga-ease-drawer) both;
}
.miga-drawer-floating { position: fixed; z-index: 2147483647; animation: none; }
.miga-drawer-dragging { will-change: right, bottom, width, height; }
.miga-resize-handle { position: absolute; z-index: 4; touch-action: none; transition: background-color 140ms var(--miga-ease-out); }
.miga-resize-handle:hover { background: color-mix(in srgb, var(--miga-blue) 55%, transparent); }
.miga-resize-left { top: 14px; bottom: 14px; left: 0; width: 6px; cursor: ew-resize; }
.miga-resize-top { left: 14px; right: 14px; top: 0; height: 6px; cursor: ns-resize; }
.miga-resize-corner { top: 0; left: 0; width: 14px; height: 14px; cursor: nwse-resize; border-top-left-radius: 14px; }
.miga-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  background: var(--miga-paper);
  border-bottom: 1.5px solid var(--miga-ink);
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.miga-drawer-dragging .miga-header { cursor: grabbing; }
.miga-header-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.miga-title { font-size: calc(14px * var(--miga-scale)); font-weight: 700; letter-spacing: -0.02em; }
.miga-settle-label { font-size: calc(11.5px * var(--miga-scale)); color: var(--miga-muted); display: inline-flex; align-items: center; gap: 5px; }
.miga-header-tools { display: flex; align-items: center; gap: 2px; flex-shrink: 0; }
.miga-scale-btn { padding: 3px 6px; font-size: calc(12px * var(--miga-scale)); }
.miga-history-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 14px;
  border-bottom: 1px solid var(--miga-rule);
  background: var(--miga-paper-warm);
}
.miga-history-stepper { display: inline-flex; align-items: center; gap: 4px; }
.miga-history-step { font-size: calc(12px * var(--miga-scale)); color: var(--miga-muted); font-weight: 600; padding: 0 5px; white-space: nowrap; }
.miga-baseline-btn[aria-pressed="true"] {
  background: var(--miga-butter);
  border-color: var(--miga-ink);
  color: var(--miga-ink);
}
.miga-history-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 14px;
  border-bottom: 1px solid var(--miga-rule);
  background: color-mix(in srgb, var(--miga-blue) 38%, var(--miga-paper));
  color: var(--miga-ink);
  font-size: calc(12px * var(--miga-scale));
  font-weight: 500;
}
.miga-notices {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--miga-rule);
  background: color-mix(in srgb, var(--miga-butter) 46%, var(--miga-paper));
  color: var(--miga-ink);
  font-size: calc(12px * var(--miga-scale));
  font-weight: 500;
}
.miga-filters {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
  gap: 5px;
  padding: 8px 12px;
  background: var(--miga-paper);
  border-bottom: 1px solid var(--miga-rule);
}
.miga-filters::-webkit-scrollbar { display: none; }
.miga-chip {
  appearance: none;
  flex-shrink: 0;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border-radius: 7px;
  border: 1.5px solid var(--miga-rule);
  background: var(--miga-paper-crisp);
  color: var(--miga-muted);
  font-size: calc(11.5px * var(--miga-scale));
  font-weight: 600;
  cursor: pointer;
  transition: background-color 120ms var(--miga-ease-out), border-color 120ms var(--miga-ease-out), color 120ms var(--miga-ease-out);
}
.miga-chip:hover { color: var(--miga-ink); border-color: var(--miga-ink); }
.miga-chip[aria-pressed="true"] {
  color: var(--miga-ink);
  background: var(--miga-lime);
  border-color: var(--miga-ink);
}
.miga-chip[aria-pressed="true"] > span { color: var(--miga-ink); }
.miga-list {
  flex: 1 1 auto;
  min-height: 76px;
  overflow-y: auto;
  padding: 8px;
  background: var(--miga-paper-crisp);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.miga-row-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  border-radius: 9px;
  padding-right: 6px;
  border: 1px solid transparent;
  transition: background-color 110ms var(--miga-ease-out), border-color 110ms var(--miga-ease-out);
}
.miga-row-wrap:hover { background: var(--miga-paper); }
.miga-row-wrap-selected {
  background: color-mix(in srgb, var(--miga-blue) 28%, var(--miga-paper-crisp));
  border-color: var(--miga-ink);
}
.miga-row-wrap-selected:hover { background: color-mix(in srgb, var(--miga-blue) 36%, var(--miga-paper-crisp)); }
.miga-row {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--miga-ink);
  flex: 1 1 auto;
  min-width: 0;
  text-align: left;
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  align-items: start;
  gap: 8px;
  padding: 8px 6px 8px 9px;
  border-radius: 9px;
  cursor: pointer;
  font-family: var(--miga-sans);
  font-size: calc(13.5px * var(--miga-scale));
  line-height: 1.4;
}
.miga-row-sym { font-weight: 700; font-size: calc(13.5px * var(--miga-scale)); text-align: center; line-height: 1.45; }
.miga-row-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.miga-row-head { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.miga-row-label { font-weight: 700; color: var(--miga-ink); }
.miga-row-tag { font-size: calc(11.5px * var(--miga-scale)); color: var(--miga-subtle); flex-shrink: 0; }
.miga-row-chips { font-size: calc(12px * var(--miga-scale)); color: var(--miga-muted); }
.miga-flag-btn {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 7px;
  font-size: calc(11.5px * var(--miga-scale));
  background: var(--miga-paper);
  border: 1px solid var(--miga-rule);
  box-shadow: none;
  color: var(--miga-muted);
}
.miga-flag-btn:hover { color: var(--miga-ink); border-color: var(--miga-ink); }
.miga-flag-btn[aria-pressed="true"] {
  background: var(--miga-coral);
  border: 1.5px solid var(--miga-ink);
  color: var(--miga-ink);
}
.miga-shift-group { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; }
.miga-shift-toggle {
  appearance: none;
  border: 1px dashed var(--miga-rule);
  background: var(--miga-paper);
  color: var(--miga-muted);
  text-align: left;
  width: 100%;
  padding: 7px 10px;
  border-radius: 8px;
  cursor: pointer;
  font-family: var(--miga-mono);
  font-size: calc(12px * var(--miga-scale));
  transition: background-color 110ms var(--miga-ease-out), color 110ms var(--miga-ease-out);
}
.miga-shift-toggle:hover { background: var(--miga-paper-warm); color: var(--miga-ink); }
.miga-shift-items { padding-left: 10px; display: flex; flex-direction: column; gap: 2px; }
.miga-empty { padding: 22px 14px; text-align: center; color: var(--miga-muted); font-size: calc(13px * var(--miga-scale)); }
.miga-detail-splitter {
  flex: 0 0 auto;
  height: 10px;
  cursor: ns-resize;
  border-top: 1.5px solid var(--miga-ink);
  background: var(--miga-paper);
  display: flex;
  align-items: center;
  justify-content: center;
  touch-action: none;
  user-select: none;
}
.miga-detail-splitter::before {
  content: "";
  width: 34px;
  height: 3px;
  border-radius: 999px;
  background: var(--miga-rule);
  transition: background-color 110ms var(--miga-ease-out);
}
.miga-detail-splitter:hover::before,
.miga-detail-splitter:focus-visible::before,
.miga-splitter-active::before {
  background: var(--miga-ink);
}
.miga-detail {
  flex: 0 0 auto;
  background: var(--miga-paper);
  padding: 6px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 240px;
  overflow-y: auto;
}
.miga-detail.miga-detail-resized {
  max-height: none;
}
.miga-detail-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.miga-detail-id { display: flex; align-items: center; gap: 8px; min-width: 0; }
.miga-detail-title { font-size: calc(14px * var(--miga-scale)); font-weight: 700; color: var(--miga-ink); }
.miga-kind-pill {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1.5px solid var(--miga-ink);
  font-size: calc(11.5px * var(--miga-scale));
  font-weight: 700;
  background: var(--miga-paper-crisp);
  color: var(--miga-ink);
}
.miga-kind-pill.miga-count-added { background: var(--miga-added-fill); color: var(--miga-ink); }
.miga-kind-pill.miga-count-removed { background: var(--miga-removed-fill); color: var(--miga-ink); }
.miga-kind-pill.miga-count-moved { background: var(--miga-moved-fill); color: var(--miga-ink); }
.miga-kind-pill.miga-count-resized { background: var(--miga-resized-fill); color: var(--miga-ink); }
.miga-kind-pill.miga-count-style-changed { background: var(--miga-style-fill); color: var(--miga-ink); }
.miga-delta-list { display: flex; flex-direction: column; gap: 6px; }
.miga-delta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: calc(12.5px * var(--miga-scale));
}
.miga-delta-name { color: var(--miga-muted); font-weight: 500; flex-shrink: 0; }
.miga-delta-val { display: inline-flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 6px; font-size: calc(12px * var(--miga-scale)); }
.miga-val-before, .miga-val-after {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 6px;
  color: var(--miga-ink);
  font-weight: 600;
}
.miga-val-before { background: color-mix(in srgb, var(--miga-removed-fill) 45%, var(--miga-paper-crisp)); border: 1px solid var(--miga-removed); }
.miga-val-after { background: color-mix(in srgb, var(--miga-added-fill) 60%, var(--miga-paper-crisp)); border: 1px solid var(--miga-added); }
.miga-val-arrow { color: var(--miga-subtle); font-weight: 700; }
.miga-val-diff { color: var(--miga-muted); }
.miga-swatch {
  position: relative;
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 3px;
  overflow: hidden;
  flex-shrink: 0;
  border: 1px solid var(--miga-ink);
  background: repeating-conic-gradient(#d4d0c5 0% 25%, #fffdf8 0% 50%) 50% / 6px 6px;
}
.miga-swatch-fill { position: absolute; inset: 0; }
.miga-tech { border-top: 1px solid var(--miga-rule); padding-top: 8px; }
.miga-tech summary {
  cursor: pointer;
  color: var(--miga-muted);
  font-size: calc(12px * var(--miga-scale));
  font-weight: 600;
  user-select: none;
}
.miga-tech summary:hover { color: var(--miga-ink); }
.miga-tech-body { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; font-size: calc(12px * var(--miga-scale)); }
.miga-tech-code { color: var(--miga-ink); font-size: calc(11.5px * var(--miga-scale)); }
.miga-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.miga-meta-tag {
  padding: 1px 7px;
  border-radius: 6px;
  font-size: calc(11px * var(--miga-scale));
  color: var(--miga-muted);
  background: var(--miga-paper-crisp);
  border: 1px solid var(--miga-rule);
}
.miga-meta-warn { color: var(--miga-ink); border-color: var(--miga-ink); background: var(--miga-butter); font-weight: 600; }
.miga-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  background: var(--miga-paper-warm);
  border-top: 1.5px solid var(--miga-ink);
}
.miga-footer-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.miga-kbd-hint { font-size: calc(11.5px * var(--miga-scale)); color: var(--miga-subtle); }
:focus-visible { outline: 2.5px solid #3d5a99; outline-offset: 2px; }
@keyframes miga-pop {
  from { opacity: 0; transform: translateY(6px) scale(0.97); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@media (max-width: 640px) {
  .miga-dock {
    left: 10px;
    right: 10px;
    bottom: 10px;
    gap: 8px;
  }
  .miga-pill {
    width: 100%;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px 6px 12px;
  }
  .miga-pill-counts, .miga-sep { display: none; }
  .miga-drawer {
    width: 100%;
    max-width: 100%;
    max-height: 54dvh;
    animation-duration: 140ms;
  }
  .miga-drawer-floating { right: auto !important; bottom: auto !important; width: 100% !important; }
  .miga-resize-left, .miga-resize-top, .miga-resize-corner { display: none; }
  .miga-detail { max-height: 150px; }
  .miga-kbd-hint { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; animation: none !important; }
}`;
}
