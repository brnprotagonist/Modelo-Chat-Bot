import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate, type ClaimedSalesJob } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { buildContextPack } from '../src/sales/context.js';
import { validateSalesDecision } from '../src/sales/decision.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = '21221221-2212-4212-8212-212212212212';
const otherTenantId = '21221221-2212-4212-8212-212212212213';
const conversationId = '21221221-2212-4212-8212-212212212214';
const contactId = '21221221-2212-4212-8212-212212212215';
const messageId = 'wamid.ticket212.payment-context';
const phoneNumberId = 'phone-ticket212';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

const baseDecision: SalesTurnDecision = {
  reply_parts: ['Pode seguir com o Pix quando quiser'],
  intent: 'PAYMENT',
  commercial_stage: 'CLOSING',
  temperature: 'QUENTE',
  signals: ['cliente pronto para pagar'],
  classification_reason: 'Cliente pediu os dados de pagamento.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:payment-212'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Enviar os dados Pix aprovados.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

describeWithDatabase('tenant payment method settings', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ('auth-payment-settings-owner', 'payment-settings-owner@example.test', 'Owner Equipe'),
       ('auth-payment-settings-member', 'payment-settings-member@example.test', 'Membro Equipe'),
       ('auth-payment-settings-cross', 'payment-settings-cross@example.test', 'Owner Outro Equipe'),
       ('auth-platform-admin', 'platform@example.test', 'Pulso Platform')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
    );
    await pool.query(`INSERT INTO platform_admins (auth_subject, is_active)
      VALUES ('auth-platform-admin', true)
      ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`);
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'ticket-212-payments', 'Tenant Pagamentos 212'),
       ($2, 'ticket-212-payments-other', 'Outro Tenant Pagamentos 212')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
       ($1, 'auth-payment-settings-owner', 'OWNER', true),
       ($1, 'auth-payment-settings-member', 'MEMBER', true),
       ($2, 'auth-payment-settings-cross', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission, is_active)
       VALUES ($1, 'auth-payment-settings-member', 'APROVAR_PAGAMENTOS', true)
       ON CONFLICT (tenant_id, auth_subject, permission) DO UPDATE SET is_active = true`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id)
       VALUES ($1, $2)
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [tenantId, phoneNumberId],
    );
    const playbook = await pool.query<{ id: string }>(
      `INSERT INTO playbook_versions (
         tenant_id, version, content_markdown, content_sha256, source_refs, published_by, published_at
       ) VALUES (
         $1, 'payment-212',
         '# Pagamento\nPix é permitido após aprovação do orçamento.',
         'payment212hash', '["PLAYBOOK.md"]'::jsonb, 'pulso-test', now()
       )
       ON CONFLICT (tenant_id, version) DO UPDATE SET content_markdown = EXCLUDED.content_markdown
       RETURNING id`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO active_playbooks (tenant_id, playbook_version_id)
       VALUES ($1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET playbook_version_id = EXCLUDED.playbook_version_id`,
      [tenantId, playbook.rows[0]!.id],
    );
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, '5513999990212', 'Cliente Pagamento')
       ON CONFLICT (id) DO NOTHING`,
      [contactId, tenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
       VALUES ($1, $2, $3, $4, 'AI_ACTIVE')
       ON CONFLICT (id) DO UPDATE SET control_state = 'AI_ACTIVE'`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Me passa o Pix pra eu pagar', now())
       ON CONFLICT (tenant_id, external_message_id) DO UPDATE SET text_body = EXCLUDED.text_body`,
      [tenantId, conversationId, messageId],
    );
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('lets only the owner configure the default Pix key and exposes only that key to the Sales Brain', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'payment-method-app-secret',
      metaWebhookVerifyToken: 'payment-method-verify-token',
    });
    const ownerCookie = fakeNeonSessionCookie('auth-payment-settings-owner');
    const memberCookie = fakeNeonSessionCookie('auth-payment-settings-member');

    const saved = await app.inject({
      method: 'PUT',
      url: '/api/settings/payment-methods',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: {
        methods: [
          {
            label: 'Pix principal',
            pixKeyType: 'PHONE',
            pixKey: '(13) 99999-8888',
            recipientName: 'Robinson & Robinson Tapeçaria',
            isDefault: true,
          },
          {
            label: 'Pix financeiro',
            pixKeyType: 'EMAIL',
            pixKey: 'FINANCEIRO@EXAMPLE.COM',
            recipientName: 'Robinson & Robinson Tapeçaria',
            isDefault: false,
          },
        ],
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().paymentMethods).toEqual([
      expect.objectContaining({
        label: 'Pix principal',
        pixKeyType: 'PHONE',
        pixKey: '+5513999998888',
        isDefault: true,
      }),
      expect.objectContaining({
        label: 'Pix financeiro',
        pixKeyType: 'EMAIL',
        pixKey: 'financeiro@example.com',
        isDefault: false,
      }),
    ]);

    const ownerSettings = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: ownerCookie },
    });
    expect(ownerSettings.statusCode).toBe(200);
    expect(ownerSettings.json()).toMatchObject({
      canManagePaymentMethods: true,
      paymentMethods: saved.json().paymentMethods,
    });

    const memberSettings = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: memberCookie },
    });
    expect(memberSettings.statusCode).toBe(200);
    expect(memberSettings.json()).toMatchObject({
      canManagePaymentMethods: false,
      paymentMethods: [],
    });
    const forbidden = await app.inject({
      method: 'PUT',
      url: '/api/settings/payment-methods',
      headers: { cookie: memberCookie, 'content-type': 'application/json' },
      payload: {
        methods: [
          {
            label: 'Tentativa do membro',
            pixKeyType: 'EMAIL',
            pixKey: 'membro@example.com',
            recipientName: 'Membro',
            isDefault: true,
          },
        ],
      },
    });
    expect(forbidden.statusCode).toBe(403);

    const database = createDatabase(databaseUrl!);
    const job: ClaimedSalesJob = {
      id: 'ticket-212-job',
      tenantId,
      conversationId,
      phoneNumberId,
      latestExternalMessageId: messageId,
      generation: 1,
      claimToken: 'ticket-212-claim',
      decision: null,
      decisionGeneration: null,
      sendState: 'NONE',
      sentReplyParts: 0,
    };
    try {
      const data = await database.loadSalesContextData(job);
      expect(data.paymentPix).toEqual({
        label: 'Pix principal',
        keyType: 'PHONE',
        key: '+5513999998888',
        recipientName: 'Robinson & Robinson Tapeçaria',
      });
      const context = buildContextPack({
        tenant: data.tenant,
        contact: { name: data.contact.name, relationship: data.contact.relationship },
        playbookVersion: data.playbook.version,
        playbookMarkdown: data.playbook.contentMarkdown,
        approvedSources: data.playbook.sourceRefs,
        opportunitySummary: data.opportunitySummary,
        contactMemory: data.contactMemory,
        quoteState: data.quoteState,
        paymentPix: data.paymentPix,
        reentryAfterIdle: data.reentryAfterIdle,
        recentMessages: data.recentMessages,
      });
      expect(context.payment.pix).toEqual({
        label: 'Pix principal',
        key_type: 'PHONE',
        key: '+5513999998888',
        recipient_name: 'Robinson & Robinson Tapeçaria',
      });
      expect(
        validateSalesDecision(
          {
            ...baseDecision,
            reply_parts: ['Chave Pix +5513999998888 favorecido Robinson & Robinson Tapeçaria'],
          },
          context,
        ).reply_parts[0],
      ).toContain('+5513999998888');
      expect(() =>
        validateSalesDecision(
          {
            ...baseDecision,
            reply_parts: ['Chave Pix financeiro@example.com favorecido Outra Empresa'],
          },
          context,
        ),
      ).toThrow(/different from the approved key/i);
      expect(() =>
        validateSalesDecision(
          {
            ...baseDecision,
            reply_parts: ['Pode fazer o pagamento por Pix'],
          },
          context,
        ),
      ).toThrow(/omitted the approved Pix key/i);
      expect(() =>
        validateSalesDecision(
          {
            ...baseDecision,
            reply_parts: ['Chave Pix financeiro@example.com'],
          },
          { ...context, payment: { pix: null } },
        ),
      ).toThrow(/without an approved key/i);
    } finally {
      await database.close();
    }

    await app.close();
  });

  it('allows an authorized platform support operator to update the selected tenant payment key', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'payment-method-app-secret',
      metaWebhookVerifyToken: 'payment-method-verify-token',
    });
    const response = await app.inject({
      method: 'PUT',
      url: '/api/settings/payment-methods',
      headers: {
        cookie: fakeNeonSessionCookie('auth-platform-admin'),
        'x-pulso-support-tenant': tenantId,
        'content-type': 'application/json',
      },
      payload: {
        methods: [
          {
            label: 'Pix suporte',
            pixKeyType: 'EMAIL',
            pixKey: 'suporte-pix@example.com',
            recipientName: 'Robinson & Robinson Tapeçaria',
            isDefault: true,
          },
        ],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().paymentMethods).toEqual([
      expect.objectContaining({
        label: 'Pix suporte',
        pixKey: 'suporte-pix@example.com',
        isDefault: true,
      }),
    ]);
    await app.close();
  });
});
