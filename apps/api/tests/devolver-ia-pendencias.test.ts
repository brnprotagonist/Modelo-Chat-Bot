import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';

/**
 * Achado #16 da jornada real de 01/12/2026: "Devolver para a IA" deixou a
 * conversa `AI_ACTIVE` com uma `SALES_RETRY_BLOCKED` aberta. Devolver é
 * explícito: fecha o pedido de humano que a devolução já responde e os
 * bloqueios da própria IA da conversa na mesma transação.
 *
 * Achado de produção de 08/12/2026: quando a conversa já está `AI_ACTIVE`, os
 * bloqueios da própria IA (`SALES_RETRY_BLOCKED`, `SALES_DECISION_REJECTED`,
 * `AI_PROVIDER_BUDGET`) ficavam abertos para sempre e o botão do painel não
 * fazia nada. Devolver agora encerra esses bloqueios e, se o cliente falou por
 * último, a IA responde a mensagem que ficou sem resposta.
 *
 * Achado G da jornada real de 02/12/2026: orçamento, pagamento e condição fora
 * da política abertos não bloqueiam a devolução nem são resolvidos por ela. O
 * assunto continua com o dono e a IA volta a atender o resto. Só um envio em
 * curso e o envio incerto de um orçamento (`QUOTE_SEND_UNCERTAIN`) recusam a
 * devolução: alguém precisa conferir se a mensagem chegou ao cliente.
 *
 * Achado de produção de 08/12/2026: devolver uma conversa cuja última mensagem
 * do cliente tinha mais de 24 horas pagava uma inferência que a Meta recusava
 * em 422 (131047, "re-engagement message") e abria um novo bloqueio. Fora da
 * janela de atendimento a devolução encerra os bloqueios e não enfileira o
 * turno: `replyQueued` volta `false` e o painel explica a espera. A pausa de 15
 * minutos da resposta do dono pelo app cai na devolução mesmo sem turno: o
 * cliente que escrever de novo precisa ser atendido na hora.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = 'b2b00000-0000-4000-8000-000000000016';
const owner = 'auth-w2b-return-owner';
const phoneNumberId = 'phone-w2b-devolver';

describeWithDatabase('devolver para a IA encerra as pendências humanas', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'w2b-return-owner@example.test', 'Dono Devolver')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'w2b-devolver', 'W2B Devolver', true)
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
    // A ingestão só cria job com o assistente ou playbook publicado
    // (`salesReady`); o cenário da pausa do app passa pelo webhook.
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: '# Playbook\n\nAtenda com clareza e sem inventar condições comerciais.',
      sourceRefs: [],
      publishedBy: 'test-operator',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database.close();
    await pool.end();
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query(`DELETE FROM conversation_jobs WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM actionable_pendencies WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM messages WHERE tenant_id = $1`, [tenantId]);
  });

  async function openConversation(
    controlState: 'HUMAN_ACTIVE' | 'AI_ACTIVE',
    options: { phoneNumberId?: string | null } = {},
  ) {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, 'Cliente Devolver', 'Em atendimento')`,
      [contactId, tenantId, `5511${conversationId.slice(0, 8).replaceAll('-', '')}`],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, control_state, phone_number_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [conversationId, tenantId, contactId, controlState, options.phoneNumberId ?? null],
    );
    return conversationId;
  }

  async function addMessage(
    conversationId: string,
    direction: 'INBOUND' | 'OUTBOUND',
    externalMessageId: string,
    sentAt: string,
    receivedAt?: string,
  ) {
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type,
         text_body, direction, sent_at, received_at
       ) VALUES ($1, $2, $3, 'text', 'mensagem do teste', $4, $5, COALESCE($6::timestamptz, now()))`,
      [tenantId, conversationId, externalMessageId, direction, sentAt, receivedAt ?? null],
    );
  }

  async function jobFor(conversationId: string) {
    const result = await pool.query<{
      generation: string;
      processed_generation: string;
      latest_external_message_id: string;
    }>(
      `SELECT generation, processed_generation, latest_external_message_id
       FROM conversation_jobs
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    return result.rows[0] ?? null;
  }

  async function appReplyPause(conversationId: string) {
    const result = await pool.query<{ last_app_echo_at: Date | null }>(
      `SELECT last_app_echo_at FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    return result.rows[0]?.last_app_echo_at ?? null;
  }

  async function whatsappUserIdFor(conversationId: string) {
    const result = await pool.query<{ whatsapp_user_id: string }>(
      `SELECT contacts.whatsapp_user_id
       FROM conversations
       JOIN contacts
         ON contacts.tenant_id = conversations.tenant_id
        AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
      [tenantId, conversationId],
    );
    return result.rows[0]!.whatsapp_user_id;
  }

  /** O caminho do webhook: a mensagem nova do cliente. */
  async function ingestInbound(whatsappUserId: string, externalMessageId: string) {
    const ingested = await database.ingestWhatsAppMessages(phoneNumberId, [
      {
        externalMessageId,
        from: whatsappUserId,
        contactName: 'Cliente Devolver',
        messageType: 'text',
        textBody: 'Oi, voltei',
        interaction: null,
        media: null,
        sentAt: new Date(),
      },
    ]);
    expect(ingested).toBe(true);
  }

  async function openPendency(
    conversationId: string,
    kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK' | 'QUOTE_REQUEST' | 'PAYMENT_VERIFICATION',
    reasonCode: string | null,
  ) {
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, $2, $3, 'CONVERSATION', $4, $4, 'ASSUMIR_CHAT', $5)`,
      [
        tenantId,
        kind,
        `${kind}:${reasonCode ?? 'none'}:${conversationId}`,
        conversationId,
        reasonCode,
      ],
    );
  }

  async function pendencies(conversationId: string) {
    const result = await pool.query<{ kind: string; reason_code: string | null; status: string }>(
      `SELECT kind, reason_code, status FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2
       ORDER BY kind, reason_code`,
      [tenantId, conversationId],
    );
    return result.rows;
  }

  async function controlState(conversationId: string) {
    const result = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    return result.rows[0]?.control_state;
  }

  it('fecha pedido de humano, retry bloqueado e decisão rejeitada na mesma transação', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_RETRY_BLOCKED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_DECISION_REJECTED');

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_DECISION_REJECTED', status: 'RESOLVED' },
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_RETRY_BLOCKED', status: 'RESOLVED' },
      { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'RESOLVED' },
    ]);
    const audit = await pool.query(
      `SELECT 1 FROM audit_events
       WHERE tenant_id = $1 AND target_id = $2 AND action = 'CONVERSATION_RETURNED_TO_AI'`,
      [tenantId, conversationId],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('devolve e fecha o bloqueio de orçamento esgotado no provedor', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'AI_PROVIDER_BUDGET');

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    // O bloqueio do provedor está em RETURN_TO_AI_REASON_CODES: devolver para a
    // IA encerra o alerta da plataforma e a conversa volta a atender.
    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'AI_PROVIDER_BUDGET', status: 'RESOLVED' },
      { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'RESOLVED' },
    ]);
  });

  it('uma falha forçada no fim da transação não fecha nem muda nada', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_RETRY_BLOCKED');
    await pool.query(`
      CREATE OR REPLACE FUNCTION w2b_refuse_return_audit() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'forced failure for the W2B return test';
      END;
      $$ LANGUAGE plpgsql
    `);
    await pool.query(`
      CREATE TRIGGER w2b_refuse_return_audit
      BEFORE INSERT ON audit_events
      FOR EACH ROW WHEN (
        NEW.tenant_id = '${tenantId}'::uuid
        AND NEW.action = 'CONVERSATION_RETURNED_TO_AI'
      )
      EXECUTE FUNCTION w2b_refuse_return_audit()
    `);

    try {
      await expect(
        database.returnConversationToAi(owner, tenantId, conversationId),
      ).rejects.toThrow(/forced failure/);
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS w2b_refuse_return_audit ON audit_events`);
      await pool.query(`DROP FUNCTION IF EXISTS w2b_refuse_return_audit()`);
    }

    expect(await controlState(conversationId)).toBe('HUMAN_ACTIVE');
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_RETRY_BLOCKED', status: 'OPEN' },
      { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'OPEN' },
    ]);
  });

  it('devolve com orçamento e pagamento abertos sem resolver o assunto', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'QUOTE_REQUEST', null);
    await openPendency(conversationId, 'PAYMENT_VERIFICATION', null);

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    // O orçamento e o pagamento seguem com as próprias ações: devolver não
    // define valor nem confirma dinheiro, e a IA continua atendendo o resto.
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'RESOLVED' },
      { kind: 'PAYMENT_VERIFICATION', reason_code: null, status: 'OPEN' },
      { kind: 'QUOTE_REQUEST', reason_code: null, status: 'OPEN' },
    ]);
  });

  it('mantém aberta a condição fora da política e fecha o pedido de humano simples', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'Cliente pediu para falar com uma pessoa');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'Condição fora da política comercial');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_RETRY_BLOCKED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_DECISION_REJECTED');

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    // O cliente pediu 6x e a política permite 3x: só o dono decide essa
    // condição. Devolver resolve o pedido de humano e os bloqueios da IA, mas
    // não fecha a condição que ainda espera resposta (achado G da rodada 2).
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_DECISION_REJECTED', status: 'RESOLVED' },
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_RETRY_BLOCKED', status: 'RESOLVED' },
      {
        kind: 'HUMAN_REQUEST',
        reason_code: 'Cliente pediu para falar com uma pessoa',
        status: 'RESOLVED',
      },
      {
        kind: 'HUMAN_REQUEST',
        reason_code: 'Condição fora da política comercial',
        status: 'OPEN',
      },
    ]);
  });

  it('recusa a devolução enquanto uma mensagem humana ainda está sendo enviada', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await pool.query(
      `INSERT INTO human_message_attempts (
         tenant_id, conversation_id, idempotency_key, actor_auth_subject,
         body_sha256, status
       ) VALUES ($1, $2, $3, $4, $5, 'SENDING')`,
      [tenantId, conversationId, randomUUID(), owner, 'a'.repeat(64)],
    );

    try {
      const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

      expect(returned).toEqual({ status: 'conflict' });
      expect(await controlState(conversationId)).toBe('HUMAN_ACTIVE');
      expect(await pendencies(conversationId)).toEqual([
        { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'OPEN' },
      ]);
    } finally {
      await pool.query(
        `DELETE FROM human_message_attempts
         WHERE tenant_id = $1 AND conversation_id = $2`,
        [tenantId, conversationId],
      );
    }
  });

  it('recusa a devolução e preserva o sinal quando o envio do orçamento está incerto', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'QUOTE_SEND_UNCERTAIN');

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'pending_action' });
    expect(await controlState(conversationId)).toBe('HUMAN_ACTIVE');
    // O envio incerto é o único sinal de que o orçamento pode não ter chegado
    // ao cliente: nada muda até uma pessoa conferir.
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'QUOTE_SEND_UNCERTAIN', status: 'OPEN' },
      { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'OPEN' },
    ]);
    const audit = await pool.query(
      `SELECT 1 FROM audit_events
       WHERE tenant_id = $1 AND target_id = $2 AND action = 'CONVERSATION_RETURNED_TO_AI'`,
      [tenantId, conversationId],
    );
    expect(audit.rowCount).toBe(0);
  });

  it('devolve para a IA depois que o envio incerto do orçamento é resolvido', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'QUOTE_SEND_UNCERTAIN');

    expect(await database.returnConversationToAi(owner, tenantId, conversationId)).toEqual({
      status: 'pending_action',
    });

    // A resolução da pendência (pela ação do dono no envio incerto) é o que
    // libera a devolução: o sinal some porque o fato foi conferido, não
    // porque devolver o apagou.
    await pool.query(
      `UPDATE actionable_pendencies
       SET status = 'RESOLVED', closed_at = now(), next_notification_at = now()
       WHERE tenant_id = $1 AND conversation_id = $2 AND reason_code = 'QUOTE_SEND_UNCERTAIN'`,
      [tenantId, conversationId],
    );

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'QUOTE_SEND_UNCERTAIN', status: 'RESOLVED' },
      { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'RESOLVED' },
    ]);
  });

  it('não apaga a falha de entrega do WhatsApp ao devolver para a IA', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE');
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'WHATSAPP_WINDOW_CLOSED');

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    // Devolver encerra o que a pessoa já pode responder pelo painel, não o
    // fato de uma mensagem não ter chegado ao cliente.
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'WHATSAPP_WINDOW_CLOSED', status: 'OPEN' },
      { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'RESOLVED' },
    ]);
  });

  it('na conversa já ativa na IA, fecha o retry bloqueado e responde a última mensagem do cliente', async () => {
    const conversationId = await openConversation('AI_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_RETRY_BLOCKED');
    await addMessage(conversationId, 'OUTBOUND', 'wamid.w2b.ai.1', '2026-12-08T12:00:00.000Z');
    await addMessage(conversationId, 'INBOUND', 'wamid.w2b.cliente.1', '2026-12-08T12:01:00.000Z');
    // Uma resposta recente do dono pelo app não pode descartar o turno pedido.
    await pool.query(
      `UPDATE conversations SET last_app_echo_at = now() WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: true });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_RETRY_BLOCKED', status: 'RESOLVED' },
    ]);
    // Um único turno enfileirado, apontando para a mensagem que ficou sem resposta.
    expect(await jobFor(conversationId)).toEqual({
      generation: '1',
      processed_generation: '0',
      latest_external_message_id: 'wamid.w2b.cliente.1',
    });
    const pause = await pool.query<{ last_app_echo_at: Date | null }>(
      `SELECT last_app_echo_at FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    expect(pause.rows[0]?.last_app_echo_at).toBeNull();
    const audit = await pool.query(
      `SELECT 1 FROM audit_events
       WHERE tenant_id = $1 AND target_id = $2 AND action = 'CONVERSATION_RETURNED_TO_AI'`,
      [tenantId, conversationId],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('devolve sem resposta quando a última mensagem do cliente tem mais de 24 horas', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_DECISION_REJECTED');
    // A pessoa assumiu depois da mensagem do cliente e o cliente não voltou.
    await pool.query(
      `UPDATE conversations SET control_updated_at = now() - interval '2 days'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    const twentyFiveHoursAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    await addMessage(
      conversationId,
      'INBOUND',
      'wamid.w2b.janela.25h',
      twentyFiveHoursAgo,
      twentyFiveHoursAgo,
    );

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    // Fora da janela de atendimento do WhatsApp a Meta recusa mensagem livre
    // (código 131047): devolver encerra o bloqueio e não paga uma resposta que
    // não pode sair. O painel explica que a IA espera o cliente escrever.
    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    expect(await jobFor(conversationId)).toBeNull();
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_DECISION_REJECTED', status: 'RESOLVED' },
      { kind: 'HUMAN_REQUEST', reason_code: 'HUMAN_REQUESTED', status: 'RESOLVED' },
    ]);
  });

  it('devolve e enfileira a resposta quando a última mensagem do cliente tem menos de 24 horas', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_DECISION_REJECTED');
    await pool.query(
      `UPDATE conversations SET control_updated_at = now() - interval '2 days'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    const twentyThreeHoursAgo = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString();
    await addMessage(
      conversationId,
      'INBOUND',
      'wamid.w2b.janela.23h',
      twentyThreeHoursAgo,
      twentyThreeHoursAgo,
    );

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: true });
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    // Um único turno enfileirado, apontando para a mensagem que ficou sem resposta.
    expect(await jobFor(conversationId)).toEqual({
      generation: '1',
      processed_generation: '0',
      latest_external_message_id: 'wamid.w2b.janela.23h',
    });
  });

  it('fora da janela, devolver limpa a pausa do app e o cliente que volta recebe um turno', async () => {
    const conversationId = await openConversation('HUMAN_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'HUMAN_REQUEST', 'HUMAN_REQUESTED');
    // O dono assumiu depois da mensagem do cliente e respondeu pelo app do
    // WhatsApp: a pausa de 15 minutos da IA está ativa.
    await pool.query(
      `UPDATE conversations
       SET control_updated_at = now() - interval '2 days',
           last_app_echo_at = now() - interval '5 minutes'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    const twentyFiveHoursAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    await addMessage(
      conversationId,
      'INBOUND',
      'wamid.w2b.pausa.25h',
      twentyFiveHoursAgo,
      twentyFiveHoursAgo,
    );
    const whatsappUserId = await whatsappUserIdFor(conversationId);

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    // Fora da janela a devolução não enfileira nada e a pausa do app cai na
    // mesma hora: o cliente que escrever de novo dentro dos 15 minutos não
    // pode ficar sem resposta (AGENTS.md: nenhuma Etapa cala a IA).
    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await jobFor(conversationId)).toBeNull();

    await ingestInbound(whatsappUserId, 'wamid.w2b.pausa.volta');

    expect(await jobFor(conversationId)).toEqual({
      generation: '1',
      processed_generation: '0',
      latest_external_message_id: 'wamid.w2b.pausa.volta',
    });
    expect(await appReplyPause(conversationId)).toBeNull();
  });

  it('na conversa já ativa na IA, devolver fora da janela também limpa a pausa do app', async () => {
    const conversationId = await openConversation('AI_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_RETRY_BLOCKED');
    await pool.query(
      `UPDATE conversations
       SET control_updated_at = now() - interval '2 days',
           last_app_echo_at = now() - interval '5 minutes'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    const twentyFiveHoursAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    await addMessage(
      conversationId,
      'INBOUND',
      'wamid.w2b.pausa.ai.25h',
      twentyFiveHoursAgo,
      twentyFiveHoursAgo,
    );
    const whatsappUserId = await whatsappUserIdFor(conversationId);

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await jobFor(conversationId)).toBeNull();

    await ingestInbound(whatsappUserId, 'wamid.w2b.pausa.ai.volta');

    expect(await jobFor(conversationId)).toEqual({
      generation: '1',
      processed_generation: '0',
      latest_external_message_id: 'wamid.w2b.pausa.ai.volta',
    });
    expect(await appReplyPause(conversationId)).toBeNull();
  });

  it('devolver de novo na conversa já ativa na IA não fecha nem enfileira nada novo', async () => {
    const conversationId = await openConversation('AI_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_DECISION_REJECTED');
    await addMessage(conversationId, 'INBOUND', 'wamid.w2b.cliente.2', '2026-12-08T12:01:00.000Z');

    await database.returnConversationToAi(owner, tenantId, conversationId);
    const firstJob = await jobFor(conversationId);
    const second = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(second).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_DECISION_REJECTED', status: 'RESOLVED' },
    ]);
    expect(await jobFor(conversationId)).toEqual(firstJob);
  });

  it('na conversa já ativa na IA, fecha o bloqueio e não enfileira quando a última mensagem é da IA', async () => {
    const conversationId = await openConversation('AI_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_RETRY_BLOCKED');
    await addMessage(conversationId, 'INBOUND', 'wamid.w2b.cliente.3', '2026-12-08T12:01:00.000Z');
    await addMessage(conversationId, 'OUTBOUND', 'wamid.w2b.ai.3', '2026-12-08T12:02:00.000Z');

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_RETRY_BLOCKED', status: 'RESOLVED' },
    ]);
    expect(await jobFor(conversationId)).toBeNull();
  });

  it('na conversa já ativa na IA sem bloqueio da própria IA, devolver não faz nada', async () => {
    const conversationId = await openConversation('AI_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'QUOTE_REQUEST', null);
    await addMessage(conversationId, 'INBOUND', 'wamid.w2b.cliente.4', '2026-12-08T12:01:00.000Z');

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: false });
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'QUOTE_REQUEST', reason_code: null, status: 'OPEN' },
    ]);
    expect(await jobFor(conversationId)).toBeNull();
    const audit = await pool.query(
      `SELECT 1 FROM audit_events
       WHERE tenant_id = $1 AND target_id = $2 AND action = 'CONVERSATION_RETURNED_TO_AI'`,
      [tenantId, conversationId],
    );
    expect(audit.rowCount).toBe(0);
  });

  it('recusa a devolução com o envio do orçamento incerto também na conversa já ativa na IA', async () => {
    const conversationId = await openConversation('AI_ACTIVE', { phoneNumberId });
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'QUOTE_SEND_UNCERTAIN');
    await openPendency(conversationId, 'CRITICAL_BLOCK', 'SALES_RETRY_BLOCKED');
    await addMessage(conversationId, 'INBOUND', 'wamid.w2b.cliente.5', '2026-12-08T12:01:00.000Z');

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);

    expect(returned).toEqual({ status: 'pending_action' });
    expect(await pendencies(conversationId)).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'QUOTE_SEND_UNCERTAIN', status: 'OPEN' },
      { kind: 'CRITICAL_BLOCK', reason_code: 'SALES_RETRY_BLOCKED', status: 'OPEN' },
    ]);
    expect(await jobFor(conversationId)).toBeNull();
  });
});
