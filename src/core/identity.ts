// Deterministic structural signatures and unique-identity indexes for snapshot nodes.
import type { NodeRecord } from './types';

export interface StructuralSignatureInput {
  readonly tag: string;
  readonly ancestorTags: readonly string[];
  readonly role: string | null;
  readonly classes: readonly string[];
}

export interface IdentityIndex {
  readonly migaKeys: ReadonlyMap<string, NodeRecord>;
  readonly domIds: ReadonlyMap<string, NodeRecord>;
  readonly nodeRefs: ReadonlyMap<number, NodeRecord>;
}

export function computeStructuralSignature(input: StructuralSignatureInput): string {
  const normalizedTag = input.tag.trim().toLowerCase();
  const ancestors: string[] = [];
  for (const ancestor of input.ancestorTags) {
    const clean = ancestor.trim().toLowerCase();
    if (clean.length > 0) {
      ancestors.push(clean);
    }
  }
  ancestors.push(normalizedTag);
  const role =
    input.role !== null && input.role.trim().length > 0 ? input.role.trim().toLowerCase() : '-';
  const uniqueClasses = new Set<string>();
  for (const className of input.classes) {
    const clean = className.trim();
    if (clean.length > 0) {
      uniqueClasses.add(clean);
    }
  }
  const sortedClasses = [...uniqueClasses].sort().join('.');
  return `path=${ancestors.join('>')}|role=${role}|classes=${sortedClasses}`;
}

export function indexUniqueByKey<K extends string | number>(
  nodes: readonly NodeRecord[],
  readKey: (node: NodeRecord) => K | null,
): ReadonlyMap<K, NodeRecord> {
  const seen = new Set<K>();
  const unique = new Map<K, NodeRecord>();
  for (const node of nodes) {
    const key = readKey(node);
    if (key === null) {
      continue;
    }
    if (typeof key === 'string' && key.trim().length === 0) {
      continue;
    }
    if (seen.has(key)) {
      unique.delete(key);
      continue;
    }
    seen.add(key);
    unique.set(key, node);
  }
  return unique;
}

export function buildIdentityIndex(nodes: readonly NodeRecord[]): IdentityIndex {
  return {
    migaKeys: indexUniqueByKey(nodes, (node) => node.migaKey),
    domIds: indexUniqueByKey(nodes, (node) => node.domId),
    nodeRefs: indexUniqueByKey(nodes, (node) => node.nodeRefId),
  };
}
