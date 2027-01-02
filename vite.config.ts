import { resolve } from 'node:path';
import { defineConfig, transformWithEsbuild } from 'vite';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  plugins: [
    {
      name: 'minify-es-lib',
      enforce: 'post',
      transform(code, id) {
        if (id.endsWith('/src/overlay/styles.ts')) {
          return code.replace(/`:host \{[\s\S]*?\}`/, (block) =>
            block
              .replace(/\s*\n\s*/g, ' ')
              .replace(/\s*([{};,])\s*/g, '$1')
              .replace(/:\s+/g, ':')
              .replace(/;}/g, '}'),
          );
        }
        return undefined;
      },
      async generateBundle(_options, bundle) {
        for (const item of Object.values(bundle)) {
          if (item.type === 'chunk') {
            const result = await transformWithEsbuild(item.code, item.fileName, {
              minify: true,
              sourcemap: false,
            });
            item.code = result.code;
          }
        }
      },
    },
  ],
  build: {
    minify: false,
    lib: {
      entry: {
        index: resolve(import.meta.dirname, 'src/index.ts'),
        'core/index': resolve(import.meta.dirname, 'src/core/index.ts'),
        'adapters/vite': resolve(import.meta.dirname, 'src/adapters/vite.ts'),
        'adapters/webpack': resolve(import.meta.dirname, 'src/adapters/webpack.ts'),
        'adapters/next': resolve(import.meta.dirname, 'src/adapters/next.ts'),
        'adapters/next-production': resolve(import.meta.dirname, 'src/adapters/next-production.ts'),
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: ['vite'],
    },
    sourcemap: false,
    emptyOutDir: true,
  },
});
