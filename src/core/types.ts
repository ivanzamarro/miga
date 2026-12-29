// Pure immutable domain types for Miga snapshots, matching, diffs, and exported reports.

export const SCHEMA_VERSION = 1 as const;

export type SettleReason = 'manual' | 'settled' | 'timeout' | 'full-reload';

export type MatchConfidence = 'explicit-key' | 'unique-id' | 'node-ref' | 'heuristic';

export type ChangeKind = 'added' | 'removed' | 'moved' | 'resized' | 'style-changed';

export type IncomparableReason = 'full-reload' | 'viewport-changed';

export type TruncationReason = 'none' | 'max-nodes' | 'max-depth' | 'max-time';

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
] as const;

export type WhitelistedStyleProp = (typeof WHITELISTED_STYLE_PROPS)[number];

export type StyleSnapshot = Readonly<Record<WhitelistedStyleProp, string>>;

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
  readonly property: WhitelistedStyleProp;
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
