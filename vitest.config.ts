import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'api', root: './apps/api', include: ['tests/**/*.test.ts'] } },
      {
        test: {
          name: 'contracts',
          root: './packages/contracts',
          include: ['tests/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'database',
          root: './packages/database',
          include: ['tests/**/*.test.ts'],
        },
      },
    ],
  },
});
