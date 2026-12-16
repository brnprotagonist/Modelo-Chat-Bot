import { defineConfig } from '@playwright/test';

const databaseUrl = process.env.TEST_DATABASE_URL;
const enabled = Boolean(databaseUrl);

export default defineConfig({
  testDir: './e2e',
  // E2E files intentionally share one seeded tenant/database. Keep mutations deterministic.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    launchOptions: {
      ...(process.env.BRAVE_EXECUTABLE_PATH
        ? { executablePath: process.env.BRAVE_EXECUTABLE_PATH }
        : {}),
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  webServer: enabled
    ? [
        {
          command: 'pnpm --filter @pulso/api exec tsx tests/fake-neon-auth-server.ts',
          url: 'http://localhost:4010/health',
          reuseExistingServer: !process.env.CI,
        },
        {
          command: 'pnpm --filter @pulso/api run dev:e2e',
          url: 'http://localhost:3001/readiness',
          reuseExistingServer: !process.env.CI,
          env: {
            TEST_DATABASE_URL: databaseUrl!,
            DATABASE_URL: databaseUrl!,
            NEON_AUTH_BASE_URL: 'http://localhost:4010',
            NEON_AUTH_COOKIE_SECRET: 'e2e-cookie-secret-that-is-longer-than-32-bytes',
            WEB_ORIGIN: 'http://localhost:5173',
            PORT: '3001',
            META_APP_SECRET: 'e2e-meta-app-secret',
            META_WEBHOOK_VERIFY_TOKEN: 'e2e-meta-verify-token',
            SALES_WORKER_ENABLED: 'false',
            CRM_ENABLED: 'true',
            ASSISTANT_DRAFT_ENABLED: 'true',
            ASSISTANT_CATALOG_ENABLED: 'true',
            ASSISTANT_SIMULATION_ENABLED: 'true',
            ASSISTANT_CONFIGURATOR_ENABLED: 'true',
            BILLING_ENABLED: process.env.E2E_BILLING_ENABLED === '1' ? 'true' : 'false',
            // Fake Asaas settings: billing on needs them to boot; the specs mock the billing routes.
            ...(process.env.E2E_BILLING_ENABLED === '1'
              ? {
                  ASAAS_BASE_URL: 'http://127.0.0.1:9/v3',
                  ASAAS_API_KEY: 'e2e-asaas-key',
                  ASAAS_WEBHOOK_TOKEN: 'e2e-asaas-webhook-token',
                  ASAAS_PLAN_PRICE_CENTS: '19900',
                  PLATFORM_ALERT_EMAIL: 'alertas@pulso.test',
                }
              : {}),
          },
        },
        {
          command:
            'pnpm --filter @pulso/web run build && pnpm --filter @pulso/web exec vite preview --host 127.0.0.1 --port 5173',
          url: 'http://localhost:5173',
          reuseExistingServer: !process.env.CI,
          env: { VITE_API_BASE_URL: 'http://localhost:3001' },
        },
      ]
    : undefined,
});
