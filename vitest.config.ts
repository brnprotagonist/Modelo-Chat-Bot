import { defineConfig } from 'vitest/config';

const hasDatabase = Boolean(process.env.EVAL_DATABASE_URL || process.env.TEST_DATABASE_URL);
const hookTimeout = hasDatabase ? 60_000 : 10_000;
const testTimeout = hasDatabase ? 30_000 : 5_000;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'api',
          root: './apps/api',
          include: ['tests/**/*.test.{ts,tsx}'],
          fileParallelism: false,
          setupFiles: ['./tests/setup-database.ts'],
          hookTimeout,
          testTimeout,
        },
      },
      {
        test: {
          name: 'database',
          root: './packages/database',
          include: ['tests/**/*.test.{ts,tsx}'],
          hookTimeout,
          testTimeout,
        },
      },
      {
        test: {
          name: 'web',
          root: './apps/web',
          include: ['tests/**/*.test.{ts,tsx}'],
          hookTimeout,
          testTimeout,
        },
      },
      {
        test: {
          name: 'eve-agent',
          root: './apps/eve-agent',
          include: ['tests/**/*.test.{ts,tsx}'],
          hookTimeout,
          testTimeout,
        },
      },
    ],
  },
});
