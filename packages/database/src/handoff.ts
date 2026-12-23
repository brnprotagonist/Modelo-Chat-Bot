import type { PoolClient } from 'pg';

/**
 * Handoff: unico dono de `conversations.control_state`.
 *
 * Uma Pendencia acionavel aberta NAO cala mais a IA (#459): so o assunto dela
 * fica com o dono, o resto do atendimento continua. A conversa fica em
 * `HUMAN_ACTIVE` apenas em dois casos: `HUMAN_ACTIVITY`, a janela de
 * `HANDOFF_RESUME_DELAY_MS` depois de uma acao humana (painel ou app do
 * WhatsApp), e `HUMAN_TAKEOVER`, quando alguem assume a conversa ate Devolver
 * para a IA. A janela de atividade volta sozinha; o takeover so volta por uma
 * pessoa.
 */
export const HANDOFF_RESUME_DELAY_MS = 15 * 60 * 1_000;

/** Intervalo entre lembretes ao dono enquanto a Pendencia segue aberta. */
export const HANDOFF_REMINDER_INTERVAL_MS = 30 * 60 * 1_000;

/** Uma mensagem fixa de espera por conversa a cada 30 minutos (#459). */
export const WAITING_MESSAGE_INTERVAL_MS = 30 * 60 * 1_000;

export type HandoffTarget = {
  tenantId: string;
  conversationId: string;
};

/** Assunto em espera: o que o dono resolve e a IA nunca decide. */
export type PendingSubject =
  'or\u00e7amento' | 'condi\u00e7\u00e3o' | 'comprovante' | 'atendimento' | 'pergunta';

/**
 * Frase que o Handoff grava em `actionable_pendencies.reason_code` quando a
 * condicao pedida esta fora da politica comercial. E o mesmo texto que o
 * painel "Clientes esperando voce" classifica como excecao de politica
 * (`isPolicyException`), por isso a constante e unica.
 */
export const POLICY_EXCEPTION_REASON_CODE = 'Condi\u00e7\u00e3o fora da pol\u00edtica comercial';

/**
 * Frase que o Handoff grava em `actionable_pendencies.reason_code` quando o
 * cliente relata uma emergência com o pet. É ela que marca a Pendência como
 * urgente na lista e no push: um valor novo de coluna pediria uma migration.
 */
export const EMERGENCY_REASON_CODE = 'Emergência com o pet do cliente';

/** Código fechado do motivo, aceito onde linhas antigas ainda o guardam. */
export const POLICY_EXCEPTION_CODE = 'COMMERCIAL_POLICY_EXCEPTION';

/** Literal seguro para o `CASE` de `PENDING_SUBJECT_SQL` (texto fixo, sem aposto). */
const POLICY_EXCEPTION_REASON_SQL = POLICY_EXCEPTION_REASON_CODE.replaceAll("'", "''");

/**
 * Assunto de uma Pendencia acionavel aberta. O orcamento (inclusive o envio
 * incerto de um orcamento ja aprovado) e o comprovante tem tipos proprios;
 * os demais motivos fechados de Handoff caem em condicao,
 * pergunta ou atendimento. O codigo fechado continua reconhecido para linhas
 * antigas; o texto e o que o Handoff grava hoje.
 */
export const PENDING_SUBJECT_SQL = `CASE
  WHEN actionable_pendencies.kind = 'QUOTE_REQUEST' THEN 'or\u00e7amento'
  WHEN actionable_pendencies.kind = 'CRITICAL_BLOCK'
    AND actionable_pendencies.reason_code = 'QUOTE_SEND_UNCERTAIN' THEN 'or\u00e7amento'
  WHEN actionable_pendencies.kind = 'PAYMENT_VERIFICATION' THEN 'comprovante'
  WHEN actionable_pendencies.kind = 'UNANSWERED_QUESTION' THEN 'pergunta'
  WHEN actionable_pendencies.reason_code IN (
    '${POLICY_EXCEPTION_CODE}', 'COMMERCIAL_CONDITION', '${POLICY_EXCEPTION_REASON_SQL}'
  ) THEN 'condi\u00e7\u00e3o'
  ELSE 'atendimento'
END`;

export type OpenPendency = {
  subject: PendingSubject;
  since: Date;
};

/**
 * Uma Pendencia que conta como Handoff.
 *
 * Bloqueios operacionais da propria IA - limite de uso, falha de envio,
 * decisao rejeitada - alertam o dono mas nao transferem o controle da
 * conversa: a IA continua atendendo. So conhecimento bloqueante e Handoff,
 * porque depende de uma resposta humana ao cliente. `UNANSWERED_QUESTION` e a
 * Pendencia leve "Pergunta sem resposta": avisa o dono e a IA continua a venda.
 * O lembrete de todos eles segue a cadencia normal. Nenhuma delas silencia a
 * IA; o filtro serve ao painel e ao Context Pack.
 *
 * `QUOTE_SEND_UNCERTAIN` entra para o painel mostrar a pendência do envio
 * incerto do orçamento na faixa da conversa, com as ações do dono; ela não
 * muda `control_state` e a IA segue atendendo o resto.
 */
export const OPEN_HANDOFF_PENDENCY_SQL = `status = 'OPEN'
  AND kind <> 'UNANSWERED_QUESTION'
  AND (
    kind <> 'CRITICAL_BLOCK'
    OR reason_code IN ('KNOWLEDGE_CONFLICT', 'KNOWLEDGE_GAP', 'QUOTE_SEND_UNCERTAIN')
  )`;

