// Nothing public may be an example that nobody runs, or a figure that nobody checks. The specs in
// tests/browser/ run the examples; here, one that they leave out fails.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MAX_DEPTH, DEFAULT_MAX_NODES, DEFAULT_MAX_TIME_MS } from '@/browser/capture';
import {
  compareSnapshots,
  createEditHistory,
  exportJsonReport,
  type Snapshot,
  WHITELISTED_STYLE_PROPS,
} from '@/core/index';
import { AGENT_SNIPPETS, SETUP_SNIPPETS, USE_CASE_RECIPES } from '../../site/examples';
import { createNode, createRect, createSnapshot, createTruncation } from './core/fixtures';

const ROOT = resolve(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

interface Block {
  readonly language: string;
  readonly code: string;
}

const readBlocks = (path: string): Block[] =>
  [...read(path).matchAll(/^( *)```(\w*)[^\n]*\n([\s\S]*?)^ *```$/gm)].map(
    ([, indent = '', language = '', code = '']) => ({
      language,
      code: code.replaceAll(new RegExp(`^${indent}`, 'gm'), '').trim(),
    }),
  );
// Whatever its label says: a block is code to run unless it is a command.
const isCode = ({ language }: Block): boolean => language !== 'bash';

// Only the workshop has docs/.
const GUIDE = 'docs/guides/agent-workflows.md';
const hasGuide = existsSync(resolve(ROOT, GUIDE));
const README = readBlocks('README.md');
const PAGE = read('site/index.html')
  .replaceAll('&lt;', '<')
  .replaceAll('&gt;', '>')
  .replaceAll('&amp;', '&');
const SPECS = readdirSync(resolve(ROOT, 'tests/browser'))
  .map((file) => read(`tests/browser/${file}`))
  .join('\n');
const RECIPE_CODE = USE_CASE_RECIPES.filter((recipe) => recipe.format === 'code').map(
  (recipe) => recipe.input,
);

// The source of each entry point that package.json offers.
const ENTRIES: Record<string, () => Promise<object>> = {
  'miga-ui': () => import('@/index'),
  'miga-ui/core': () => import('@/core/index'),
  'miga-ui/vite': () => import('@/adapters/vite'),
  'miga-ui/webpack': () => import('@/adapters/webpack'),
  'miga-ui/next': () => import('@/adapters/next'),
};

describe('public examples', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('runs every code example of the README in a browser spec', () => {
    const markers = [...SPECS.matchAll(/readExample\('([^']+)'\)/g)].map((call) => call[1] ?? '');
    const examples = README.filter(isCode);
    // A marker that two examples share says nothing about either.
    const runs = markers.filter(
      (marker) => examples.filter(({ code }) => code.includes(marker)).length === 1,
    );

    expect(examples.length).toBeGreaterThan(3);
    for (const { code } of examples) {
      expect(
        runs.some((marker) => code.includes(marker)),
        `No spec calls readExample() for this README example:\n${code}`,
      ).toBe(true);
    }
  });

  it('runs every recipe of the site and every folder of examples/ in a browser spec', () => {
    const wanted = [
      ...USE_CASE_RECIPES.map((recipe) => `findRecipe('${recipe.id}')`),
      ...readdirSync(resolve(ROOT, 'examples')).map((name) => `'examples/${name}'`),
    ];

    expect(wanted.filter((text) => !SPECS.includes(text))).toEqual([]);
  });

  it('has no other code in the README, the skill, the guide, or the site', () => {
    const known = [...README.map(({ code }) => code), AGENT_SNIPPETS.eval, ...RECIPE_CODE];
    const others = ['skills/miga/SKILL.md', ...(hasGuide ? [GUIDE] : [])]
      .flatMap(readBlocks)
      // The JSON sample of the guide has its own test below.
      .filter((block) => block.language !== 'json' && !known.includes(block.code));

    expect(others).toEqual([]);
    expect(Object.keys(AGENT_SNIPPETS)).toEqual(['eval', 'skill']);
    // A new one here needs a test that compares its text with what Miga really prints or runs.
    expect([...PAGE.matchAll(/<pre[^>]*>(?:<code id="([\w-]+)")?/g)].map((pre) => pre[1])).toEqual([
      'setup-snippet-code',
      'sample-brief',
      'recipe-input-code',
      'recipe-output-code',
      'agent-snippet-code',
    ]);
  });

  it('leaves Miga out of the Next.js config in production, whatever phase Next.js names', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const example = README.find(({ code }) => code.includes('withMiga'))?.code ?? '';
    const load = new Function(`${example.replace('export default', 'return')}`);

    // After a Turbopack build, `next start` of Next.js 15 asks again with the development phase.
    const config = await load()('phase-development-server');

    expect(config).toEqual({ reactStrictMode: true });
  });

  it('offers the types of each entry point to apps that do not read `exports`', () => {
    const { exports, types, typesVersions } = JSON.parse(read('package.json'));
    const entries = Object.entries<{ types: string }>(exports).filter(([name]) => name !== '.');

    expect(types).toBe(exports['.'].types);
    expect(typesVersions).toEqual({
      '*': Object.fromEntries(entries.map(([name, { types }]) => [name.slice(2), [types]])),
    });
  });

  it('names only commands that exist', () => {
    const { name, scripts } = JSON.parse(read('package.json'));
    const commands = README.filter(({ language }) => language === 'bash')
      .flatMap(({ code }) => code.split('\n'))
      .map((line) => line.replace(/\s*#.*$/, ''));

    for (const command of commands) {
      const script = /^pnpm run ([\w:]+)$/.exec(command)?.[1];
      expect(script === undefined ? [`pnpm add -D ${name}`] : Object.keys(scripts)).toContain(
        script ?? command,
      );
    }
  });

  it('sets Miga up on the site as the README does', () => {
    const readme = README.map(({ code }) => code);

    for (const [name, snippet] of Object.entries(SETUP_SNIPPETS)) {
      expect(readme, name).toContain(snippet);
    }
  });

  it('starts the site with the same examples that its tabs show', () => {
    expect(PAGE).toContain(`>${SETUP_SNIPPETS.vite}</code>`);
    expect(PAGE).toContain(`>${USE_CASE_RECIPES[0]?.input}</code>`);
    expect(PAGE).toContain(`>${USE_CASE_RECIPES[0]?.output}</code>`);
    expect(PAGE).toContain(`>${AGENT_SNIPPETS.eval}</code>`);
  });

  it('shows how to use each entry point, and imports only what it exports', async () => {
    const offered = Object.keys(JSON.parse(read('package.json')).exports);
    expect(Object.keys(ENTRIES).map((name) => name.replace('miga-ui', '.'))).toEqual(offered);
    const code = [...README.map((block) => block.code), ...RECIPE_CODE].join('\n');
    const imports = [
      ...code.matchAll(/import \{([^}]*)\} from '(miga[^']*)'/g),
      ...[...code.matchAll(/import\('(miga[^']*)'\)\.then\(\((\w+)\) => \2\.(\w+)/g)].map(
        ([all, entry, , name]) => [all, name, entry],
      ),
    ];

    expect([...new Set(imports.map(([, , entry]) => entry))].sort()).toEqual(
      Object.keys(ENTRIES).sort(),
    );
    for (const [, names = '', entry = ''] of imports) {
      const exported = Object.keys((await ENTRIES[entry]?.()) ?? {});
      const wanted = names.split(',').map((name) => name.trim());
      expect(exported, `names from '${entry}'`).toEqual(
        expect.arrayContaining(wanted.filter((name) => name !== '' && !name.startsWith('type '))),
      );
    }
  });

  it('gives a production build the same names as in development, and nothing else', async () => {
    const development = await import('@/adapters/next');
    const production = await import('@/adapters/next-production');

    expect(Object.keys(production).sort()).toEqual(Object.keys(development).sort());
    expect(read('src/adapters/next-production.ts')).not.toMatch(/^import (?!type )/m);
  });
});

