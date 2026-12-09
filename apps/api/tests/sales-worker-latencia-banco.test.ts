import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { processSalesJob } from '../src/sales/worker.js';

/**
 * Cada ida ao Neon custa cerca de 160 ms em produção. A reserva da consulta de
 * IA corre junto do contexto da rodada, e a gravação do fim da consulta corre
 * junto do envio; o turno só termina depois que ela foi gravada.
 */

type Database = ReturnType<typeof createDatabase>;

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = 'b2b00000-0000-4000-8000-0000000004f2';
const phoneNumberId = 'w-latencia-banco';
const owner = 'auth-w-latencia-banco-owner';

const replyDecision: SalesTurnDecision = {
  reply_parts: ['Claro! Me conta o tamanho do sofá que você quer reformar?'],
  intent: 'REFORMA_SOFA',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente quer reformar o sofá'],
  classification_reason: 'Cliente iniciou a conversa sobre reforma.',
  objection: null,
  facts_learned: [{ key: 'item', value: 'sofá' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Entender o tamanho do sofá.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

/** Registro de eventos; `seen` espera um evento por no máximo 250 ms. */
function eventLog() {
  const events: string[] = [];
  const waiters: Array<{ event: string; resolve: () => void }> = [];
  return {
    events,
    push(event: string) {
      events.push(event);
      for (const waiter of waiters) if (waiter.event === event) waiter.resolve();
    },
    seen(event: string): Promise<unknown> {
      if (events.includes(event)) return Promise.resolve();
      return Promise.race([
        new Promise<void>((resolve) => waiters.push({ event, resolve })),
        sleep(250),
      ]);
    },
  };
}

/**
 * A reserva e a leitura de Pendências do contexto só terminam depois que a
 * outra começou, e a gravação do fim espera o envio: em série, cada espera
 * vence o prazo e a ordem registrada denuncia a sequência.
 */
function recordingDatabase(database: Database, log: ReturnType<typeof eventLog>): Database {
  const wrappers: Record<string, (method: (...args: unknown[]) => Promise<unknown>) => unknown> = {
    beginAiCall:
      (method) =>
      async (...args: unknown[]) => {
        log.push('begin:start');
        const result = await method(...args);
        await log.seen('context:start');
        log.push('begin:end');
        return result;
      },
    openPendencies:
      (method) =>
      async (...args: unknown[]) => {
        log.push('context:start');
        const result = await method(...args);
        await log.seen('begin:start');
        log.push('context:end');
        return result;
      },
    finishAiCall:
      (method) =>
      async (...args: unknown[]) => {
        log.push('finish:start');
        await log.seen('send');
        const result = await method(...args);
        log.push('finish:end');
        return result;
      },
  };
  return new Proxy(database, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      const method = (...args: unknown[]) =>
        (value as (...values: unknown[]) => Promise<unknown>).apply(target, args);
      const wrap = typeof property === 'string' ? wrappers[property] : undefined;
      return wrap ? wrap(method) : method;
    },
  });
}

describeWithDatabase('latência do turno de vendas no banco real', () => {
  let pool: Pool;
  let database: Database;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'w-latencia-banco-owner@example.test', 'Dono Latência')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'w-latencia-banco', 'W Latência Banco', true)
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
      version: '0.4',
      contentMarkdown: 'Reforma de sofá: entender o tamanho e o tecido antes de falar de valor.',
      sourceRefs: [],
      publishedBy: owner,
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
    await database.close();
  });

  it('reserva a consulta junto do contexto e envia antes de gravar o fim da consulta', async () => {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const message = `wamid.latencia.banco.${conversationId}`;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, '5511990004242', 'Cliente da latência', 'Novo')`,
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
       ) VALUES ($1, $2, $3, 'text', 'Oi, quero reformar meu sofá', now(), 'INBOUND')`,
      [tenantId, conversationId, message],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation
       ) VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, message],
    );
    const job = await database.claimSalesJob();
    if (!job) throw new Error('expected a claimable sales job');

    const log = eventLog();
    let decideCalls = 0;
    const outcome = await processSalesJob({
      database: recordingDatabase(database, log),
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => {
          decideCalls += 1;
          return replyDecision;
        },
        sendWhatsAppText: async () => {
          log.push('send');
          return { messageId: `wamid.latencia.banco.reply.${conversationId}` };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    expect(decideCalls).toBe(1);
    const at = (event: string) => {
      const index = log.events.indexOf(event);
      expect(index, `${event} in ${log.events.join(', ')}`).toBeGreaterThanOrEqual(0);
      return index;
    };
    expect(at('begin:start')).toBeLessThan(at('context:end'));
    expect(at('context:start')).toBeLessThan(at('begin:end'));
    expect(at('send')).toBeLessThan(at('finish:end'));

    const calls = await pool.query<{ status: string; source: string }>(
      `SELECT status, source FROM ai_usage_calls WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(calls.rows).toEqual([{ status: 'SUCCEEDED', source: 'SALES' }]);
  });
});
