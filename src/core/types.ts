// Pure immutable domain types for Miga snapshots, matching, diffs, and exported reports.

export const SCHEMA_VERSION = 1 as const;

export type SettleReason = 'manual' | 'settled' | 'timeout' | 'full-reload';

export type MatchConfidence = 'explicit-key' | 'unique-id' | 'node-ref' | 'heuristic';

export type ChangeKind = 'added' | 'removed' | 'moved' | 'resized' | 'style-changed';

export type IncomparableReason = 'full-reload' | 'viewport-changed';

export type TruncationReason = 'none' | 'max-nodes' | 'max-depth' | 'max-time';

/** Styles that children take from their parent. */
export const INHERITED_STYLES: ReadonlySet<string> = new Set([
  'color',
  'fontSize',
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'lineHeight',
  'letterSpacing',
  'textAlign',
  'textTransform',
  'textShadow',
  'listStyleType',
  'fill',
  'stroke',
  'cursor',
  'pointerEvents',
]);

export const WHITELISTED_STYLE_PROPS = [
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'color',
  'backgroundColor',
  'fontSize',
  'borderRadius',
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'lineHeight',
  'letterSpacing',
  'textAlign',
  'textTransform',
  'textDecorationLine',
  'textOverflow',
  'textShadow',
  'listStyleType',
  'opacity',
  'border',
  'outline',
  'boxShadow',
  'backgroundImage',
  'backgroundSize',
  'backgroundPosition',
  'filter',
  'backdropFilter',
  'mixBlendMode',
  'transform',
  'clipPath',
  'maskImage',
  'objectFit',
  'fill',
  'stroke',
  'position',
  'zIndex',
  'overflow',
  'cursor',
  'pointerEvents',
] as const;

export type WhitelistedStyleProp = (typeof WHITELISTED_STYLE_PROPS)[number];

/** A pseudo-element property. `content` is only `present` or `none`: its text is never read out. */
export type PseudoStyleProp =
  `::${'before' | 'after'} ${WhitelistedStyleProp | 'content' | 'width' | 'height' | 'inset'}`;

export type StyleProp = WhitelistedStyleProp | PseudoStyleProp;

type AlwaysCapturedProp =
  | `${'padding' | 'margin'}${'Top' | 'Right' | 'Bottom' | 'Left'}`
  | 'color'
  | 'backgroundColor'
  | 'fontSize'
  | 'borderRadius';

/** Any other property is missing where it cannot matter, e.g. `objectFit` on a paragraph. */
export type StyleSnapshot = Readonly<
  Record<AlwaysCapturedProp, string> & Partial<Record<StyleProp, string>>
>;

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ViewportMeta {
  readonly width: number;
  readonly height: number;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly devicePixelRatio: number;
}

/**
 * `position`: it never rests, but its size is its layout size and can be compared.
 * `size`: neither position nor size ever rests. `scroll` and `scroll-size`: the same two, but they
 * only change when the page scrolls.
 */
export type AnimatedGeometry = 'position' | 'size' | 'scroll' | 'scroll-size';

/** How a value that never rests reads in a report. */
export const ANIMATED_VALUE = '(animated)';

/** What drives a style without end. Its value depends on the instant or the scroll, not on an edit. */
export type LiveKind = 'time' | 'scroll';

export interface NodeRecord {
  readonly id: string;
  readonly tag: string;
  readonly parentId: string | null;
  readonly siblingIndex: number;
  readonly migaKey: string | null;
  readonly domId: string | null;
  readonly nodeRefId: number | null;
  readonly selector: string;
  readonly role: string | null;
  readonly classes: readonly string[];
  readonly docRect: Rect;
  readonly viewportRect: Rect;
  readonly styles: StyleSnapshot;
  readonly structuralSignature: string;
  /** What an animation without end leaves undecided: see `AnimatedGeometry`. */
  readonly animated?: AnimatedGeometry;
  /** Styles of this node that never rest. `styles` keeps the value they had at the capture. */
  readonly live?: Readonly<Record<string, LiveKind>>;
}

export interface TruncationReport {
  readonly truncated: boolean;
  readonly reason: TruncationReason;
  readonly capturedNodes: number;
  readonly maxNodes: number;
  readonly maxDepth: number;
  readonly elapsedMs: number;
}

export interface Snapshot {
  readonly capturedAtMs: number;
  readonly viewport: ViewportMeta;
  readonly nodes: readonly NodeRecord[];
  readonly truncation: TruncationReport;
}

export interface StyleDelta {
  readonly property: StyleProp;
  readonly before: string;
  readonly after: string;
}

export interface Change {
  readonly id: string;
  readonly kind: ChangeKind;
  readonly selector: string;
  readonly tag: string;
  readonly confidence: MatchConfidence | 'none';
  readonly before: NodeRecord | null;
  readonly after: NodeRecord | null;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
  readonly styleDeltas: readonly StyleDelta[];
  readonly derivedFromAncestorId: string | null;
  readonly ambiguous: boolean;
}

export interface DiffSummary {
  readonly added: number;
  readonly removed: number;
  readonly moved: number;
  readonly resized: number;
  readonly styleChanged: number;
  readonly derivedShifts: number;
  /** Inherited style changes that only repeat an ancestor's; left out of `styleChanged` and `total`. */
  readonly derivedStyles: number;
  readonly total: number;
}

export interface Diff {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly settleReason: SettleReason;
  readonly comparable: boolean;
  readonly incomparableReason: IncomparableReason | null;
  readonly beforeViewport: ViewportMeta;
  readonly afterViewport: ViewportMeta;
  readonly beforeTruncation: TruncationReport;
  readonly afterTruncation: TruncationReport;
  readonly changes: readonly Change[];
  readonly summary: DiffSummary;
}

export interface DiffOptions {
  readonly geometryTolerancePx?: number;
  readonly settleReason?: SettleReason;
  readonly viewportTolerancePx?: number;
}

export interface ExportChange {
  readonly id: string;
  readonly kind: ChangeKind;
  readonly selector: string;
  readonly tag: string;
  readonly confidence: MatchConfidence | 'none';
  readonly beforeDocRect: Rect | null;
  readonly afterDocRect: Rect | null;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
  readonly styleDeltas: readonly StyleDelta[];
  readonly derivedFromAncestorId: string | null;
  readonly ambiguous: boolean;
}

export interface ExportReport {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly settleReason: SettleReason;
  readonly comparable: boolean;
  readonly incomparableReason: IncomparableReason | null;
  readonly beforeViewport: ViewportMeta;
  readonly afterViewport: ViewportMeta;
  readonly beforeTruncation: TruncationReport;
  readonly afterTruncation: TruncationReport;
  readonly summary: DiffSummary;
  readonly changes: readonly ExportChange[];
}
