import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@simulab/engine': r('./packages/engine/src/index.ts'),
      '@simulab/render': r('./packages/render/src/index.ts'),
      '@simulab/scenarios': r('./packages/scenarios/src/index.ts'),
      '@/': r('./apps/web/src/'),
    },
  },
  test: {
    environment: 'node',
    include: ['packages/*/tests/**/*.test.ts', 'apps/*/tests/**/*.test.ts'],
  },
});
