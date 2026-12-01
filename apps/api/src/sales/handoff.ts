import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
import type { SalesTurnDecision } from './contracts.js';
import { salesTurnDecisionSchema } from './contracts.js';

/**
 * Handoff do worker comercial.
 *
 * Duas regras moram aqui:
 *
 * 1. A Pendência de Handoff só nasce depois que o aviso ao cliente foi
 *    enviado. O aviso é a última resposta da IA; a Pendência é o que silencia a
 *    conversa. Criar a Pendência antes do envio faz o envio ser recusado
 *    (`beginSalesSend` exige `AI_ACTIVE`) e o painel afirmar que o cliente foi
 *    avisado sem nenhuma mensagem ter saído (jornada real de 01/12/2026, #12).
 * 2. Quando o Handoff veio de uma decisão rejeitada, a Pendência guarda a regra
 *    que barrou a resposta e o texto recusado (jornada real de 01/12/2026, #7).
 */

type Database = ReturnType<typeof createDatabase>;

export type HandoffPendency = {
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK';
  dedupeKey: string;
  reasonCode: string;
  rejectionRule: string | null;
  rejectedText: string | null;
};

/** Motivo legível usado quando o Handoff vem de uma rejeição sem detalhe conhecido. */
const UNKNOWN_REJECTION_REASON = 'Resposta automática bloqueada por regra comercial.';

/**
 * Regras internas do guard, em texto estável. O painel não mostra este campo: a
 * Pendência mostra `reasonCode`, que é texto de produto em português.
 */
const rejectionRuleByMessage: ReadonlyArray<readonly [RegExp, string]> = [
  [/failed schema validation/i, 'schema'],
  [/knowledge source outside the Context Pack/i, 'knowledge_source'],
  [/inconsistent handoff state/i, 'handoff_state'],
  [/expose an internal decision field/i, 'internal_field'],
  [/unapproved price or discount/i, 'unapproved_price'],
  [/confirm payment without authorization/i, 'payment_confirmation'],
  [/unapproved warranty, deadline or availability commitment/i, 'unsupported_commitment'],
  [/time outside the offered agenda slots/i, 'agenda_time'],
  [/Pix data without an approved key/i, 'pix_key_missing'],
  [/Pix data different from the approved key/i, 'pix_key_mismatch'],
  [/omitted the approved Pix key/i, 'pix_key_omitted'],
  [/requested Pix data is not configured/i, 'pix_not_configured'],
];

export type RejectionDetail = {
  /** Identificador interno da regra que barrou a resposta. */
  rule: string;
  /** Texto que a IA tentou enviar, quando a rejeição o traz. */
  rejectedText: string | null;
};

function styleWarningsOf(error: unknown): string[] {
  const warnings = (error as { warnings?: unknown } | null)?.warnings;
  return Array.isArray(warnings)
    ? warnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
}

/** Texto recusado: as bolhas de uma rejeição de estilo, que carrega a decisão. */
function rejectedTextOf(error: unknown): string | null {
  const decision = (error as { decision?: unknown } | null)?.decision;
  const parsed = salesTurnDecisionSchema.safeParse(decision);
  if (!parsed.success) return null;
  const text = parsed.data.reply_parts.join('\n').trim();
  return text ? text.slice(0, 2_000) : null;
}

/**
 * Regra e texto de uma decisão rejeitada, para gravar na Pendência. Nenhum
 * campo aqui é mensagem ao cliente: `rule` é identificador interno e o motivo
 * em português continua vindo de `ownerReasonForRejection`.
 */
export function rejectionDetailFrom(error: unknown): RejectionDetail {
  const message = error instanceof Error ? error.message : '';
  const warnings = styleWarningsOf(error);
  if (warnings.length > 0) {
    return { rule: `style:${warnings.join('+')}`, rejectedText: rejectedTextOf(error) };
  }
  for (const [pattern, rule] of rejectionRuleByMessage) {
    if (pattern.test(message)) return { rule, rejectedText: rejectedTextOf(error) };
  }
  return { rule: 'unknown', rejectedText: rejectedTextOf(error) };
}

/**
 * A Pendência que um Handoff abre neste turno, ou `null` quando a decisão não é
 * Handoff. Conhecimento bloqueante abre a Pendência de conhecimento; qualquer
 * outro pedido de pessoa abre `HUMAN_REQUEST`.
 */
export function handoffPendencyForDecision(
  decision: SalesTurnDecision,
  job: ClaimedSalesJob,
  rejection?: unknown,
): HandoffPendency | null {
  const handoff = decision.proposed_action === 'HANDOFF' || decision.handoff.requested === true;
  if (!handoff) return null;
  const detail = rejection === undefined ? null : rejectionDetailFrom(rejection);
  const knownProblem = decision.knowledge_status !== 'SUFFICIENT';
  if (knownProblem) {
    return {
      kind: 'CRITICAL_BLOCK',
      dedupeKey: `knowledge:${job.conversationId}`,
      reasonCode: decision.knowledge_status === 'CONFLICT' ? 'KNOWLEDGE_CONFLICT' : 'KNOWLEDGE_GAP',
      rejectionRule: detail?.rule ?? null,
      rejectedText: detail?.rejectedText ?? null,
    };
  }
  return {
    kind: 'HUMAN_REQUEST',
    dedupeKey: job.conversationId,
    reasonCode:
      decision.handoff.reason ??
      (decision.proposed_action === 'HANDOFF' ? UNKNOWN_REJECTION_REASON : 'HUMAN_REQUESTED'),
    rejectionRule: detail?.rule ?? null,
    rejectedText: detail?.rejectedText ?? null,
  };
}

/** O que aconteceu ao abrir a Pendência de Handoff depois do aviso ao cliente. */
export type OpenHandoffPendencyResult =
  | { status: 'opened' }
  /** A Pendência não nasceu: a conversa fica com uma pessoa e o erro é gravado. */
  | { status: 'held'; error: string };

/**
 * Abre a Pendência depois do aviso entregue: é o que silencia a conversa.
 *
 * O cliente já ouviu que uma pessoa vai responder quando esta função roda. Se o
 * banco recusar a Pendência, a conversa não pode continuar `AI_ACTIVE` nem
 * ficar sem alerta: a abertura é tentada de novo e, persistindo a falha, o
 * controle passa para uma pessoa e o motivo fica em `conversation_jobs`.
 */
export async function openHandoffPendency(
  database: Pick<Database, 'ensureActionablePendency' | 'holdConversationForHuman'>,
  job: ClaimedSalesJob,
  pendency: HandoffPendency,
): Promise<OpenHandoffPendencyResult> {
  const input = {
    tenantId: job.tenantId,
    kind: pendency.kind,
    dedupeKey: pendency.dedupeKey,
    targetType: 'CONVERSATION',
    targetId: job.conversationId,
    conversationId: job.conversationId,
    requiredPermission: 'ASSUMIR_CHAT' as const,
    reasonCode: pendency.reasonCode,
    rejectionRule: pendency.rejectionRule,
    rejectedText: pendency.rejectedText,
  };
  let failure: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await database.ensureActionablePendency(input);
      return { status: 'opened' };
    } catch (error) {
      // Uma falha passageira do banco não pode custar o silêncio prometido.
      failure = error;
    }
  }
  const error = failure instanceof Error ? failure.message : 'unknown error';
  await database.holdConversationForHuman(
    job.tenantId,
    job.conversationId,
    `Handoff pendency failed: ${error}`,
  );
  return { status: 'held', error };
}
