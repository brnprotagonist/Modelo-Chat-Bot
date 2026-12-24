import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { WHATSAPP_WINDOW_CLOSED_REASON } from '../src/sales/meta.js';
import { processSalesJob } from '../src/sales/worker.js';
import { webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '11111111-1111-4111-8111-111111111111';
const appSecret = 'meta-app-secret-ticket-326';
const verifyToken = 'verify-token-ticket-326';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const phoneNumberId = 'phone-robinson-sales';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';
const catalogPath = 'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md';

const validDecision: SalesTurnDecision = {
  reply_parts: ['Pode me contar um pouco mais sobre o que você precisa?'],
  intent: 'REFORMA_SOFA',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente declarou interesse em reforma de sofá'],
  classification_reason: 'Existe necessidade concreta, mas ainda faltam dados para avançar.',
  objection: null,
  facts_learned: [{ key: 'item', value: 'sofá' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: ['fotos'],
  next_best_action: 'Pedir foto do sofá.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [{ key: 'item', value: 'sofá' }],
  opportunity_updates: [{ key: 'stage', value: 'DISCOVERY' }],
};

function payload(from: string, id: string, body: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket326',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Teste' }, wa_id: from }],
              messages: [
                {
                  from,
                  id,
                  timestamp: '1725000300',
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

const { postWebhook } = webhookHelpers(appSecret);

async function ingestInbound(from: string, id: string, body: string) {
  const app = await buildApp({
    databaseUrl: databaseUrl!,
    neonAuthBaseUrl: 'http://127.0.0.1:1',
    authCookieSecret: cookieSecret,
    webOrigin: 'http://127.0.0.1:5173',
    metaAppSecret: appSecret,
    metaWebhookVerifyToken: verifyToken,
  });
  try {
    expect((await postWebhook(app, payload(from, id, body))).statusCode).toBe(200);
  } finally {
    await app.close();
  }
}

async function claimNextJob() {
  const pool = new Pool({ connectionString: databaseUrl! });
  try {
    // The webhook debounces the burst window with available_at in the future.
    // The test makes the job due directly instead of sleeping through the window.
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1`,
      [tenantId],
    );
  } finally {
    await pool.end();
  }
  const database = createDatabase(databaseUrl!);
  try {
    const job = await database.claimSalesJob();
    if (!job) throw new Error('expected a claimable sales job');
    return job;
  } finally {
    await database.close();
  }
}

async function salesJobRow(jobId: string) {
  const pool = new Pool({ connectionString: databaseUrl! });
  try {
    const result = await pool.query<{
      generation: string;
      processed_generation: string;
      processing_generation: string | null;
      send_state: string;
      retry_count: number;
      last_error: string | null;
      conversation_id: string;
    }>(
      `SELECT generation, processed_generation, processing_generation, send_state,
              retry_count, last_error, conversation_id
       FROM conversation_jobs WHERE id = $1`,
      [jobId],
    );
    return result.rows[0]!;
  } finally {
    await pool.end();
  }
}

async function openPendencyReasonCodes(conversationId: string) {
  const pool = new Pool({ connectionString: databaseUrl! });
  try {
    const result = await pool.query<{ reason_code: string }>(
      `SELECT reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'
       ORDER BY reason_code`,
      [tenantId, conversationId],
    );
    return result.rows.map((row) => row.reason_code);
  } finally {
    await pool.end();
  }
}

/** Chamadas de IA registradas do tenant, para provar que o turno não pagou inferência. */
async function aiUsageCalls() {
  const pool = new Pool({ connectionString: databaseUrl! });
  try {
    const result = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ai_usage_calls WHERE tenant_id = $1`,
      [tenantId],
    );
    return Number(result.rows[0]?.count ?? '0');
  } finally {
    await pool.end();
  }
}

async function clearPendingSalesJobs() {
  const pool = new Pool({ connectionString: databaseUrl! });
  try {
    await pool.query('DELETE FROM conversation_jobs WHERE tenant_id = $1', [tenantId]);
  } finally {
    await pool.end();
  }
}

describeWithDatabase('sales job interface', () => {
  let playbookMarkdown = '';

  beforeEach(clearPendingSalesJobs);

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    playbookMarkdown = await readFile(
      new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
      'utf8',
    );
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: playbookMarkdown,
      sourceRefs: [playbookPath, catalogPath],
      publishedBy: 'test-operator',
    });
  });

  it('finishes without send for a contact outside the controlled test allowlist', async () => {
    await ingestInbound('5513992000001', 'wamid.job.allowlist', 'Oi');
    const job = await claimNextJob();
    const database = createDatabase(databaseUrl!);
    let decideCalls = 0;
    try {
      const outcome = await processSalesJob({
        database,
        job,
        allowedWhatsappUserIds: new Set(['5513991000000']),
        adapters: {
          decide: async () => {
            decideCalls += 1;
            return validDecision;
          },
          sendWhatsAppText: async () => ({ messageId: 'should-not-send-outside-allowlist' }),
        },
      });

      expect(outcome).toEqual({
        outcome: 'without_send',
        reason: 'Contact is outside the controlled test allowlist',
      });
      expect(decideCalls).toBe(0);
      expect(await database.claimSalesJob()).toBeNull();
    } finally {
      await database.close();
    }
    expect(await salesJobRow(job.id)).toMatchObject({
      processing_generation: null,
      send_state: 'NONE',
      retry_count: 0,
      last_error: 'Contact is outside the controlled test allowlist',
    });
  });

  it('finishes without the AI call when the newest inbound is older than 24 hours', async () => {
    await ingestInbound('5513992000003', 'wamid.job.window-closed', 'Oi, ainda tem?');
    // O webhook registra a chegada agora; o cliente escreveu há 25 horas e a
    // Meta só aceitaria template aprovado. O relógio do turno é o do banco.
    const pool = new Pool({ connectionString: databaseUrl! });
    try {
      await pool.query(
        `UPDATE messages SET received_at = now() - interval '25 hours'
         WHERE tenant_id = $1 AND external_message_id = 'wamid.job.window-closed'`,
        [tenantId],
      );
    } finally {
      await pool.end();
    }
    const usageBefore = await aiUsageCalls();
    const job = await claimNextJob();

    const database = createDatabase(databaseUrl!);
    const calls: string[] = [];
    const recordingDatabase = new Proxy(database, {
      get(target, property, receiver) {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          calls.push(String(property));
          return (value as (...values: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    let decideCalls = 0;
    try {
      const outcome = await processSalesJob({
        database: recordingDatabase,
        job,
        adapters: {
          decide: async () => {
            decideCalls += 1;
            throw new Error('the model must not be called outside the 24 hour window');
          },
          sendWhatsAppText: async () => ({ messageId: 'should-not-send-outside-window' }),
        },
      });

      // Fora da janela não há resposta a pagar nem decisão a tomar: o turno
      // termina sem bloqueio para o dono (achado de produção de 08/12/2026).
      expect(outcome).toEqual({ outcome: 'without_send', reason: WHATSAPP_WINDOW_CLOSED_REASON });
      expect(decideCalls).toBe(0);
      // Nem o contexto da rodada nem a reserva da consulta começam fora da janela.
      expect(calls).toContain('getConversationLastInbound');
      expect(calls).not.toContain('openPendencies');
      expect(calls).not.toContain('beginAiCall');
    } finally {
      await database.close();
    }

    expect(await salesJobRow(job.id)).toMatchObject({
      processing_generation: null,
      send_state: 'NONE',
      last_error: WHATSAPP_WINDOW_CLOSED_REASON,
    });
    expect(await openPendencyReasonCodes(job.conversationId)).toEqual([]);
    expect(await aiUsageCalls()).toBe(usageBefore);
  });

  it('marks an interrupted send as uncertain instead of resending it', async () => {
    await ingestInbound('5513992000002', 'wamid.job.stale-send', 'Oi');
    const claimed = await claimNextJob();
    const pool = new Pool({ connectionString: databaseUrl! });
    try {
      await pool.query(
        `UPDATE conversation_jobs SET send_state = 'SENDING', decision_generation = generation
         WHERE id = $1`,
        [claimed.id],
      );
    } finally {
      await pool.end();
    }
    const job = {
      ...claimed,
      sendState: 'SENDING' as const,
      decisionGeneration: claimed.generation,
    };

    const database = createDatabase(databaseUrl!);
    try {
      const outcome = await processSalesJob({
        database,
        job,
        adapters: {
          decide: async () => {
            throw new Error('stale send must not reach the model');
          },
          sendWhatsAppText: async () => ({ messageId: 'should-not-resend' }),
        },
      });
      expect(outcome.outcome).toBe('send_uncertain');
    } finally {
      await database.close();
    }

    const row = await salesJobRow(claimed.id);
    expect(row).toMatchObject({ send_state: 'UNCERTAIN', processing_generation: null });
    expect(row.processed_generation).toBe(row.generation);
    expect(await openPendencyReasonCodes(row.conversation_id)).toEqual(['SALES_SEND_UNCERTAIN']);
  });

  it('sends the approved entry flow as one delivered outcome without the model', async () => {
    await publishPlaybookVersion(databaseUrl!, {
      tenantId,
      version: 'entry-job-326',
      contentMarkdown: '# Playbook entry job\n\n## Identidade\nAtendimento de teste.',
      sourceRefs: ['PLAYBOOK.md', 'ENTRY-FLOW.json'],
      publishedBy: 'test-operator',
      entryFlow: {
        messages: [
          { type: 'text', body: 'Oi! Me conta o que você precisa.' },
          { type: 'text', body: 'A gente continua por aqui.' },
          {
            type: 'reply_buttons',
            body: 'Como quer seguir?',
            buttons: [{ id: 'GO', title: 'Seguir' }],
          },
        ],
      },
    });
    const sends: string[] = [];
    try {
      await ingestInbound('5513992000003', 'wamid.job.entry-flow', 'Oi');
      const job = await claimNextJob();
      const database = createDatabase(databaseUrl!);
      try {
        const outcome = await processSalesJob({
          database,
          job,
          adapters: {
            decide: async () => {
              throw new Error('entry flow must not call the model');
            },
            sendWhatsAppText: async ({ body }) => {
              sends.push(body);
              return { messageId: `wamid.job.entry.${sends.length}` };
            },
            sendWhatsAppReplyButtons: async ({ body }) => {
              sends.push(body);
              return { messageId: `wamid.job.entry.${sends.length}` };
            },
          },
        });
        expect(outcome).toEqual({ outcome: 'delivered', replyPartCount: 3 });
      } finally {
        await database.close();
      }
      expect(sends).toEqual([
        'Oi! Me conta o que você precisa.',
        'A gente continua por aqui.',
        'Como quer seguir?',
      ]);
      const row = await salesJobRow(job.id);
      expect(row).toMatchObject({ send_state: 'SENT', processing_generation: null });
      expect(row.processed_generation).toBe(row.generation);
      const pool = new Pool({ connectionString: databaseUrl! });
      try {
        const conversation = await pool.query<{ sent: boolean }>(
          `SELECT entry_flow_sent_at IS NOT NULL AS sent FROM conversations WHERE id = $1`,
          [row.conversation_id],
        );
        expect(conversation.rows[0]?.sent).toBe(true);
      } finally {
        await pool.end();
      }
    } finally {
      await publishPlaybookVersion(databaseUrl!, {
        tenantId,
        version: '0.4',
        contentMarkdown: playbookMarkdown,
        sourceRefs: [playbookPath, catalogPath],
        publishedBy: 'test-operator',
      });
    }
  });

  it('keeps the AI active when a retry opens the block and the next attempt sends', async () => {
    const from = '5513992000006';
    await ingestInbound(from, 'wamid.job.retry-silence', 'Quais horários vocês têm?');
    const firstJob = await claimNextJob();

    const firstDatabase = createDatabase(databaseUrl!);
    try {
      const first = await processSalesJob({
        database: firstDatabase,
        job: firstJob,
        adapters: {
          decide: async () => {
            throw new Error('AI gateway unavailable');
          },
          sendWhatsAppText: async () => ({ messageId: 'should-not-send-after-retry' }),
        },
      });
      expect(first).toEqual({ outcome: 'retry', reason: 'AI gateway unavailable' });
    } finally {
      await firstDatabase.close();
    }

    const blocked = await salesJobRow(firstJob.id);
    expect(await openPendencyReasonCodes(blocked.conversation_id)).toEqual(['SALES_RETRY_BLOCKED']);

    const pool = new Pool({ connectionString: databaseUrl! });
    try {
      await pool.query(
        `UPDATE conversation_jobs SET available_at = now() - interval '1 second' WHERE id = $1`,
        [firstJob.id],
      );
    } finally {
      await pool.end();
    }

    const secondDatabase = createDatabase(databaseUrl!);
    try {
      const secondJob = await secondDatabase.claimSalesJob();
      if (!secondJob) throw new Error('expected the retried sales job');
      const second = await processSalesJob({
        database: secondDatabase,
        job: secondJob,
        adapters: {
          decide: async () => validDecision,
          sendWhatsAppText: async () => ({ messageId: 'wamid.job.retry-silence.reply' }),
        },
      });
      expect(second).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    } finally {
      await secondDatabase.close();
    }

    const check = new Pool({ connectionString: databaseUrl! });
    try {
      // A própria resposta da IA fechou o bloqueio do retry sem abrir os 15
      // minutos de silêncio (achado G da jornada real de 02/12/2026).
      const conversation = await check.query<{ control_state: string }>(
        `SELECT control_state FROM conversations WHERE id = $1`,
        [blocked.conversation_id],
      );
      expect(conversation.rows[0]?.control_state).toBe('AI_ACTIVE');
      const block = await check.query<{ status: string }>(
        `SELECT status FROM actionable_pendencies
         WHERE tenant_id = $1 AND conversation_id = $2
           AND kind = 'CRITICAL_BLOCK' AND reason_code = 'SALES_RETRY_BLOCKED'`,
        [tenantId, blocked.conversation_id],
      );
      expect(block.rows).toEqual([{ status: 'RESOLVED' }]);
    } finally {
      await check.end();
    }

    // O próximo inbound continua com a IA: o job volta a ser reivindicável.
    await ingestInbound(from, 'wamid.job.retry-silence.next', 'E o preço do treinamento?');
    const nextJob = await claimNextJob();
    expect(nextJob.conversationId).toBe(blocked.conversation_id);

    const nextDatabase = createDatabase(databaseUrl!);
    try {
      const next = await processSalesJob({
        database: nextDatabase,
        job: nextJob,
        adapters: {
          decide: async () => validDecision,
          sendWhatsAppText: async () => ({ messageId: 'wamid.job.retry-silence.next.reply' }),
        },
      });
      expect(next).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    } finally {
      await nextDatabase.close();
    }
  });

  it('retries the job when an incoming media message has no media adapters', async () => {
    await ingestInbound('5513992000004', 'wamid.job.media', 'Segue a foto do sofá');
    const pool = new Pool({ connectionString: databaseUrl! });
    try {
      const message = await pool.query<{ id: string }>(
        `SELECT id FROM messages WHERE tenant_id = $1 AND external_message_id = $2`,
        [tenantId, 'wamid.job.media'],
      );
      await pool.query(
        `INSERT INTO message_media (
           tenant_id, message_id, external_media_id, kind, storage_key
         ) VALUES ($1, $2, 'media-job-326', 'IMAGE', 'tenant/media-job-326')`,
        [tenantId, message.rows[0]!.id],
      );
    } finally {
      await pool.end();
    }
    const job = await claimNextJob();

    const database = createDatabase(databaseUrl!);
    try {
      const outcome = await processSalesJob({
        database,
        job,
        adapters: {
          decide: async () => validDecision,
          sendWhatsAppText: async () => ({ messageId: 'should-not-send-before-media' }),
        },
      });
      expect(outcome).toEqual({
        outcome: 'retry',
        reason: 'Media adapters are unavailable for an incoming media message',
      });
    } finally {
      await database.close();
    }

    const row = await salesJobRow(job.id);
    expect(row).toMatchObject({
      processing_generation: null,
      retry_count: 1,
      last_error: 'Media adapters are unavailable for an incoming media message',
    });
    expect(await openPendencyReasonCodes(row.conversation_id)).toEqual(['SALES_RETRY_BLOCKED']);
  });

  it('opens a verification that only the owner confirms from a receipt without a sent quote', async () => {
    await ingestInbound('5513992000005', 'wamid.job.payment', 'Já paguei, segue o comprovante');
    const job = await claimNextJob();

    const database = createDatabase(databaseUrl!);
    try {
      const outcome = await processSalesJob({
        database,
        job,
        adapters: {
          decide: async () => validDecision,
          sendWhatsAppText: async () => ({ messageId: 'wamid.job.payment.reply' }),
        },
      });
      expect(outcome).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    } finally {
      await database.close();
    }

    const pool = new Pool({ connectionString: databaseUrl! });
    try {
      const verifications = await pool.query(
        `SELECT status, quote_request_id, confirmed_amount_cents FROM payment_verifications
         WHERE tenant_id = $1 AND source_external_message_id = 'wamid.job.payment'`,
        [tenantId],
      );
      expect(verifications.rows).toEqual([
        { status: 'PENDING_VERIFICATION', quote_request_id: null, confirmed_amount_cents: null },
      ]);
    } finally {
      await pool.end();
    }
    const row = await salesJobRow(job.id);
    expect(await openPendencyReasonCodes(row.conversation_id)).not.toContain(
      'PAYMENT_VERIFICATION',
    );
  });

  it('retries when the model provider errors without sending a reply', async () => {
    await ingestInbound('5513992000006', 'wamid.job.provider-error', 'Quero reformar meu sofá');
    const job = await claimNextJob();
    let sends = 0;

    const database = createDatabase(databaseUrl!);
    try {
      const outcome = await processSalesJob({
        database,
        job,
        adapters: {
          decide: async () => {
            throw new Error('provider unavailable');
          },
          sendWhatsAppText: async () => {
            sends += 1;
            return { messageId: 'should-not-send-provider-error' };
          },
        },
      });
      expect(outcome).toEqual({ outcome: 'retry', reason: 'provider unavailable' });
    } finally {
      await database.close();
    }

    expect(sends).toBe(0);
    expect(await salesJobRow(job.id)).toMatchObject({
      processing_generation: null,
      retry_count: 1,
      last_error: 'provider unavailable',
    });
  });

  it('finishes without send when a human takes the conversation before the commercial update', async () => {
    await ingestInbound('5513992000007', 'wamid.job.human-active', 'Quero reformar meu sofá');
    const job = await claimNextJob();
    let sends = 0;
    const pool = new Pool({ connectionString: databaseUrl! });

    const database = createDatabase(databaseUrl!);
    try {
      const outcome = await processSalesJob({
        database,
        job,
        adapters: {
          decide: async (context: ContextPack) => {
            expect(context.tenant.id).toBe(tenantId);
            // A human takes control between the decision and the commercial update.
            await pool.query(
              `UPDATE conversations SET control_state = 'HUMAN_ACTIVE' WHERE id = $1`,
              [job.conversationId],
            );
            return validDecision;
          },
          sendWhatsAppText: async () => {
            sends += 1;
            return { messageId: 'should-not-send-while-human-active' };
          },
        },
      });
      expect(outcome).toEqual({
        outcome: 'without_send',
        reason: 'Conversation became HUMAN_ACTIVE before commercial state update',
      });
    } finally {
      await database.close();
      await pool.end();
    }

    expect(sends).toBe(0);
    const row = await salesJobRow(job.id);
    expect(row).toMatchObject({
      processing_generation: null,
      last_error: 'Conversation became HUMAN_ACTIVE before commercial state update',
    });
  });

  it('stops at an uncertain reply part and leaves nothing to claim', async () => {
    await ingestInbound('5513992000008', 'wamid.job.uncertain-send', 'Quero entender melhor');
    const job = await claimNextJob();
    const attempts: string[] = [];
    let part = 0;

    const database = createDatabase(databaseUrl!);
    try {
      const outcome = await processSalesJob({
        database,
        job,
        adapters: {
          decide: async () => ({
            ...validDecision,
            reply_parts: ['Primeira parte confirmada', 'Segunda parte com resultado incerto'],
          }),
          sendWhatsAppText: async ({ body }) => {
            attempts.push(body);
            part += 1;
            return part === 1
              ? { messageId: 'wamid.job.uncertain.1' }
              : { failure: 'uncertain', reason: 'Meta send outcome is uncertain' };
          },
        },
      });
      expect(outcome).toEqual({ outcome: 'send_settled' });
      expect(await database.claimSalesJob()).toBeNull();
    } finally {
      await database.close();
    }

    expect(attempts).toEqual(['Primeira parte confirmada', 'Segunda parte com resultado incerto']);
    const row = await salesJobRow(job.id);
    expect(row).toMatchObject({ send_state: 'UNCERTAIN', processing_generation: null });
    expect(row.processed_generation).toBe(row.generation);
    expect(await openPendencyReasonCodes(row.conversation_id)).toEqual(['SALES_SEND_UNCERTAIN']);
  });
});
