import { createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import { configureWhatsAppIntegration, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '11111111-1111-4111-8111-111111111111';
const contactId = '20420420-4204-4204-8204-204204204204';
const conversationId = '20420420-4204-4204-8204-204204204205';
const opportunityId = '20420420-4204-4204-8204-204204204206';
const quoteRequestId = '20420420-4204-4204-8204-204204204207';
const phoneNumberId = 'phone-delivery-204';
const inboundMessageId = 'wamid.delivery204.inbound';
const outboundMessageId = 'wamid.delivery204.quote';
const appSecret = 'meta-app-secret-ticket-204';
const verifyToken = 'verify-token-ticket-204';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

function signature(body: string) {
  return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
}

function statusPayload(
  status: 'sent' | 'delivered' | 'read' | 'failed',
  timestamp: string,
  errorCode?: number,
) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-delivery-204',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: phoneNumberId },
              statuses: [
                {
                  id: outboundMessageId,
                  status,
                  timestamp,
                  ...(errorCode ? { errors: [{ code: errorCode }] } : {}),
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

async function postStatus(app: Awaited<ReturnType<typeof buildApp>>, body: string) {
  return app.inject({
    method: 'POST',
    url: '/webhooks/meta/whatsapp',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
    payload: body,
  });
}

describeWithDatabase('WhatsApp delivery status tracer', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });

    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, '5513992040204', 'Cliente Delivery')`,
      [contactId, tenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction,
         message_type, text_body, sent_at
       ) VALUES
         ($1, $2, $3, 'INBOUND', 'text', 'Quero o orçamento', now() - interval '1 minute'),
         ($1, $2, $4, 'OUTBOUND', 'text', 'O valor aprovado é R$ 2.000,00.', now())`,
      [tenantId, conversationId, inboundMessageId, outboundMessageId],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, $4, 'QUOTE_READY', 'QUENTE', '[]'::jsonb, '[]'::jsonb,
                 'Cliente aguardando orçamento.', 'Apresentar orçamento aprovado.',
                 'REPLY_ONLY', '{"facts":[],"updates":[],"objection":null}'::jsonb)`,
      [opportunityId, tenantId, conversationId, contactId],
    );
    await pool.query(
      `INSERT INTO quote_requests (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status
       ) VALUES ($1, $2, $3, $4, $5, $6, '{"facts":[],"updates":[]}'::jsonb,
                 'fixture-204', 'SENT')`,
      [quoteRequestId, tenantId, contactId, conversationId, opportunityId, inboundMessageId],
    );
    await pool.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents, conditions,
         approved_by_auth_subject, send_state, external_message_id, presented_at, expires_at
       ) VALUES ($1, $2, 1, 'ESTIMATE', 200000, '50% de entrada e 50% na entrega.',
                 'auth-daniel', 'SENT', $3, now(), now() + interval '7 days')`,
      [tenantId, quoteRequestId, outboundMessageId],
    );
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('persists final failure once, reopens the quote operationally, and surfaces it in the panel', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });

    expect((await postStatus(app, statusPayload('sent', '1725005300'))).statusCode).toBe(200);
    const failed = statusPayload('failed', '1725005301', 131047);
    expect((await postStatus(app, failed)).statusCode).toBe(200);
    expect((await postStatus(app, failed)).statusCode).toBe(200);
    expect((await postStatus(app, statusPayload('sent', '1725005302'))).statusCode).toBe(200);

    const message = await pool.query<{
      delivery_status: string;
      delivery_error_codes: number[];
    }>(
      `SELECT delivery_status, delivery_error_codes
       FROM messages WHERE tenant_id = $1 AND external_message_id = $2`,
      [tenantId, outboundMessageId],
    );
    expect(message.rows[0]).toEqual({ delivery_status: 'FAILED', delivery_error_codes: [131047] });

    const quote = await pool.query<{
      request_status: string;
      send_state: string;
      presented_at: Date | null;
      expires_at: Date | null;
    }>(
      `SELECT quote_requests.status AS request_status, quote_versions.send_state,
              quote_versions.presented_at, quote_versions.expires_at
       FROM quote_requests
       JOIN quote_versions
         ON quote_versions.tenant_id = quote_requests.tenant_id
        AND quote_versions.quote_request_id = quote_requests.id
       WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2`,
      [tenantId, quoteRequestId],
    );
    expect(quote.rows[0]).toEqual({
      request_status: 'APPROVED',
      send_state: 'UNCERTAIN',
      presented_at: null,
      expires_at: null,
    });

    const pendencies = await pool.query<{ reason_code: string }>(
      `SELECT reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'
         AND reason_code = 'WHATSAPP_WINDOW_CLOSED'`,
      [tenantId, conversationId],
    );
    expect(pendencies.rows).toEqual([{ reason_code: 'WHATSAPP_WINDOW_CLOSED' }]);

    const cookie = fakeNeonSessionCookie('auth-daniel');
    const detail = await app.inject({
      method: 'GET',
      url: `/api/conversations/${conversationId}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          direction: 'OUTBOUND',
          body: 'O valor aprovado é R$ 2.000,00.',
          deliveryStatus: 'FAILED',
          deliveryErrorCodes: [131047],
        }),
      ]),
    );

    const center = await app.inject({
      method: 'GET',
      url: '/api/action-center',
      headers: { cookie },
    });
    expect(center.statusCode).toBe(200);
    expect(center.json().humanAttention.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          conversationId,
          reasonCode: 'WHATSAPP_WINDOW_CLOSED',
        }),
      ]),
    );
    await app.close();
  });
});
