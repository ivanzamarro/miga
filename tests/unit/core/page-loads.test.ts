// Two page loads share no references: what a page holds, and in which order, has to pair it.
import { describe, expect, it } from 'vitest';
import { computeStructuralSignature } from '@/core/identity';
import { matchNodes } from '@/core/match';
import type { NodeRecord, Rect } from '@/core/types';
import { createNode, createRect } from './fixtures';

/** `name` is the truth, which the matcher never sees. */
interface Block {
  readonly name: string;
  readonly tag?: string;
  readonly classes?: readonly string[];
  readonly domId?: string;
  readonly rect?: Partial<Rect>;
  readonly children?: readonly Block[];
}

function buildPage(side: string, blocks: readonly Block[]): NodeRecord[] {
  const nodes: NodeRecord[] = [];
  const visit = (block: Block, parentId: string | null, path: readonly string[]): void => {
    const { name, tag = 'div', classes = [], domId = null, rect, children = [] } = block;
    const id = `${side}-${name}`;
    nodes.push(
      createNode({
        id,
        tag,
        parentId,
        domId,
        classes,
        docRect: createRect(rect),
        structuralSignature: computeStructuralSignature({
          tag,
          ancestorTags: path,
          role: null,
          classes,
        }),
      }),
    );
    for (const child of children) {
      visit(child, id, [...path, tag]);
    }
  };
  visit({ name: 'body', tag: 'body', children: blocks }, null, []);
  return nodes;
}

function comparePages(before: readonly Block[], after: readonly Block[]) {
  const result = matchNodes(buildPage('b', before), buildPage('a', after));
  const nameOf = (node: NodeRecord): string => node.id.slice(2);
  return {
    pairs: Object.fromEntries(
      result.matched.map((pair) => [nameOf(pair.before), nameOf(pair.after)]),
    ),
    unsure: result.matched.filter((pair) => pair.ambiguous).map((pair) => nameOf(pair.before)),
    gone: result.unmatchedBefore.map(nameOf),
    added: result.unmatchedAfter.map(nameOf),
  };
}

const row = (name: string, y: number, rest: Partial<Block> = {}): Block => ({
  name,
  rect: { y, width: 600, height: 24 },
  ...rest,
});

