import type { PoolClient } from 'pg';

/**
 * Handoff: único dono de `conversations.control_state`.
 *
 * Uma Pendência acionável aberta mantém a conversa em `HUMAN_ACTIVE`: a IA não
 * envia nada. Quando a última Pendência é resolvida por uma ação humana, a
 * conversa continua em `HUMAN_ACTIVE` por `HANDOFF_RESUME_DELAY_MS` e só então
 * volta para `AI_ACTIVE`. Cada nova ação humana reinicia a contagem.
 */
export const HANDOFF_RESUME_DELAY_MS = 15 * 60 * 1_000;

/** Intervalo entre lembretes ao dono enquanto a Pendência segue aberta. */
export const HANDOFF_REMINDER_INTERVAL_MS = 30 * 60 * 1_000;

export type HandoffTarget = {
  tenantId: string;
  conversationId: string;
};

/**
 * Uma Pendência que conta como Handoff.
 *
 * Bloqueios operacionais da própria IA — limite de uso, falha de envio,
 * decisão rejeitada — alertam o dono mas não transferem o controle da
 * conversa: a IA continua atendendo. Só conhecimento bloqueante é Handoff,
 * porque depende de uma resposta humana ao cliente. `UNANSWERED_QUESTION` é a
 * Pendência leve "Pergunta sem resposta": avisa o dono e a IA continua a venda.
 * O lembrete de todos eles segue a cadência normal.
 */
export const OPEN_HANDOFF_PENDENCY_SQL = `status = 'OPEN'
  AND kind <> 'UNANSWERED_QUESTION'
  AND (
    kind <> 'CRITICAL_BLOCK'
    OR reason_code IN ('KNOWLEDGE_CONFLICT', 'KNOWLEDGE_GAP')
  )`;

/** A pessoa assume a conversa para agir na Pendência. */
export async function takeoverHandoff(
  client: PoolClient,
  input: HandoffTarget & { ownerAuthSubject: string | null },
): Promise<void> {
  await client.query(
    `UPDATE conversations
     SET control_state = 'HUMAN_ACTIVE', human_owner_auth_subject = $3,
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2`,
    [input.tenantId, input.conversationId, input.ownerAuthSubject],
  );
}

/** Ação humana que resolve ou retoma a Pendência e reinicia os 15 minutos. */
export async function recordHumanHandoffAction(
  client: PoolClient,
  input: HandoffTarget & { ownerAuthSubject?: string | null },
): Promise<void> {
  await client.query(
    `UPDATE conversations
     SET control_state = 'HUMAN_ACTIVE',
         human_owner_auth_subject = COALESCE($3, human_owner_auth_subject),
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2`,
    [input.tenantId, input.conversationId, input.ownerAuthSubject ?? null],
  );
}

/**
 * Silencia a conversa quando a Pendência de Handoff não pôde ser aberta.
 *
 * O aviso ao cliente já saiu: continuar `AI_ACTIVE` faria a IA falar depois de
 * prometer uma pessoa. Sem Pendência não há alerta para o dono, então o erro
 * fica em `conversation_jobs.last_error`, que o worker e o painel já leem.
 */
export async function holdConversationForHuman(
  client: PoolClient,
  input: HandoffTarget & { error: string },
): Promise<void> {
  await client.query(
    `UPDATE conversations
     SET control_state = 'HUMAN_ACTIVE', human_owner_auth_subject = NULL,
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2`,
    [input.tenantId, input.conversationId],
  );
  await client.query(
    `UPDATE conversation_jobs
     SET last_error = $3, updated_at = now()
     WHERE tenant_id = $1 AND conversation_id = $2`,
    [input.tenantId, input.conversationId, input.error.slice(0, 2_000)],
  );
}

/** A IA volta a controlar a conversa. */
export async function markConversationAiActive(
  client: PoolClient,
  target: HandoffTarget,
): Promise<boolean> {
  const updated = await client.query(
    `UPDATE conversations
     SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL,
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2 AND control_state = 'HUMAN_ACTIVE'`,
    [target.tenantId, target.conversationId],
  );
  return updated.rowCount === 1;
}

/**
 * Sincroniza o silêncio com as Pendências acionáveis abertas.
 *
 * É a integração usada pelo webhook e pelo worker comercial: se existe
 * Pendência aberta na conversa, a IA fica em silêncio. Devolve `true` quando a
 * conversa está silenciada. Nunca toca outro tenant.
 */
export async function syncHandoffFromOpenPendencies(
  client: PoolClient,
  target: HandoffTarget,
): Promise<boolean> {
  const updated = await client.query(
    `UPDATE conversations
     SET control_state = 'HUMAN_ACTIVE', human_owner_auth_subject = NULL,
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2 AND control_state = 'AI_ACTIVE'
       AND EXISTS (
         SELECT 1 FROM actionable_pendencies
         WHERE actionable_pendencies.tenant_id = $1
           AND actionable_pendencies.conversation_id = $2
           AND ${OPEN_HANDOFF_PENDENCY_SQL}
       )`,
    [target.tenantId, target.conversationId],
  );
  return updated.rowCount === 1;
}

/**
 * Se a IA pode falar nesta conversa agora.
 *
 * `control_state` é a verdade do controle; uma Pendência de Handoff ainda
 * aberta também conta como silêncio, mesmo quando o estado sincronizado está
 * atrasado por uma corrida entre webhook, painel e worker. O worker comercial
 * lê isto antes de qualquer inferência.
 */
export type ConversationSilence =
  { silent: false } | { silent: true; reason: 'HUMAN_ACTIVE' | 'OPEN_HANDOFF_PENDENCY' };

export async function readConversationSilence(
  client: PoolClient,
  target: HandoffTarget,
): Promise<ConversationSilence> {
  const result = await client.query<{
    control_state: 'AI_ACTIVE' | 'HUMAN_ACTIVE';
    open_handoff: boolean;
  }>(
    `SELECT conversations.control_state,
            EXISTS (
              SELECT 1
              FROM actionable_pendencies
              WHERE actionable_pendencies.tenant_id = conversations.tenant_id
                AND actionable_pendencies.conversation_id = conversations.id
                AND ${OPEN_HANDOFF_PENDENCY_SQL}
            ) AS open_handoff
     FROM conversations
     WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
    [target.tenantId, target.conversationId],
  );
  const row = result.rows[0];
  // Conversa fora do alcance do worker não fala: silêncio é o desfecho seguro.
  if (!row || row.control_state !== 'AI_ACTIVE') {
    return { silent: true, reason: 'HUMAN_ACTIVE' };
  }
  if (row.open_handoff) return { silent: true, reason: 'OPEN_HANDOFF_PENDENCY' };
  return { silent: false };
}
