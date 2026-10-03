import { defineConfig } from 'vitest/config';

const isRemoteEval = Boolean(process.env.EVAL_DATABASE_URL);
const hookTimeout = isRemoteEval ? 60_000 : 10_000;
const testTimeout = isRemoteEval ? 30_000 : 5_000;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'api',
          root: './apps/api',
          include: ['tests/**/*.test.ts'],
          fileParallelism: false,
          hookTimeout,
          // Multi-turn traces include several real 1.2s message-coalescing windows.
          testTimeout: process.env.TEST_DATABASE_URL ? Math.max(testTimeout, 10_000) : testTimeout,
        },
      },
      {
        test: {
          name: 'database',
          root: './packages/database',
          include: ['tests/**/*.test.ts'],
          hookTimeout,
          testTimeout,
        },
      },
      {
        test: {
          name: 'web',
          root: './apps/web',
          include: ['tests/**/*.test.ts'],
          hookTimeout,
          testTimeout,
        },
      },
    ],
  },
});
