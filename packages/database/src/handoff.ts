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
 * porque depende de uma resposta humana ao cliente. O lembrete de todos eles
 * segue a cadência normal.
 */
export const OPEN_HANDOFF_PENDENCY_SQL = `status = 'OPEN'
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
 * Ação humana fora de uma Pendência: reinicia os 15 minutos só se a conversa
 * já está em Handoff. Com a IA no controle, a conversa continua com a IA.
 */
export async function restartHandoffWindow(
  client: PoolClient,
  target: HandoffTarget,
): Promise<void> {
  await client.query(
    `UPDATE conversations
     SET control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2 AND control_state = 'HUMAN_ACTIVE'`,
    [target.tenantId, target.conversationId],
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