describe('matchNodes between two page loads', () => {
  it('pairs the same page with itself, whatever its height', () => {
    const page = (height: number): Block[] => [
      { name: 'main', rect: { height }, children: [row('p', 0)] },
    ];

    const { pairs, unsure } = comparePages(page(400), page(4000));

    expect(pairs).toEqual({ body: 'body', main: 'main', p: 'p' });
    expect(unsure).toEqual([]);
  });

  it.each([':r1:', '«r1»', '_r_1_', 'radix-:r1:', 'base-ui-_R_1mja_'])(
    'does not trust an id that React numbered, such as %s',
    (domId) => {
      const first = { name: 'email', tag: 'input', domId, rect: { y: 40, width: 300 } };
      const second = { name: 'menu', tag: 'button', domId, rect: { y: 80, width: 90 } };

      const { pairs } = comparePages(
        [first, { ...second, domId: domId.replace('1', '2') }],
        [{ ...first, domId: domId.replace('1', '0') }, second],
      );

      expect(pairs).toEqual({ body: 'body', email: 'email', menu: 'menu' });
    },
  );

  it('follows a class that was renamed while the layout changed', () => {
    const page = (kind: string, size: number): Block[] =>
      ['one', 'two', 'three'].map((name, index) => ({
        name,
        classes: [kind],
        rect: { y: index * size, width: size, height: size },
        children: [
          { name: `${name}-title`, tag: 'h3', rect: { y: index * size, width: size / 2 } },
        ],
      }));

    const { pairs, unsure, gone } = comparePages(page('card', 200), page('tile', 260));

    expect(gone).toEqual([]);
    expect(Object.entries(pairs).every(([from, to]) => from === to)).toBe(true);
    expect(unsure).toEqual([]);
  });

  it('knows a block that got a wrapper, and one that lost it', () => {
    const hero = { name: 'hero', classes: ['hero'], children: [row('title', 0, { tag: 'h1' })] };
    const wrapped = { name: 'wrapper', children: [hero] };
    const footer = row('footer', 300, { tag: 'footer' });

    const got = comparePages([hero, footer], [wrapped, footer]);
    const lost = comparePages([wrapped, footer], [hero, footer]);

    expect(got).toMatchObject({ pairs: { hero: 'hero', title: 'title' }, added: ['wrapper'] });
    expect(lost).toMatchObject({ pairs: { hero: 'hero', title: 'title' }, gone: ['wrapper'] });
  });

  it('tells stretched cards apart by what is in them', () => {
    const cards = [1, 2, 3, 2, 1, 3].map(
      (lines, index): Block => ({
        name: `card${index}`,
        classes: ['card'],
        rect: { y: 0, height: 120 },
        children: [{ name: `text${index}`, tag: 'p', rect: { y: 0, height: lines * 20 } }],
      }),
    );

    const { pairs, gone, unsure } = comparePages(cards, cards.toSpliced(1, 1));

    expect(gone).toEqual(['card1', 'text1']);
    expect(Object.entries(pairs).every(([from, to]) => from === to)).toBe(true);
    expect(unsure).toEqual([]);
  });

  it('is not sure that two cards which swapped places were resized instead', () => {
    const card = (name: string, height: number): Block => ({
      name,
      classes: ['card'],
      rect: { width: 300, height: 200 },
      children: [{ name: `${name}-text`, tag: 'p', rect: { width: 260, height } }],
    });
    const [a, b, c] = [card('a', 24), card('b', 48), card('c', 72)];

    const { pairs, unsure } = comparePages([a, b, c], [b, a, c]);

    expect(pairs).toMatchObject({ a: 'b', b: 'a', c: 'c' });
    expect(unsure).toEqual(expect.arrayContaining(['a', 'b', 'a-text', 'b-text']));
    expect(unsure).not.toContain('c');
  });

  it('warns that what a block holds may live on when only its tag changed', () => {
    const block = (name: string, tag: string): Block => ({
      name,
      tag,
      children: [{ name: `${name}-box`, children: [row(`${name}-field`, 0)] }],
    });
    const [before, after] = [[block('form', 'form')], [block('section', 'section')]];

    const result = matchNodes(buildPage('b', before), buildPage('a', after));

    expect([...result.ambiguousBeforeIds]).toEqual(['b-form-box', 'b-form-field']);
    expect([...result.ambiguousAfterIds]).toEqual(['a-section-box', 'a-section-field']);

    // On a live page the references tell: those are other elements.
    const withRef = ([body, ...rest]: NodeRecord[]) => [
      { ...(body ?? createNode()), nodeRefId: 7, domId: 'app' },
      ...rest,
    ];
    const live = matchNodes(withRef(buildPage('b', before)), withRef(buildPage('a', after)));
    expect([...live.ambiguousBeforeIds, ...live.ambiguousAfterIds]).toEqual([]);
  });

  it('warns when a card that lost a part could also be a new one', () => {
    const card = (name: string, y: number, height: number, parts = ['h3', 'p']): Block => ({
      name,
      classes: ['card'],
      rect: { y, width: 300, height },
      children: parts.map((tag) => row(`${name}-${tag}`, y, { tag })),
    });
    const before = [0, 1, 2, 3, 4, 5].map((index) => card(`c${index}`, index * 100, 90));
    const after = ['c0', 'c1', 'c2', 'c3', 'new', 'c4', 'c5'].map((name, index) =>
      card(name, index * 130, 120, name === 'c1' ? ['h3'] : undefined),
    );

    const { pairs, unsure } = comparePages(before, after);

    const wrong = Object.keys(pairs).filter((name) => pairs[name] !== name);
    expect(wrong.length).toBeGreaterThan(0);
    expect(wrong.filter((name) => !unsure.includes(name))).toEqual([]);
  });

  it('keeps the order of a long list that moved by exactly one row', () => {
    const rows = Array.from({ length: 22 }, (_, index) => row(`r${index}`, index * 24));
    const moved = rows.map((item, index) => ({
      ...item,
      rect: { ...item.rect, y: (index - 1) * 24 },
    }));

    const { pairs, gone } = comparePages(
      [{ name: 'list', children: rows }],
      [{ name: 'list', children: moved.map((item) => ({ ...item, classes: ['new'] })) }],
    );

    expect(gone).toEqual([]);
    expect(pairs).toMatchObject({ r0: 'r0', r10: 'r10', r21: 'r21' });
  });

  it('keeps siblings on their side of one with an id, even when that one changed', () => {
    const list = (names: readonly string[], height: number): Block[] =>
      names.map((name, index) =>
        name === 'middle'
          ? { name, domId: 'middle', rect: { y: index * 24, width: 600, height } }
          : row(name, index * 24),
      );

    const { pairs, unsure } = comparePages(
      list(['a', 'b', 'middle', 'c'], 24),
      list(['a', 'middle', 'c', 'd'], 60),
    );

    expect(pairs).toMatchObject({ middle: 'middle', c: expect.stringMatching(/^[cd]$/) });
    expect(
      Object.keys(pairs).filter((name) => pairs[name] !== name && !unsure.includes(name)),
    ).toEqual([]);
  });

  it('finds a card that moved past others of its kind by what is in it', () => {
    const card = (name: string, index: number, parts: readonly string[]): Block => ({
      name,
      classes: ['card'],
      rect: { y: index * 100, width: 300, height: 90 },
      children: parts.map((tag) => row(`${name}-${tag}`, index * 100, { tag })),
    });
    const inside = { a: ['h3'], b: ['p'], c: ['img'], d: ['ul'], e: ['button'] };
    const page = (order: readonly (keyof typeof inside)[]): Block[] =>
      order.map((name, index) => card(name, index, inside[name]));

    const { pairs, gone, added } = comparePages(
      page(['a', 'b', 'c', 'd', 'e']),
      page(['b', 'c', 'd', 'e', 'a']),
    );

    expect([gone, added]).toEqual([[], []]);
    expect(pairs).toMatchObject({ a: 'a', 'a-h3': 'a-h3', b: 'b', e: 'e' });
  });

  it.each([
    ['first', ['r1', 'r2']],
    ['last', ['r0', 'r1']],
  ])('leaves equal rows where they are when the %s place empties', (_, left) => {
    const rows = ['r0', 'r1', 'r2'].map((name, index) => row(name, index * 24));

    const { pairs } = comparePages(
      rows,
      rows.filter(({ name }) => left.includes(name)),
    );

    expect(pairs).toEqual({
      body: 'body',
      ...Object.fromEntries(left.map((name) => [name, name])),
    });
  });

  it('is not sure that a block with another id is the same one', () => {
    const block = (name: string, height: number, inside: string): Block => ({
      name,
      domId: name,
      rect: { width: 600, height },
      children: [row(`${name}-${inside}`, 0, { tag: inside })],
    });

    const { pairs, unsure } = comparePages([block('offers', 90, 'ul')], [block('news', 140, 'p')]);

    expect(pairs.offers === undefined || unsure.includes('offers')).toBe(true);
  });

  it('is not sure that a block became another one just because they share a tag', () => {
    const page = (middle: Block): Block[] => [
      row('header', 0, { tag: 'header' }),
      middle,
      row('footer', 400, { tag: 'footer' }),
    ];
    const hero = {
      name: 'hero',
      tag: 'section',
      classes: ['hero'],
      rect: { y: 24, width: 800, height: 160 },
      children: [
        row('hero-title', 24, { tag: 'h1' }),
        row('hero-text', 80, { tag: 'p' }),
        row('hero-button', 120, { tag: 'button' }),
      ],
    };
    const faq = {
      name: 'faq',
      tag: 'section',
      classes: ['faq'],
      rect: { y: 24, width: 800, height: 200 },
      children: [
        row('faq-title', 24, { tag: 'h2' }),
        row('faq-text', 60, { tag: 'p', rect: { y: 60, width: 60, height: 24 } }),
        row('faq-list', 100, { tag: 'ul' }),
      ],
    };

    const { pairs, unsure } = comparePages(page(hero), page(faq));

    expect(pairs).toMatchObject({ header: 'header', footer: 'footer' });
    expect(Object.keys(pairs).filter((name) => pairs[name] !== name)).toEqual(unsure);
  });

  it('does not call the button of a new block the one a removed block had', () => {
    const block = (name: string, tag: string): Block => ({
      name,
      tag,
      children: [row(`${name}-button`, 0, { tag: 'button' })],
    });

    const { gone, added } = comparePages([block('offer', 'aside')], [block('help', 'nav')]);

    expect(gone).toEqual(['offer', 'offer-button']);
    expect(added).toEqual(['help', 'help-button']);
  });
});
