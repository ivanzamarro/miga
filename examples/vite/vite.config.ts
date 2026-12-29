import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    alias: [
      {
        find: 'miga-ui/vite',
        replacement: resolve(import.meta.dirname, '../../src/adapters/vite.ts'),
      },
      {
        find: 'miga-ui',
        replacement: resolve(import.meta.dirname, '../../src/index.ts'),
      },
      {
        find: '@',
        replacement: resolve(import.meta.dirname, '../../src'),
      },
    ],
  },
  server: {
    fs: {
      allow: [resolve(import.meta.dirname, '../..')],
    },
  },
});
