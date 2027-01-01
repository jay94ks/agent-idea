import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@agent-idea/contracts': resolve(__dirname, 'packages/contracts/src/index.ts'),
      '@agent-idea/persistence': resolve(__dirname, 'packages/persistence/src/index.ts'),
      '@agent-idea/runtime': resolve(__dirname, 'packages/runtime/src/index.ts'),
      '@agent-idea/model-openai': resolve(__dirname, 'packages/model-openai/src/index.ts'),
      '@agent-idea/workspace': resolve(__dirname, 'packages/workspace/src/index.ts'),
      '@agent-idea/capabilities': resolve(__dirname, 'packages/capabilities/src/index.ts'),
      '@agent-idea/memory': resolve(__dirname, 'packages/memory/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
  },
});
