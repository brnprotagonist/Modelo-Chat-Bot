import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe : describe.skip;

const tenantJourney = 'c3940000-0000-4000-8000-000000000001';
const tenantCrossDay = 'c3940000-0000-4000-8000-000000000002';
const ownerJourney = 'auth-jornada-owner';
const ownerCrossDay = 'auth-jornada-ontem';

/**
 * Um único instante para todas as fixtures. Dois `Date.now()` diferentes criam
 * 1 ms de deriva entre a mensagem do cliente e a resposta.
 */
const now = Date.now();
const minute = 60_000;

function at(minutesAgo: number, extraMs = 0) {
  return new Date(now - minutesAgo * minute + extraMs);
}

function daysAgo(days: number) {
  return new Date(now - days * 86_400_000);
}

/**
 * A jornada do A8 de 27/11/2026: saudação, resposta da IA em segundos, takeover,
 * resposta do dono pelo app e mensagens depois. O "Hoje" mostrava 54 min de
 * resposta da IA e 5,5 h de resposta humana porque somava a resposta do dono e
 * uma Pendência aberta no dia anterior.
 */
withDatabase('métricas de Hoje da jornada', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  const contactJourney = 'c3941000-0000-4000-8000-000000000001';
  const contactCrossDay = 'c3941000-0000-4000-8000-000000000002';
  const conversationJourney = 'c3942000-0000-4000-8000-000000000001';
  const conversationCrossDay = 'c3942000-0000-4000-8000-000000000002';

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ($1, 'jornada-owner@example.test', 'Owner Jornada'),
       ($2, 'jornada-ontem@example.test', 'Owner Jornada Ontem')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerJourney, ownerCrossDay],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'hoje-jornada', 'Tenant Jornada'),
       ($2, 'hoje-jornada-ontem', 'Tenant Jornada Ontem')`,
      [tenantJourney, tenantCrossDay],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, $3, 'OWNER'), ($2, $4, 'OWNER')`,
      [tenantJourney, tenantCrossDay, ownerJourney, ownerCrossDay],
    );
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name) VALUES
       ($1, $2, '5513993940001', 'Cliente Jornada'),
       ($3, $4, '5513993940002', 'Cliente Outro Dia')`,
      [contactJourney, tenantJourney, contactCrossDay, tenantCrossDay],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, control_state) VALUES
       ($1, $2, $3, 'AI_ACTIVE'),
       ($4, $5, $6, 'AI_ACTIVE')`,
      [
        conversationJourney,
        tenantJourney,
        contactJourney,
        conversationCrossDay,
        tenantCrossDay,
        contactCrossDay,
      ],
    );

    const messages: Array<[string, string, string, 'INBOUND' | 'OUTBOUND', Date]> = [
      // Saudação e resposta da IA em 20 s.
      ['j1-in-oi', tenantJourney, conversationJourney, 'INBOUND', at(30)],
      ['j1-out-oi', tenantJourney, conversationJourney, 'OUTBOUND', at(30, 20_000)],
      // Pergunta de preço e resposta da IA em 45 s.
      ['j1-in-preco', tenantJourney, conversationJourney, 'INBOUND', at(20)],
      ['j1-out-preco', tenantJourney, conversationJourney, 'OUTBOUND', at(20, 45_000)],
      // Depois do takeover a resposta é do dono, pelo app, 5 min depois.
      ['j1-in-valor', tenantJourney, conversationJourney, 'INBOUND', at(14)],
      ['j1-out-dono', tenantJourney, conversationJourney, 'OUTBOUND', at(9)],
      // Mensagens seguintes continuam com a pessoa no controle.
      ['j1-in-depois', tenantJourney, conversationJourney, 'INBOUND', at(3)],
      ['j1-out-depois', tenantJourney, conversationJourney, 'OUTBOUND', at(2)],
      // Outra conversa: a resposta de hoje veio de uma mensagem de ontem.
      ['j2-in-ontem', tenantCrossDay, conversationCrossDay, 'INBOUND', daysAgo(1)],
      ['j2-out-hoje', tenantCrossDay, conversationCrossDay, 'OUTBOUND', at(60)],
    ];
    for (const [externalId, tenant, conversationId, direction, sentAt] of messages) {
      await pool.query(
        `INSERT INTO messages (
           tenant_id, conversation_id, external_message_id, direction, message_type,
           text_body, sent_at, received_at
         ) VALUES ($1, $2, $3, $4, 'text', 'Fixture Jornada', $5, $5)`,
        [tenant, conversationId, externalId, direction, sentAt],
      );
    }

    // A resposta do dono pelo app marca a pausa da IA naquela conversa.
    await pool.query(
      `UPDATE conversations SET last_app_echo_at = $3
       WHERE tenant_id = $1 AND id = $2`,
      [tenantJourney, conversationJourney, at(9)],
    );
    await pool.query(
      `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id, created_at)
       VALUES ($1, $2, 'CONVERSATION_TAKEOVER', 'CONVERSATION', $3, $4)`,
      [tenantJourney, ownerJourney, conversationJourney, at(15)],
    );
    // Pedido de humano aberto quando o cliente perguntou o valor e respondido
    // pelo dono 5 min depois.
    await pool.query(
      `INSERT INTO actionable_pendencies (
         id, tenant_id, kind, dedupe_key, target_type, target_id,
         conversation_id, required_permission, status, opened_at, closed_at
       ) VALUES (
         'c3946000-0000-4000-8000-000000000001', $1, 'HUMAN_REQUEST',
         'jornada-humano', 'CONVERSATION', $2, $2, 'ASSUMIR_CHAT', 'RESOLVED', $3, $4
       )`,
      [tenantJourney, conversationJourney, at(14), at(9)],
    );

    auth = await startFakeNeonAuth();
    app = await buildApp({
      crmEnabled: true,
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'jornada-cookie-secret-longer-than-32-chars',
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

  async function summary(period: string, subject = ownerJourney) {
    const response = await app.inject({
      url: `/api/today?period=${period}`,
      headers: { cookie: fakeNeonSessionCookie(subject) },
    });
    return { response, body: response.json() as Record<string, number | null> };
  }

  it('mede a resposta da IA sem a resposta do dono e a resposta humana pela Pendência', async () => {
    const today = await summary('hoje');
    expect(today.response.statusCode, today.response.body).toBe(200);
    // 20 s e 45 s de resposta da IA; a resposta do dono (5 min) fica de fora.
    expect(today.body).toMatchObject({
      conversations: 1,
      sales: 0,
      conversionRate: 0,
      aiResponseSeconds: 32.5,
      humanResponseSeconds: 300,
      openPendencies: 0,
    });
  });

  it('não conta como resposta do dia a resposta a uma mensagem de ontem', async () => {
    const today = await summary('hoje', ownerCrossDay);
    expect(today.body).toMatchObject({
      conversations: 1,
      aiResponseSeconds: null,
      humanResponseSeconds: null,
    });
  });

  it('não mistura as conversas de outro tenant', async () => {
    const other = await summary('hoje', ownerCrossDay);
    expect(other.body.conversations).toBe(1);
    const own = await summary('hoje');
    expect(own.body.conversations).toBe(1);
    expect(own.body.aiResponseSeconds).toBe(32.5);
  });
});
