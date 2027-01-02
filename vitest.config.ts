import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/harness/**/*.test.ts'],
    environment: 'node',
    // No test measures time with this: a busy machine just needs longer for the long lists.
    testTimeout: 30_000,
  },
});