describe('public figures', () => {
  const TEXTS = [
    'README.md',
    'site/index.html',
    'site/examples.ts',
    'skills/miga/SKILL.md',
    ...(hasGuide ? [GUIDE] : []),
  ];
  const readFigures = (path: string, figure: RegExp): number[] =>
    [...read(path).matchAll(figure)].map((found) => Number(found[1]?.replace(',', '')));

  it('counts the styles that Miga compares', () => {
    for (const path of TEXTS) {
      const figures = readFigures(path, /\b(\d+) (?:(?:\w+ ){0,2}styles?|in total)\b/g);
      expect([...new Set(figures)], path).toEqual([WHITELISTED_STYLE_PROPS.length]);
    }
  });

  it('states the real limits', () => {
    expect(read('README.md')).toContain(
      `up to ${DEFAULT_MAX_NODES} elements, ${DEFAULT_MAX_DEPTH} levels, and ${DEFAULT_MAX_TIME_MS} ms per capture`,
    );
    for (const path of TEXTS) {
      const nodes = readFigures(
        path,
        /(?:up to `?|maxNodes`? \(`?)([\d,]+)(?:`? (?:\w+ ){0,2}(?:nodes|elements)|`?\))/g,
      );
      expect(
        nodes.filter((count) => count !== DEFAULT_MAX_NODES),
        path,
      ).toEqual([]);
      const edits = readFigures(path, /\b(\d+)-edit history/g);
      expect(
        edits.filter((count) => count !== createEditHistory().maxEntries),
        path,
      ).toEqual([]);
    }
  });

  it.runIf(hasGuide)('shows in the guide the report that a taller button gives', () => {
    const capture = (height: number, elapsedMs: number): Snapshot =>
      createSnapshot(
        [
          createNode({
            id: 'node-4',
            tag: 'button',
            migaKey: 'checkout-btn',
            selector: 'button[data-miga-key="checkout-btn"]',
            docRect: createRect({ x: 24, y: 180, width: 180, height }),
          }),
        ],
        {
          truncation: createTruncation(42, {
            maxNodes: DEFAULT_MAX_NODES,
            maxDepth: DEFAULT_MAX_DEPTH,
            elapsedMs,
          }),
        },
      );
    const report = exportJsonReport(
      compareSnapshots(capture(40, 1.2), capture(56, 1.1), { settleReason: 'settled' }),
    );
    const sample = readBlocks(GUIDE).find(({ language }) => language === 'json');

    expect(JSON.parse(sample?.code ?? '{}')).toEqual(JSON.parse(JSON.stringify(report)));
  });

  it('links only to parts of the page that exist', () => {
    const targets = [...PAGE.matchAll(/href="#([^"]+)"/g)].map((link) => link[1]);

    expect(targets.length).toBeGreaterThan(3);
    expect(targets.filter((id) => !PAGE.includes(`id="${id}"`))).toEqual([]);
  });
});
