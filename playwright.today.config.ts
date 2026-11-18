import { defineConfig } from '@playwright/test';

const databaseUrl = process.env.TEST_DATABASE_URL;

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://localhost:5273',
    trace: 'retain-on-failure',
    launchOptions: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  webServer: [
    {
      command: 'pnpm --filter @pulso/api exec tsx tests/tmp-fake-auth-4110.ts',
      url: 'http://localhost:4110/health',
      reuseExistingServer: true,
    },
    {
      command: 'pnpm --filter @pulso/api run dev:e2e',
      url: 'http://localhost:3101/readiness',
      reuseExistingServer: true,
      env: {
        TEST_DATABASE_URL: databaseUrl!,
        DATABASE_URL: databaseUrl!,
        NEON_AUTH_BASE_URL: 'http://localhost:4110',
        NEON_AUTH_COOKIE_SECRET: 'e2e-cookie-secret-that-is-longer-than-32-bytes',
        WEB_ORIGIN: 'http://localhost:5273',
        PORT: '3101',
        META_APP_SECRET: 'e2e-meta-app-secret',
        META_WEBHOOK_VERIFY_TOKEN: 'e2e-meta-verify-token',
        SALES_WORKER_ENABLED: 'false',
        CRM_ENABLED: 'true',
        ASSISTANT_DRAFT_ENABLED: 'true',
        ASSISTANT_CATALOG_ENABLED: 'true',
        ASSISTANT_SIMULATION_ENABLED: 'true',
        ASSISTANT_CONFIGURATOR_ENABLED: 'true',
        BILLING_ENABLED: 'false',
      },
    },
    {
      command:
        'pnpm --filter @pulso/web run build && pnpm --filter @pulso/web exec vite preview --host 127.0.0.1 --port 5273',
      url: 'http://localhost:5273',
      reuseExistingServer: true,
      env: { VITE_API_BASE_URL: 'http://localhost:3101' },
    },
  ],
});
