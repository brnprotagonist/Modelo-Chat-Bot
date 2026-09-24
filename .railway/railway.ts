import { defineRailway, github, preserve, project, service } from 'railway/iac';

export default defineRailway(() => {
  const ModeloChatBot = github('brnprotagonist/Modelo-Chat-Bot', { checkSuites: false });

  const _pulsoapi = service('@pulso/api', {
    source: ModeloChatBot,
    build: {
      buildCommand:
        'pnpm --filter @pulso/eve-agent build && mkdir -p apps/eve-agent/dist && cp -R apps/eve-agent/.output/. apps/eve-agent/dist/',
      buildEnvironment: 'V3',
      builder: 'RAILPACK',
      watchPatterns: [
        '/apps/api/**',
        '/apps/eve-agent/**',
        '/scripts/start-production.ts',
        '/pnpm-lock.yaml',
      ],
    },
    start: 'pnpm start:production',
    healthcheck: '/readiness',
    healthcheckTimeout: 60,
    preDeploy: 'pnpm release:migrate-and-check',
    replicas: { ams: 1 },
    networking: { privateNetworkEndpoint: 'pulsoapi' },
    env: {
      AI_GATEWAY_API_KEY: preserve(),
      AI_GATEWAY_MODEL: preserve(),
      SALES_AGENT_RUNTIME: preserve(),
      ALLOW_AGENTIC_SALES_RUNTIME: preserve(),
      EVE_AGENT_URL: preserve(),
      EVE_AGENT_BASIC_USERNAME: preserve(),
      EVE_AGENT_BASIC_PASSWORD: preserve(),
      AUTH_COOKIE_SAME_SITE: preserve(),
      DATABASE_URL: preserve(),
      META_ADMIN_ACCESS_TOKEN: preserve(),
      META_APP_SECRET: preserve(),
      META_GRAPH_API_VERSION: preserve(),
      META_WEBHOOK_VERIFY_TOKEN: preserve(),
      META_WHATSAPP_ACCESS_TOKEN: preserve(),
      META_WHATSAPP_BUSINESS_ACCOUNT_ID: preserve(),
      META_WHATSAPP_PHONE_NUMBER_ID: preserve(),
      NEON_API_KEY: preserve(),
      NEON_AUTH_BASE_URL: preserve(),
      NEON_AUTH_COOKIE_SECRET: preserve(),
      OBJECT_STORAGE_ACCESS_KEY_ID: preserve(),
      OBJECT_STORAGE_BUCKET: preserve(),
      OBJECT_STORAGE_ENDPOINT: preserve(),
      OBJECT_STORAGE_REGION: preserve(),
      OBJECT_STORAGE_SECRET_ACCESS_KEY: preserve(),
      OPENAI_MODEL: preserve(),
      OPENAI_TRANSCRIPTION_MODEL: preserve(),
      Pin_N_Whatsapp: preserve(),
      SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON: preserve(),
      SALES_TEST_FIRST_CONTACT_SINCE: preserve(),
      SALES_WORKER_ENABLED: preserve(),
      WEB_ORIGIN: preserve(),
    },
  });
  const _pulsoweb = service('@pulso/web', {
    source: ModeloChatBot,
    build: {
      buildCommand: 'pnpm --filter @pulso/web build',
      buildEnvironment: 'V3',
      builder: 'RAILPACK',
      watchPatterns: ['/apps/web/**'],
    },
    start: 'pnpm --filter @pulso/web dev',
    replicas: { ams: 1 },
    networking: { privateNetworkEndpoint: 'pulsoweb' },
  });

  return project('truthful-gentleness', {
    resources: [_pulsoapi, _pulsoweb],
  });
});
