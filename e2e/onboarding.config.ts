import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  testDir: '.',
  testMatch: 'company-onboarding.spec.ts',
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:5186',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'onboarding-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'onboarding-mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
  webServer: {
    command: 'pnpm --filter @pulso/web dev --host 127.0.0.1 --port 5186 --strictPort',
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    url: 'http://127.0.0.1:5186',
    reuseExistingServer: false,
  },
});
