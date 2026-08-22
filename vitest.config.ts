import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'api', root: './apps/api' } },
      { test: { name: 'contracts', root: './packages/contracts' } },
      { test: { name: 'database', root: './packages/database' } },
    ],
  },
});
