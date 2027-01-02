import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');
// The public repository has no docs/, so the guide is only there to compare in the workshop.
const COPIES = [
  ...(existsSync(resolve(ROOT, 'docs')) ? ['docs/guides/agent-workflows.md'] : []),
  'site/index.html',
  'site/examples.ts',
];

function extractSnippet(text: string): string {
  const plain = text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  const snippet = /\(async \(seen\) => \{[\s\S]*?\}\)\(0\)/.exec(plain)?.[0] ?? '';
  return snippet
    .split('\n')
    .map((line) => line.replace(/^\s*'?\s*/, '').replace(/',$/, ''))
    .join('\n');
}

describe('agent eval snippet', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is the same in the skill, the guide, and the site', () => {
    const skill = extractSnippet(read('skills/miga/SKILL.md'));
    expect(skill).toContain('getCumulativePrompt');
    for (const path of COPIES) {
      expect(extractSnippet(read(path)), path).toBe(skill);
    }
  });

  it('gives up after about 5 s even when a hidden tab slows its timers down', async () => {
    vi.useFakeTimers();
    const fakeTimeout = globalThis.setTimeout;
    vi.stubGlobal('setTimeout', (run: () => void, ms: number) =>
      fakeTimeout(run, Math.max(ms, 1000)),
    );
    vi.stubGlobal('__MIGA__', {
      getStatus: () => ({ update: { pending: true, count: 0 } }),
      getLastPrompt: () => null,
      getBaselinePrompt: () => null,
      getCumulativePrompt: () => null,
    });
    const startedAt = Date.now();
    let endedAt: number | null = null;

    const evaluate = new Function(`return ${extractSnippet(read('skills/miga/SKILL.md'))}`);
    void (evaluate() as Promise<unknown>).then(() => {
      endedAt = Date.now();
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(endedAt).toBe(startedAt + 5000);
  });
});
