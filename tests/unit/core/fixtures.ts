import type {
  NodeRecord,
  Rect,
  Snapshot,
  StyleSnapshot,
  TruncationReport,
  ViewportMeta,
} from '@/core/types';

export const DEFAULT_STYLES: StyleSnapshot = {
  paddingTop: '0px',
  paddingRight: '0px',
  paddingBottom: '0px',
  paddingLeft: '0px',
  marginTop: '0px',
  marginRight: '0px',
  marginBottom: '0px',
  marginLeft: '0px',
  color: 'rgb(0, 0, 0)',
  backgroundColor: 'rgba(0, 0, 0, 0)',
  fontSize: '16px',
  borderRadius: '0px',
};

export const DEFAULT_VIEWPORT: ViewportMeta = {
  width: 1280,
  height: 800,
  scrollX: 0,
  scrollY: 0,
  devicePixelRatio: 1,
};

export function createStyles(overrides?: Partial<StyleSnapshot>): StyleSnapshot {
  return { ...DEFAULT_STYLES, ...overrides };
}

export function createRect(overrides?: Partial<Rect>): Rect {
  return { x: 0, y: 0, width: 100, height: 40, ...overrides };
}

export function createNode(overrides?: Partial<NodeRecord>): NodeRecord {
  const docRect = overrides?.docRect ?? createRect();
  const tag = overrides?.tag ?? 'div';
  const id = overrides?.id ?? 'n1';
  return {
    id,
    tag,
    parentId: null,
    siblingIndex: 0,
    migaKey: null,
    domId: null,
    nodeRefId: null,
    selector: `${tag}#${id}`,
    role: null,
    classes: [],
    docRect,
    viewportRect: overrides?.viewportRect ?? docRect,
    styles: overrides?.styles ?? DEFAULT_STYLES,
    structuralSignature: overrides?.structuralSignature ?? `path=${tag}|role=-|classes=`,
    ...overrides,
  };
}

export function createTruncation(
  capturedNodes: number,
  overrides?: Partial<TruncationReport>,
): TruncationReport {
  return {
    truncated: false,
    reason: 'none',
    capturedNodes,
    maxNodes: 2000,
    maxDepth: 32,
    elapsedMs: 1,
    ...overrides,
  };
}

export function createSnapshot(
  nodes: readonly NodeRecord[],
  overrides?: Partial<Omit<Snapshot, 'nodes'>>,
): Snapshot {
  return {
    capturedAtMs: 1000,
    viewport: DEFAULT_VIEWPORT,
    truncation: createTruncation(nodes.length),
    ...overrides,
    nodes,
  };
}
