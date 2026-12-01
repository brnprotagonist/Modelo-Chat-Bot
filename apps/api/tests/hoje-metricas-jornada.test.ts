import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { todayPeriodBounds } from '../src/today-routes.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe : describe.skip;

const tenantJourney = 'c3940000-0000-4000-8000-000000000001';
const tenantCrossDay = 'c3940000-0000-4000-8000-000000000002';
const ownerJourney = 'auth-hoje-jornada';
const ownerCrossDay = 'auth-hoje-jornada-ontem';

/**
 * Um único instante para todas as fixtures. Dois `Date.now()` diferentes criam
 * 1 ms de deriva entre a mensagem do cliente e a resposta.
 *
 * A jornada fica ancorada no meio do dia de São Paulo que a rota usa como
 * "hoje": rodar perto da meia-noite não move fixture para o dia anterior.
 */
const now = Date.now();
const minute = 60_000;
const noon = todayPeriodBounds('hoje', new Date(now)).from.getTime() + 12 * 3_600_000;

function at(minutesAgo: number, extraMs = 0) {
  return new Date(noon - minutesAgo * minute + extraMs);
}

function daysAgo(days: number) {
  return new Date(noon - days * 86_400_000);
}

/**
 * A jornada do A8 de 27/11/2026: saudação e preço respondidos pela IA em
 * segundos, takeover da pessoa, resposta do dono, devolução para a IA e, por
 * fim, uma resposta do dono pelo app. O "Hoje" mostrava 54 min de resposta da
 * IA e 5,5 h de resposta humana porque pareava a mensagem do cliente com
 * qualquer outbound posterior e contava a idade inteira de qualquer Pendência.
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
       ($1, 'hoje-jornada@example.test', 'Owner Jornada'),
       ($2, 'hoje-jornada-ontem@example.test', 'Owner Jornada Ontem')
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
      ['j1-in-oi', tenantJourney, conversationJourney, 'INBOUND', at(40)],
      ['j1-out-oi', tenantJourney, conversationJourney, 'OUTBOUND', at(40, 20_000)],
      // Pergunta de preço e resposta da IA em 45 s.
      ['j1-in-preco', tenantJourney, conversationJourney, 'INBOUND', at(30)],
      ['j1-out-preco', tenantJourney, conversationJourney, 'OUTBOUND', at(30, 45_000)],
      // Depois do takeover quem responde é o dono, 5 min depois.
      ['j1-in-valor', tenantJourney, conversationJourney, 'INBOUND', at(20)],
      ['j1-out-dono', tenantJourney, conversationJourney, 'OUTBOUND', at(15)],
      // Devolvida para a IA: a próxima resposta volta a ser da IA.
      ['j1-in-obrigado', tenantJourney, conversationJourney, 'INBOUND', at(6)],
      ['j1-out-ia', tenantJourney, conversationJourney, 'OUTBOUND', at(6, 10_000)],
      // O dono responde pelo app do WhatsApp Business: o eco pausa a IA.
      ['j1-in-app', tenantJourney, conversationJourney, 'INBOUND', at(3)],
      ['j1-out-app', tenantJourney, conversationJourney, 'OUTBOUND', at(3, 60_000)],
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
      [tenantJourney, conversationJourney, at(3, 60_000)],
    );
    // Handoff pelo painel e devolução explícita para a IA.
    await pool.query(
      `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id, created_at)
       VALUES ($1, $2, 'CONVERSATION_TAKEOVER', 'CONVERSATION', $3, $4),
              ($1, $2, 'CONVERSATION_RETURNED_TO_AI', 'CONVERSATION', $3, $5)`,
      [tenantJourney, ownerJourney, conversationJourney, at(25), at(10)],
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
      [tenantJourney, conversationJourney, at(20), at(15)],
    );
    // Orçamento resolvido no mesmo intervalo: a latência comercial não é
    // resposta humana ao cliente e não pode entrar na média.
    await pool.query(
      `INSERT INTO actionable_pendencies (
         id, tenant_id, kind, dedupe_key, target_type, target_id,
         conversation_id, required_permission, status, opened_at, closed_at
       ) VALUES (
         'c3946000-0000-4000-8000-000000000002', $1, 'QUOTE_REQUEST',
         'jornada-orcamento', 'CONVERSATION', $2, $2, 'APROVAR_REJEITAR_ORCAMENTOS',
         'RESOLVED', $3, $4
       )`,
      [tenantJourney, conversationJourney, at(20), at(15)],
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

  it('mede só as respostas da IA e a resposta humana do Handoff', async () => {
    const today = await summary('hoje');
    expect(today.response.statusCode, today.response.body).toBe(200);
    // (20 s + 45 s + 10 s) / 3. Ficam de fora a resposta do dono no takeover
    // (5 min), o eco do app (1 min) e a resposta a uma mensagem de ontem.
    expect(today.body).toMatchObject({
      conversations: 1,
      sales: 0,
      conversionRate: 0,
      aiResponseSeconds: 25,
      // A Pendência de humano abriu e fechou em 5 min; a de orçamento não conta.
      humanResponseSeconds: 300,
      openPendencies: 0,
    });
  });

  it('não conta como resposta do dia a resposta a uma mensagem de ontem', async () => {
    const today = await summary('hoje', ownerCrossDay);
    expect(today.response.statusCode, today.response.body).toBe(200);
    expect(today.body).toMatchObject({
      conversations: 1,
      aiResponseSeconds: null,
      humanResponseSeconds: null,
      openPendencies: 0,
    });
  });
});
