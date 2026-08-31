import { parseSalesProviderEnv } from '../apps/api/src/config/env.js';

const baseRequired = [
  'DATABASE_URL',
  'NEON_AUTH_BASE_URL',
  'NEON_AUTH_COOKIE_SECRET',
  'AUTH_COOKIE_SAME_SITE',
  'WEB_ORIGIN',
  'META_APP_SECRET',
  'META_WEBHOOK_VERIFY_TOKEN',
  'VITE_API_BASE_URL',
] as const;

const smokeRequired = [
  ...baseRequired,
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'OPENAI_TRANSCRIPTION_MODEL',
  'META_WHATSAPP_ACCESS_TOKEN',
  'META_GRAPH_API_VERSION',
  'META_WHATSAPP_PHONE_NUMBER_ID',
  'META_WHATSAPP_BUSINESS_ACCOUNT_ID',
  'META_NOTIFICATION_TEMPLATE_NAME',
  'META_NOTIFICATION_RECIPIENTS_JSON',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
  'R2_ENDPOINT',
] as const;

const phase = process.argv[2] ?? 'base';
if (phase !== 'base' && phase !== 'smoke') {
  console.error('usage: pnpm onboarding:check [base|smoke]');
  process.exit(2);
}

const required = phase === 'smoke' ? smokeRequired : baseRequired;
const missing = required.filter((name) => !process.env[name]?.trim());

if (missing.length) {
  console.error(`onboarding-check: ${phase} is missing ${missing.length} variable(s)`);
  for (const name of missing) console.error(`- ${name}`);
  process.exit(1);
}

if (process.env.SALES_WORKER_ENABLED === 'true') {
  console.error(
    'onboarding-check: SALES_WORKER_ENABLED must stay false while providers are linked',
  );
  process.exit(1);
}

if (phase === 'smoke') {
  try {
    parseSalesProviderEnv(process.env);
  } catch (error) {
    const issues =
      error && typeof error === 'object' && 'issues' in error && Array.isArray(error.issues)
        ? error.issues
        : [];
    const fields = new Set(
      issues.map((issue) =>
        issue && typeof issue === 'object' && 'path' in issue && Array.isArray(issue.path)
          ? String(issue.path[0] ?? 'provider_config')
          : 'provider_config',
      ),
    );
    console.error('onboarding-check: smoke has invalid provider configuration');
    for (const field of fields) console.error(`- ${field}`);
    process.exit(1);
  }
}

console.log(
  `onboarding-check: ${phase} ready; required variable names are present and worker is paused`,
);
