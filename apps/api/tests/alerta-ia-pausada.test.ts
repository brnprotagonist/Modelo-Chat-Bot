import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
  AI_PAUSED_BILLING_MESSAGE,
} from '@pulso/database';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { processSalesJob } from '../src/sales/worker.js';

/**
 * Achado #1 da jornada real de 01/12/2026: com o teste grátis vencido o worker
 * silenciava a IA e `/api/alerts` devolvia `{"alerts":[]}`. O dono é avisado
 * uma vez por empresa enquanto o portão de cobrança bloqueia, sem Pendência e
 * sem mensagem ao cliente, e o alerta some quando o portão libera de novo.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = 'b2b00000-0000-4000-8000-000000000001';
const phoneNumberId = 'w2b-alerta-ia-pausada';
const owner = 'auth-w2b-alerta-owner';

function replyDecision(): SalesTurnDecision {
  return {
    reply_parts: ['Oi! Como posso ajudar?'],
    intent: 'SAUDACAO',
    commercial_stage: 'DISCOVERY',
    contact_stage: 'Em atendimento',
    temperature: 'FRIO',
    signals: ['cliente cumprimentou'],
    classification_reason: 'Saudação inicial.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.4'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Descobrir a necessidade.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

describeWithDatabase('alerta de IA pausada pela cobrança', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'w2b-alerta-owner@example.test', 'Dono Alerta')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner],
    );
    // Empresa do cadastro público com o teste grátis vencido: o portão fecha.
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled, created_by_auth_subject, trial_started_at)
       VALUES ($1, 'w2b-alerta', 'W2B Alerta', true, $2, now() - interval '8 days')
       ON CONFLICT (id) DO UPDATE
       SET ai_enabled = true,
           created_by_auth_subject = EXCLUDED.created_by_auth_subject,
           trial_started_at = EXCLUDED.trial_started_at`,
      [tenantId, owner],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, $2, 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId, owner],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: 'Atenda com clareza e sem inventar condições comerciais.',
      sourceRefs: [],
      publishedBy: 'w2b-alerta-owner',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
    await database.close();
  });

  it('um alerta por empresa enquanto o portão bloqueia, sem pendência e sem mensagem', async () => {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, '5511990000101', 'Cliente Pausado', 'Em atendimento')`,
      [contactId, tenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, 'wamid.w2b.pausada.1', 'text', 'Oi, tudo bem?', now(), 'INBOUND')`,
      [tenantId, conversationId],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation
       ) VALUES ($1, $2, $3, $4, 'wamid.w2b.pausada.1', 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId],
    );

    let decideCalls = 0;
    const sends: string[] = [];
    const blocked = await processSalesJob({
      database,
      job: (await database.claimSalesJob())!,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => {
          decideCalls += 1;
          return replyDecision();
        },
        sendWhatsAppText: async ({ body }: { body: string }) => {
          sends.push(body);
          return { messageId: `wamid.w2b.pausada.${sends.length}` };
        },
      },
    });

    expect(blocked).toEqual({
      outcome: 'without_send',
      reason: 'Subscription does not allow AI replies',
    });
    expect(decideCalls).toBe(0);
    expect(sends).toEqual([]);

    const alerts = await database.listTenantAlerts(owner, tenantId);
    expect(alerts).toHaveLength(1);
    expect(alerts![0]).toMatchObject({
      kind: 'ai_paused',
      tenantId,
      message: AI_PAUSED_BILLING_MESSAGE,
      resolvedAt: null,
    });
    expect(AI_PAUSED_BILLING_MESSAGE).toBe('IA pausada: a assinatura ou o teste grátis venceu');

    const pendencies = await pool.query(
      `SELECT 1 FROM actionable_pendencies WHERE tenant_id = $1 AND status = 'OPEN'`,
      [tenantId],
    );
    expect(pendencies.rowCount).toBe(0);
    const outbound = await pool.query(
      `SELECT 1 FROM messages WHERE tenant_id = $1 AND direction = 'OUTBOUND'`,
      [tenantId],
    );
    expect(outbound.rowCount).toBe(0);

    // Uma segunda mensagem com o portão fechado não cria outro alerta.
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, 'wamid.w2b.pausada.2', 'text', 'Alguém aí?', now(), 'INBOUND')`,
      [tenantId, conversationId],
    );
    await pool.query(
      `UPDATE conversation_jobs
       SET generation = generation + 1,
           latest_external_message_id = 'wamid.w2b.pausada.2',
           available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    await processSalesJob({
      database,
      job: (await database.claimSalesJob())!,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => {
          decideCalls += 1;
          return replyDecision();
        },
        sendWhatsAppText: async ({ body }: { body: string }) => {
          sends.push(body);
          return { messageId: `wamid.w2b.pausada.${sends.length}` };
        },
      },
    });
    const stored = await pool.query(
      `SELECT 1 FROM operational_alerts
       WHERE tenant_id = $1 AND kind = 'ai_paused' AND resolved_at IS NULL`,
      [tenantId],
    );
    expect(stored.rowCount).toBe(1);

    // O dono regularizou o teste: o portão libera, a IA volta e o alerta some.
    await pool.query(`UPDATE tenants SET trial_started_at = now() WHERE id = $1`, [tenantId]);
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, 'wamid.w2b.pausada.3', 'text', 'Oi de novo', now(), 'INBOUND')`,
      [tenantId, conversationId],
    );
    await pool.query(
      `UPDATE conversation_jobs
       SET generation = generation + 1,
           latest_external_message_id = 'wamid.w2b.pausada.3',
           available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    const allowed = await processSalesJob({
      database,
      job: (await database.claimSalesJob())!,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => replyDecision(),
        sendWhatsAppText: async ({ body }: { body: string }) => {
          sends.push(body);
          return { messageId: `wamid.w2b.pausada.${sends.length}` };
        },
      },
    });

    expect(allowed.outcome).toBe('delivered');
    expect(sends).toEqual(['Oi! Como posso ajudar?']);
    await expect(database.listTenantAlerts(owner, tenantId)).resolves.toEqual([]);
  });

  it('uma pausa que atravessa a virada do mês mantém um alerta e um e-mail', async () => {
    await pool.query(`DELETE FROM operational_alerts WHERE tenant_id = $1 AND kind = 'ai_paused'`, [
      tenantId,
    ]);

    // A pausa começou em dezembro e seguiu em janeiro: é a mesma pausa.
    await database.syncAiPausedAlert(tenantId, true, new Date('2026-12-31T23:30:00-03:00'));
    await database.syncAiPausedAlert(tenantId, true, new Date('2027-01-01T00:10:00-03:00'));

    const open = await pool.query<{ period: string; emailed_at: Date | null }>(
      `SELECT period, emailed_at FROM operational_alerts
       WHERE tenant_id = $1 AND kind = 'ai_paused' AND resolved_at IS NULL
       ORDER BY created_at`,
      [tenantId],
    );
    expect(open.rows).toEqual([{ period: '2026-12', emailed_at: null }]);

    // Um e-mail: o worker de alertas envia um por alerta ainda não enviado.
    const toEmail = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM operational_alerts
       WHERE tenant_id = $1 AND kind = 'ai_paused' AND emailed_at IS NULL`,
      [tenantId],
    );
    expect(toEmail.rows[0]?.total).toBe('1');

    // O portão liberou: o alerta aberto termina.
    await database.syncAiPausedAlert(tenantId, false, new Date('2027-01-02T09:00:00-03:00'));
    await expect(database.listTenantAlerts(owner, tenantId)).resolves.toEqual([]);

    // Uma pausa nova, depois da anterior resolvida, é um fato novo: abre outro
    // alerta com o mês da pausa e um novo e-mail.
    await database.syncAiPausedAlert(tenantId, true, new Date('2027-01-05T08:00:00-03:00'));
    const again = await pool.query<{ period: string; emailed_at: Date | null }>(
      `SELECT period, emailed_at FROM operational_alerts
       WHERE tenant_id = $1 AND kind = 'ai_paused' AND resolved_at IS NULL`,
      [tenantId],
    );
    expect(again.rows).toEqual([{ period: '2027-01', emailed_at: null }]);
  });
});
