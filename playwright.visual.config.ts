import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  testMatch: 'panel-appearance.spec.ts',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:5183', viewport: { width: 1440, height: 1000 } },
  webServer: {
    command: 'pnpm --filter @pulso/web exec vite --host 127.0.0.1 --port 5183',
    url: 'http://127.0.0.1:5183',
    reuseExistingServer: true,
  },
});
