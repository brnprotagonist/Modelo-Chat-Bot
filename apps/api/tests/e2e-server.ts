import { buildApp } from '../src/app.js';
import type { InvitationEmailMessage } from '../src/invitations.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL or DATABASE_URL is required');

let messageSequence = 0;
const capturedInvitations: InvitationEmailMessage[] = [];
const app = await buildApp({
  databaseUrl,
  assistantDraftEnabled: process.env.ASSISTANT_DRAFT_ENABLED === 'true',
  neonAuthBaseUrl: process.env.NEON_AUTH_BASE_URL ?? 'http://localhost:4010',
  authCookieSecret:
    process.env.NEON_AUTH_COOKIE_SECRET ?? 'e2e-cookie-secret-that-is-longer-than-32-bytes',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
  metaAppSecret: process.env.META_APP_SECRET ?? 'e2e-meta-app-secret',
  metaWebhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? 'e2e-meta-verify-token',
  whatsappSender: async () => ({ messageId: `wamid.e2e.human.${++messageSequence}` }),
  invitationEmailAdapter: {
    async sendInvitation(message) {
      capturedInvitations.push(message);
    },
  },
  logger: true,
});

app.get('/__e2e/invites', async () =>
  capturedInvitations.map(({ to, url, tenantName, role, expiresAt }) => ({
    to,
    url,
    tenantName,
    role,
    expiresAt: expiresAt.toISOString(),
  })),
);

await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3001) });