/** A pessoa assume a conversa para agir na Pendencia. So volta por Devolver. */
export async function takeoverHandoff(
  client: PoolClient,
  input: HandoffTarget & { ownerAuthSubject: string | null },
): Promise<void> {
  await client.query(
    `UPDATE conversations
     SET control_state = 'HUMAN_ACTIVE', control_mode = 'HUMAN_TAKEOVER',
         human_owner_auth_subject = $3,
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2`,
    [input.tenantId, input.conversationId, input.ownerAuthSubject],
  );
}

/**
 * Acao humana que reinicia os 15 minutos. Um takeover explicito continua
 * valendo ate Devolver para a IA: a acao humana nao rebaixa o controle.
 */
export async function recordHumanHandoffAction(
  client: PoolClient,
  input: HandoffTarget & { ownerAuthSubject?: string | null },
): Promise<void> {
  await client.query(
    `UPDATE conversations
     SET control_state = 'HUMAN_ACTIVE',
         control_mode = CASE
           WHEN control_mode = 'HUMAN_TAKEOVER' THEN 'HUMAN_TAKEOVER'
           ELSE 'HUMAN_ACTIVITY'
         END,
         human_owner_auth_subject = COALESCE($3, human_owner_auth_subject),
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2`,
    [input.tenantId, input.conversationId, input.ownerAuthSubject ?? null],
  );
}

/**
 * Silencia a conversa quando a Pendencia de Handoff nao pode ser aberta.
 *
 * O aviso ao cliente ja saiu: continuar `AI_ACTIVE` faria a IA falar depois de
 * prometer uma pessoa. Sem Pendencia nao ha alerta para o dono, entao o erro
 * fica em `conversation_jobs.last_error`, que o worker e o painel ja leem. A
 * janela de 15 minutos devolve a conversa a IA sem depender de Pendencia.
 */
export async function holdConversationForHuman(
  client: PoolClient,
  input: HandoffTarget & { error: string },
): Promise<void> {
  await client.query(
    `UPDATE conversations
     SET control_state = 'HUMAN_ACTIVE', control_mode = 'HUMAN_ACTIVITY',
         human_owner_auth_subject = NULL,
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
     SET control_state = 'AI_ACTIVE', control_mode = 'AI',
         human_owner_auth_subject = NULL,
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2 AND control_state = 'HUMAN_ACTIVE'`,
    [target.tenantId, target.conversationId],
  );
  return updated.rowCount === 1;
}

/**
 * Se a IA pode falar nesta conversa agora.
 *
 * So o controle humano silencia: a janela de 15 minutos depois de uma acao
 * humana ou um Assumir conversa explicito. Pendencia aberta nao cala a IA; o
 * assunto dela e protegido pelo Context Pack e pelo guard de resposta.
 */
export type ConversationSilence = { silent: false } | { silent: true; reason: 'HUMAN_ACTIVE' };

export async function readConversationSilence(
  client: PoolClient,
  target: HandoffTarget,
): Promise<ConversationSilence> {
  const result = await client.query<{ control_state: 'AI_ACTIVE' | 'HUMAN_ACTIVE' }>(
    `SELECT conversations.control_state
     FROM conversations
     WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
    [target.tenantId, target.conversationId],
  );
  const row = result.rows[0];
  // Conversa fora do alcance do worker nao fala: silencio e o desfecho seguro.
  if (!row || row.control_state !== 'AI_ACTIVE') {
    return { silent: true, reason: 'HUMAN_ACTIVE' };
  }
  return { silent: false };
}

/**
 * Pendencias abertas da conversa, do assunto mais antigo para o mais novo.
 * Alimenta `open_pendencies` no Context Pack e a mensagem fixa de espera.
 */
export async function readOpenPendencies(
  client: PoolClient,
  target: HandoffTarget,
): Promise<OpenPendency[]> {
  const result = await client.query<{ subject: PendingSubject; since: Date }>(
    `SELECT ${PENDING_SUBJECT_SQL} AS subject, actionable_pendencies.opened_at AS since
     FROM actionable_pendencies
     WHERE actionable_pendencies.tenant_id = $1
       AND actionable_pendencies.conversation_id = $2
       AND actionable_pendencies.status = 'OPEN'
     ORDER BY actionable_pendencies.opened_at`,
    [target.tenantId, target.conversationId],
  );
  return result.rows;
}

/**
 * Reserva a mensagem fixa de espera do turno.
 *
 * Devolve `true` uma vez a cada `WAITING_MESSAGE_INTERVAL_MS` por conversa. A
 * reserva e atomica: dois turnos simultaneos nunca enviam duas mensagens de
 * espera no mesmo intervalo. Com o controle humano ativo nao ha mensagem.
 */
export async function claimWaitingMessage(
  client: PoolClient,
  target: HandoffTarget,
): Promise<boolean> {
  const claimed = await client.query(
    `UPDATE conversations
     SET last_waiting_message_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2
       AND control_state = 'AI_ACTIVE'
       AND (
         last_waiting_message_at IS NULL
         OR last_waiting_message_at <= now() - ($3 * interval '1 millisecond')
       )`,
    [target.tenantId, target.conversationId, WAITING_MESSAGE_INTERVAL_MS],
  );
  return claimed.rowCount === 1;
}
