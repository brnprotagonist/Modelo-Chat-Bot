import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import { createCalendarReservations } from '../src/integrations/calendar-reservations.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { processSalesJob } from '../src/sales/worker.js';

/**
 * G3 da jornada real de 02/12/2026: Confirmar pagamento não pode descartar a
 * mensagem do cliente que ainda não foi respondida. Antes, o UPDATE do job
 * marcava a geração como processada e anulava o claim em voo; o turno perdia o
 * save e o cliente ficava sem resposta, com a conversa em AI_ACTIVE.
 *
 * O turno pendente precisa ser reconstruído depois da confirmação, enxergando
 * `Comprou` e a reserva confirmada, e o aviso determinístico "Pagamento
 * confirmado!" continua saindo uma única vez.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = 'd3000000-0000-4000-8000-000000000001';
const owner = 'auth-g3-confirm-owner';
const phoneNumberId = 'phone-g3-confirm';
const customerNumber = '5513993000300';

const replyDecision: SalesTurnDecision = {
  reply_parts: ['Claro! Pode me chamar se precisar de mais alguma coisa.'],
  intent: 'POS_VENDA',
  commercial_stage: 'WON',
  contact_stage: 'Em atendimento',
  temperature: 'MORNO',
  signals: ['cliente perguntou algo depois da confirmação'],
  classification_reason: 'Dúvida simples no pós-venda, sem nova decisão de preço.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:g3'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Responder a dúvida do cliente.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

type Scenario = { name: string; claimBeforeConfirmation: boolean };

describeWithDatabase('Confirmar pagamento não descarta a mensagem pendente', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'g3-confirm-owner@example.test', 'Dono G3')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'g3-confirm', 'G3 Confirmar', true)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId],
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
      version: 'g3-confirm',
      contentMarkdown: 'Pós-venda: responder dúvidas simples e nunca prometer condição nova.',
      sourceRefs: [],
      publishedBy: 'g3-confirm-owner',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
    await database.close();
  });

  async function seedPendingPayment() {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const conversationJobId = randomUUID();
    const opportunityId = randomUUID();
    const reservationId = randomUUID();
    const verificationId = randomUUID();
    const inboundMessageId = `wamid.g3.${conversationId}`;
    const startsAt = new Date(Date.now() + 24 * 60 * 60_000);

    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, 'Cliente G3', 'Comprovante enviado')`,
      [contactId, tenantId, `${customerNumber}-${contactId.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Paguei o Pix. O horário está confirmado?', now(), 'INBOUND')`,
      [tenantId, conversationId, inboundMessageId],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id,
         generation, available_at
       ) VALUES ($1, $2, $3, $4, $5, 1, now() - interval '1 second')`,
      [conversationJobId, tenantId, conversationId, phoneNumberId, inboundMessageId],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action, proposed_action, summary
       ) VALUES ($1, $2, $3, $4, 'PAYMENT_PENDING_VERIFICATION', 'QUENTE',
         '[]'::jsonb, '[]'::jsonb, 'Comprovante aguardando conferência.',
         'Aguardar conferência humana.', 'NONE', '{}'::jsonb)`,
      [opportunityId, tenantId, conversationId, contactId],
    );
    await pool.query(
      `INSERT INTO calendar_reservations (
         id, tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
         starts_at, ends_at, status, hold_expires_at, idempotency_key
       ) VALUES ($1, $2, $3, 'svc_g3_confirm', 'Corte', 'Cliente G3',
         $4, $5, 'AGUARDANDO_PIX', now() + interval '30 minutes', $6)`,
      [
        reservationId,
        tenantId,
        conversationId,
        startsAt,
        new Date(startsAt.getTime() + 30 * 60_000),
        `g3-confirm-${reservationId}`,
      ],
    );
    await pool.query(
      `INSERT INTO payment_verifications (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         calendar_reservation_id, source_external_message_id, expected_amount_cents,
         receipt_received_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 5000, now())`,
      [
        verificationId,
        tenantId,
        contactId,
        conversationId,
        opportunityId,
        reservationId,
        inboundMessageId,
      ],
    );

    return {
      contactId,
      conversationId,
      conversationJobId,
      reservationId,
      verificationId,
    };
  }

  async function jobState(conversationId: string) {
    const result = await pool.query<{
      generation: string;
      processed_generation: string;
      processing_generation: string | null;
      claim_token: string | null;
      decision_generation: string | null;
      decision: unknown | null;
    }>(
      `SELECT generation, processed_generation, processing_generation, claim_token,
              decision_generation, decision
       FROM conversation_jobs
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    return result.rows[0]!;
  }

  it.each([
    { name: 'com o turno pendente', claimBeforeConfirmation: false },
    { name: 'com o turno em voo', claimBeforeConfirmation: true },
  ] satisfies Scenario[])(
    '$name, a resposta sai uma vez depois da confirmação',
    async (scenario) => {
      const seeded = await seedPendingPayment();

      const staleJob = scenario.claimBeforeConfirmation ? await database.claimSalesJob() : null;
      if (scenario.claimBeforeConfirmation) {
        expect(staleJob?.conversationId).toBe(seeded.conversationId);
      }

      const confirmationSends: string[] = [];
      const verification = await database.decidePaymentVerification(
        owner,
        tenantId,
        seeded.verificationId,
        { result: 'CONFIRMED', amountCents: 5000, note: null },
        'g3-confirm-test',
      );
      expect(verification.status).toBe('ok');
      if (verification.status !== 'ok' || verification.result !== 'CONFIRMED') {
        throw new Error('expected the payment confirmation to commit');
      }

      // A mensagem do cliente continua devida: a geração pendente não foi
      // marcada como processada e o claim em voo foi liberado.
      const afterConfirmation = await jobState(seeded.conversationId);
      expect(afterConfirmation.processed_generation).toBe('0');
      expect(afterConfirmation.generation).toBe('1');
      expect(afterConfirmation.processing_generation).toBeNull();
      expect(afterConfirmation.claim_token).toBeNull();

      // O aviso determinístico de pagamento confirmado sai uma única vez, mesmo
      // se o painel repetir a decisão idempotente.
      const calendar = createCalendarReservations({
        database,
        google: null,
        encryptionKey: null,
      });
      const firstNotice = await calendar.confirmReservationAfterPayment({
        tenantId,
        conversationId: seeded.conversationId,
        sender: async ({ body }) => {
          confirmationSends.push(body);
          return {
            messageId: `wamid.g3.confirm.${seeded.conversationId}.${confirmationSends.length}`,
          };
        },
        reservation: 'reservation' in verification ? verification.reservation : null,
      });
      expect(firstNotice.customerNotice).toBe('sent');
      const retried = await database.decidePaymentVerification(
        owner,
        tenantId,
        seeded.verificationId,
        { result: 'CONFIRMED', amountCents: 5000, note: null },
        'g3-confirm-test-retry',
      );
      expect(retried).toEqual(
        expect.objectContaining({ status: 'ok', result: 'CONFIRMED', idempotent: true }),
      );
      const secondNotice = await calendar.confirmReservationAfterPayment({
        tenantId,
        conversationId: seeded.conversationId,
        sender: async ({ body }) => {
          confirmationSends.push(body);
          return {
            messageId: `wamid.g3.confirm.${seeded.conversationId}.${confirmationSends.length}`,
          };
        },
        reservation: 'reservation' in retried ? retried.reservation : null,
      });
      expect(secondNotice.customerNotice).toBe('already');
      expect(confirmationSends).toHaveLength(1);
      expect(confirmationSends[0]).toContain('Pagamento confirmado!');

      // Um turno antigo, preparado antes da confirmação, não vence o save nem
      // envia a resposta fora de contexto.
      if (staleJob) {
        const staleSends: string[] = [];
        const stale = await processSalesJob({
          database,
          job: staleJob,
          adapters: {
            decide: async () => replyDecision,
            sendWhatsAppText: async ({ body }) => {
              staleSends.push(body);
              return { messageId: `wamid.g3.stale.${seeded.conversationId}.${staleSends.length}` };
            },
          },
        });
        expect(stale.outcome).toBe('superseded');
        expect(staleSends).toHaveLength(0);
      }

      // O job é reivindicado de novo e o turno nasce depois da confirmação.
      const freshJob = await database.claimSalesJob();
      if (!freshJob) throw new Error('expected the pending generation to be claimable again');
      expect(freshJob.conversationId).toBe(seeded.conversationId);
      expect(freshJob.generation).toBe(1);

      const contexts: ContextPack[] = [];
      const freshSends: string[] = [];
      const fresh = await processSalesJob({
        database,
        job: freshJob,
        adapters: {
          decide: async (context) => {
            contexts.push(context);
            return replyDecision;
          },
          sendWhatsAppText: async ({ body }) => {
            freshSends.push(body);
            return { messageId: `wamid.g3.fresh.${seeded.conversationId}.${freshSends.length}` };
          },
        },
      });
      expect(fresh.outcome).toBe('delivered');
      // Comprovante na conversa pode ser respondido pelo texto determinístico do
      // backend; o que importa é sair exatamente uma resposta, não duas.
      expect(freshSends).toHaveLength(1);
      expect(contexts).toHaveLength(1);
      expect(contexts[0]!.contact.stage).toBe('Comprou');
      expect(contexts[0]!.contact.relationship).toBe('CLIENT');
      expect(contexts[0]!.recent_messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            direction: 'INBOUND',
            body: 'Paguei o Pix. O horário está confirmado?',
          }),
        ]),
      );

      const replies = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM messages
       WHERE tenant_id = $1 AND conversation_id = $2 AND direction = 'OUTBOUND'
         AND text_body = $3`,
        [tenantId, seeded.conversationId, freshSends[0]],
      );
      expect(replies.rows[0]?.count).toBe('1');
    },
  );
});
