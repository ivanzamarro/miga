import { describe, expect, it } from 'vitest';
import { buildIdentityIndex, computeStructuralSignature, indexUniqueByKey } from '@/core/identity';
import { createNode } from './fixtures';

describe('computeStructuralSignature', () => {
  it('builds a deterministic signature from normalized tag, ancestors, role, and sorted classes', () => {
    const input = {
      tag: 'Button',
      ancestorTags: ['Main', 'Section'],
      role: 'Button',
      classes: ['primary', 'btn', 'primary'],
    };

    const signature = computeStructuralSignature(input);

    expect(signature).toBe('path=main>section>button|role=button|classes=btn.primary');
  });

  it('produces identical signatures regardless of class order without mutating input arrays', () => {
    const classesA = ['z-card', 'a-card'];
    const classesB = ['a-card', 'z-card'];
    const ancestors = ['Body', 'Main'];

    const sigA = computeStructuralSignature({
      tag: 'article',
      ancestorTags: ancestors,
      role: null,
      classes: classesA,
    });
    const sigB = computeStructuralSignature({
      tag: 'article',
      ancestorTags: ancestors,
      role: null,
      classes: classesB,
    });

    expect(sigA).toBe(sigB);
    expect(classesA).toEqual(['z-card', 'a-card']);
    expect(ancestors).toEqual(['Body', 'Main']);
  });

  it('ignores blank class names and handles root elements without ancestors or role', () => {
    const signature = computeStructuralSignature({
      tag: 'div',
      ancestorTags: ['  ', ''],
      role: '   ',
      classes: [' ', '', 'card'],
    });

    expect(signature).toBe('path=div|role=-|classes=card');
  });
});

describe('indexUniqueByKey and buildIdentityIndex', () => {
  it('indexes keys that appear exactly once and excludes duplicate keys completely', () => {
    const uniqueNode = createNode({ id: 'n1', migaKey: 'hero' });
    const dupA = createNode({ id: 'n2', migaKey: 'item' });
    const dupB = createNode({ id: 'n3', migaKey: 'item' });
    const dupC = createNode({ id: 'n4', migaKey: 'item' });

    const map = indexUniqueByKey([uniqueNode, dupA, dupB, dupC], (node) => node.migaKey);

    expect(map.size).toBe(1);
    expect(map.get('hero')).toBe(uniqueNode);
    expect(map.has('item')).toBe(false);
  });

  it('ignores null and blank string keys when building identity indexes', () => {
    const blankKeyNode = createNode({ id: 'n1', migaKey: '   ', domId: '', nodeRefId: null });
    const validNode = createNode({ id: 'n2', migaKey: 'cta', domId: 'submit-btn', nodeRefId: 7 });

    const index = buildIdentityIndex([blankKeyNode, validNode]);

    expect(index.migaKeys.size).toBe(1);
    expect(index.migaKeys.get('cta')).toBe(validNode);
    expect(index.domIds.size).toBe(1);
    expect(index.domIds.get('submit-btn')).toBe(validNode);
    expect(index.nodeRefs.size).toBe(1);
    expect(index.nodeRefs.get(7)).toBe(validNode);
  });

  it('excludes duplicate domId and duplicate nodeRefId values from the identity index', () => {
    const a = createNode({ id: 'n1', domId: 'dup', nodeRefId: 42 });
    const b = createNode({ id: 'n2', domId: 'dup', nodeRefId: 42 });
    const c = createNode({ id: 'n3', domId: 'unique', nodeRefId: 99 });

    const index = buildIdentityIndex([a, b, c]);

    expect(index.domIds.has('dup')).toBe(false);
    expect(index.domIds.get('unique')).toBe(c);
    expect(index.nodeRefs.has(42)).toBe(false);
    expect(index.nodeRefs.get(99)).toBe(c);
  });
});
