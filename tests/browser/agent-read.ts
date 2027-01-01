// Runs the eval that skills/miga/SKILL.md tells agents to run, so the documented snippet stays true.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import type { MigaDevStatus } from '@/index';

export interface AgentRead {
  readonly status: MigaDevStatus;
  readonly latest: string | null;
}

const SKILL_PATH = resolve(import.meta.dirname, '../../skills/miga/SKILL.md');

export async function readAsAgent(page: Page, seen: number): Promise<AgentRead> {
  const snippet = readFileSync(SKILL_PATH, 'utf8')
    .match(/```js\n([\s\S]*?)```/)?.[1]
    ?.trim();
  if (snippet === undefined || !snippet.endsWith('})(0)')) {
    throw new Error('SKILL.md has no eval snippet ending in "})(0)"');
  }
  const read = await page.evaluate<AgentRead | null>(snippet.replace(/0\)$/, `${seen})`));
  if (read === null) {
    throw new Error('globalThis.__MIGA__ is missing');
  }
  return read;
}
