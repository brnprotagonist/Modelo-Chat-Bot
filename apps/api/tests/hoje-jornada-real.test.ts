import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { todayPeriodBounds } from '../src/today-routes.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe : describe.skip;

const tenantIa = 'c3a40000-0000-4000-8000-000000000001';
const tenantHumano = 'c3a40000-0000-4000-8000-000000000002';
// Identidades do servidor de auth falso; cada tenant é exclusivo deste arquivo.
const ownerIa = 'auth-quote-owner';
const ownerHumano = 'auth-other';

/**
 * A jornada real de 01/12/2026: uma conversa só, a IA respondeu em 44 s e uma
 * Pendência de humano foi fechada sem ninguém responder ao cliente. O painel
 * mostrava 3 conversas, 49 min de resposta da IA e 5 min de resposta humana.
 */
const now = Date.now();
const minute = 60_000;
const noon = todayPeriodBounds('hoje', new Date(now)).from.getTime() + 12 * 3_600_000;

function at(minutesAgo: number, extraMs = 0) {
  return new Date(noon - minutesAgo * minute + extraMs);
}

withDatabase('Hoje da jornada real', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ($1, 'quote-owner@example.test', 'Owner Jornada Real'),
       ($2, 'other@example.test', 'Owner Jornada Humano')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerIa, ownerHumano],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'hoje-jornada-real', 'Tenant Jornada Real'),
       ($2, 'hoje-jornada-humano', 'Tenant Jornada Humano')`,
      [tenantIa, tenantHumano],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, $3, 'OWNER'), ($2, $4, 'OWNER')`,
      [tenantIa, tenantHumano, ownerIa, ownerHumano],
    );

    const contactIa = 'c3a41000-0000-4000-8000-000000000001';
    const contactHumano = 'c3a41000-0000-4000-8000-000000000002';
    const conversationIa = 'c3a42000-0000-4000-8000-000000000001';
    const conversationHumano = 'c3a42000-0000-4000-8000-000000000002';
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name) VALUES
       ($1, $2, '5513993941001', 'Cliente Jornada Real'),
       ($3, $4, '5513993941002', 'Cliente Resposta Humana')`,
      [contactIa, tenantIa, contactHumano, tenantHumano],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, control_state) VALUES
       ($1, $2, $3, 'AI_ACTIVE'),
       ($4, $5, $6, 'HUMAN_ACTIVE')`,
      [conversationIa, tenantIa, contactIa, conversationHumano, tenantHumano, contactHumano],
    );

    // Duas perguntas e duas respostas da IA na mesma conversa: 44 s cada.
    const messages: Array<[string, string, string, 'INBOUND' | 'OUTBOUND', Date]> = [
      ['ia-in-1', tenantIa, conversationIa, 'INBOUND', at(0, -104_000)],
      ['ia-out-1', tenantIa, conversationIa, 'OUTBOUND', at(0, -60_000)],
      ['ia-in-2', tenantIa, conversationIa, 'INBOUND', at(0, -44_000)],
      ['ia-out-2', tenantIa, conversationIa, 'OUTBOUND', at(0)],
      // A pessoa respondeu 1 min depois da abertura da Pendência.
      ['humano-out', tenantHumano, conversationHumano, 'OUTBOUND', at(4)],
    ];
    for (const [externalId, tenant, conversationId, direction, sentAt] of messages) {
      await pool.query(
        `INSERT INTO messages (
           tenant_id, conversation_id, external_message_id, direction, message_type,
           text_body, sent_at, received_at
         ) VALUES ($1, $2, $3, $4, 'text', 'Fixture Jornada Real', $5, $5)`,
        [tenant, conversationId, externalId, direction, sentAt],
      );
    }
    await pool.query(
      `UPDATE conversations SET last_app_echo_at = $3
       WHERE tenant_id = $1 AND id = $2`,
      [tenantHumano, conversationHumano, at(4)],
    );

    // Pendência fechada pelo painel sem ninguém escrever ao cliente.
    await pool.query(
      `INSERT INTO actionable_pendencies (
         id, tenant_id, kind, dedupe_key, target_type, target_id,
         conversation_id, required_permission, reason_code, status, opened_at, closed_at
       ) VALUES (
         'c3a46000-0000-4000-8000-000000000001', $1, 'HUMAN_REQUEST',
         'real-assumida', 'CONVERSATION', $2, $2, 'ASSUMIR_CHAT',
         'HUMAN_REQUESTED', 'ASSUMED', $3, $4
       )`,
      [tenantIa, conversationIa, at(5), at(3)],
    );
    // Resposta humana de 1 min e uma lacuna de conhecimento sem resposta.
    await pool.query(
      `INSERT INTO actionable_pendencies (
         id, tenant_id, kind, dedupe_key, target_type, target_id,
         conversation_id, required_permission, reason_code, status, opened_at, closed_at
       ) VALUES (
         'c3a46000-0000-4000-8000-000000000002', $1, 'HUMAN_REQUEST',
         'real-humano', 'CONVERSATION', $2, $2, 'ASSUMIR_CHAT',
         'HUMAN_REQUESTED', 'RESOLVED', $3, $4
       ), (
         'c3a46000-0000-4000-8000-000000000003', $1, 'CRITICAL_BLOCK',
         'real-lacuna', 'CONVERSATION', $2, $2, 'ASSUMIR_CHAT',
         'KNOWLEDGE_GAP', 'RESOLVED', $5, $6
       )`,
      [tenantHumano, conversationHumano, at(5), at(2), at(1, 30_000), at(1)],
    );

    auth = await startFakeNeonAuth();
    app = await buildApp({
      crmEnabled: true,
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'jornada-real-cookie-secret-longer-than-32-chars',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      dataLifecycleWorker: false,
    });
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  async function summary(period: string, subject: string) {
    const response = await app.inject({
      url: `/api/today?period=${period}`,
      headers: { cookie: fakeNeonSessionCookie(subject) },
    });
    return { response, body: response.json() as Record<string, number | null> };
  }

  it('conta a conversa uma vez e mede a resposta da IA em segundos', async () => {
    const today = await summary('hoje', ownerIa);
    expect(today.response.statusCode, today.response.body).toBe(200);
    expect(today.body).toMatchObject({
      conversations: 1,
      sales: 0,
      conversionRate: 0,
      aiResponseSeconds: 44,
      // A Pendência fechada pelo painel não tem mensagem de pessoa: sem dado.
      humanResponseSeconds: null,
      openPendencies: 0,
    });
  });

  it('só mede resposta humana quando uma pessoa escreveu ao cliente', async () => {
    const today = await summary('hoje', ownerHumano);
    expect(today.response.statusCode, today.response.body).toBe(200);
    expect(today.body).toMatchObject({
      conversations: 1,
      aiResponseSeconds: null,
      // 1 min da pendência respondida; a lacuna fechada sem resposta não entra.
      humanResponseSeconds: 60,
      openPendencies: 0,
    });
  });
});
