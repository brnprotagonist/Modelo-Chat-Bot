import { EMERGENCY_REASON_CODE, POLICY_EXCEPTION_REASON_CODE } from '@pulso/database';
import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
import type { HandoffReasonCode, SalesTurnDecision } from './contracts.js';
import { salesTurnDecisionSchema } from './contracts.js';
import { openEmergencyReport, reportsEmergency } from './emergency.js';
import { bringsNewRequest } from './pending-chase.js';
import { currentCustomerTurnText, sameQuoteItem } from './price-authorization.js';
import { promisesBookingConfirmation } from './unconfirmed-time.js';

/**
 * Handoff do worker comercial.
 *
 * Duas regras moram aqui:
 *
 * 1. A Pendência de Handoff só nasce depois que o aviso ao cliente foi
 *    enviado. O aviso é a última resposta da IA antes de o assunto ficar com o
 *    dono; a Pendência aberta não cala a IA (#459). Criar a Pendência antes do
 *    envio faz o envio ser recusado (`beginSalesSend` exige `AI_ACTIVE`) e o
 *    painel afirmar que o cliente foi
 *    avisado sem nenhuma mensagem ter saído (jornada real de 01/12/2026, #12).
 * 2. Quando o Handoff veio de uma decisão rejeitada, a Pendência guarda a regra
 *    que barrou a resposta e o texto recusado (jornada real de 01/12/2026, #7).
 */

type Database = ReturnType<typeof createDatabase>;

export type HandoffPendency = {
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK' | 'UNANSWERED_QUESTION' | 'PAYMENT_VERIFICATION';
  dedupeKey: string;
  reasonCode: string;
  rejectionRule: string | null;
  rejectedText: string | null;
  /** Permissão exigida para resolver a Pendência no painel. */
  requiredPermission: 'ASSUMIR_CHAT' | 'APROVAR_PAGAMENTOS';
  /** Alvo da Pendência; por padrão, a própria conversa. */
  targetType?: string;
  targetId?: string;
};

/** Motivo legível usado quando o Handoff vem de uma rejeição sem detalhe conhecido. */
const UNKNOWN_REJECTION_REASON = 'Resposta automática bloqueada por regra comercial.';

/**
 * Motivo fechado → Pendência que o dono vê, em texto legível (a coluna
 * `reason_code` é frase de produto, não código interno).
 *
 * `PAYMENT_RECEIPT` e `UNCATALOGUED_QUOTE` não aparecem aqui: o comprovante é
 * conferência de pagamento (com o alvo do fluxo do Pix quando ele existe) e o
 * orçamento fora do catálogo abre `QUOTE_REQUEST` no fluxo do orçamento. Sem
 * esse pedido no turno, o aviso do orçamento promete um retorno e abre a
 * Pendência própria em `handoffPendencyForDecision` (T3 de 09/12/2026).
 */
const closedHandoffPendencies: Readonly<
  Partial<Record<HandoffReasonCode, { kind: HandoffPendency['kind']; reason: string }>>
> = {
  CUSTOMER_ASKED_PERSON: {
    kind: 'HUMAN_REQUEST',
    reason: 'Cliente pediu para falar com uma pessoa',
  },
  COMPLAINT_OR_REFUND: {
    kind: 'HUMAN_REQUEST',
    reason: 'Cliente fez reclamação, pediu reembolso ou ameaçou cancelar',
  },
  PAID_RESCHEDULE_OR_CANCEL: {
    kind: 'HUMAN_REQUEST',
    reason: 'Cliente quer remarcar ou cancelar depois do pagamento',
  },
  COMMERCIAL_POLICY_EXCEPTION: {
    kind: 'HUMAN_REQUEST',
    reason: POLICY_EXCEPTION_REASON_CODE,
  },
  UNANSWERED_QUESTION: {
    kind: 'UNANSWERED_QUESTION',
    reason: 'Pergunta sem resposta',
  },
};

function closedHandoffReason(decision: SalesTurnDecision): HandoffReasonCode | null {
  const code = decision.handoff.reason_code;
  return code && Object.hasOwn(closedHandoffReasonTexts, code) ? (code as HandoffReasonCode) : null;
}

/** Motivo legível do dono; os dois últimos são abertos pelo fluxo próprio. */
const closedHandoffReasonTexts: Readonly<Record<HandoffReasonCode, string>> = {
  CUSTOMER_ASKED_PERSON: 'Cliente pediu para falar com uma pessoa',
  COMPLAINT_OR_REFUND: 'Cliente fez reclamação, pediu reembolso ou ameaçou cancelar',
  PAID_RESCHEDULE_OR_CANCEL: 'Cliente quer remarcar ou cancelar depois do pagamento',
  COMMERCIAL_POLICY_EXCEPTION: POLICY_EXCEPTION_REASON_CODE,
  PAYMENT_RECEIPT: 'Cliente enviou comprovante para conferir',
  UNCATALOGUED_QUOTE: 'Orçamento de algo fora do catálogo',
  UNANSWERED_QUESTION: 'Pergunta sem resposta',
};

/** Texto legível do motivo fechado, para a decisão e para o painel do dono. */
export function closedHandoffReasonText(reasonCode: HandoffReasonCode): string | null {
  return closedHandoffReasonTexts[reasonCode] ?? null;
}

/** A Pendência que este motivo fechado abre, ou `null` quando outro fluxo já abre. */
export function handoffPendencyForReason(
  reasonCode: HandoffReasonCode,
  conversationId: string,
): HandoffPendency | null {
  if (!Object.hasOwn(closedHandoffPendencies, reasonCode)) return null;
  const closed = closedHandoffPendencies[reasonCode]!;
  return {
    kind: closed.kind,
    dedupeKey: conversationId,
    reasonCode: closed.reason,
    rejectionRule: null,
    rejectedText: null,
    requiredPermission: 'ASSUMIR_CHAT',
  };
}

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
  [/put a new question on hold/i, 'new_question_on_hold'],
  [/decide a subject on hold/i, 'held_subject_decision'],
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
 * A Pendência que o turno abre: a do Handoff ou a do horário que a resposta diz
 * que a equipe vai confirmar. `null` nos outros turnos e quando o fluxo do
 * motivo (orçamento) já abre a sua.
 *
 * O comprovante abre `PAYMENT_VERIFICATION` no registro da mensagem, quando
 * existe orçamento enviado ou reserva aguardando Pix. Sem esse alvo, a
 * conferência do comprovante é a própria Pendência do turno.
 */
export function handoffPendencyForDecision(
  decision: SalesTurnDecision,
  job: ClaimedSalesJob,
  rejection?: unknown,
  options?: {
    paymentVerificationOpened?: boolean;
    quoteRequestOpened?: boolean;
    /** Item do pedido de orçamento que o worker abriu ou manteve neste turno. */
    quoteRequestItem?: string | null;
  },
): HandoffPendency | null {
  const handoff = decision.proposed_action === 'HANDOFF' || decision.handoff.requested === true;
  if (!handoff) {
    // O cliente leu que a equipe confirma o horário: sem Pendência, o dono
    // nunca saberia. O orçamento aberto neste turno já avisa o dono.
    return !options?.quoteRequestOpened && promisesBookingConfirmation(decision)
      ? handoffPendencyForReason('UNANSWERED_QUESTION', job.conversationId)
      : null;
  }
  const detail = rejection === undefined ? null : rejectionDetailFrom(rejection);
  // Conflito entre fontes aprovadas é o único Handoff de conhecimento que cala a
  // IA: enquanto o dono não disser qual informação vale, falar é arriscado.
  if (decision.knowledge_status === 'CONFLICT') {
    return {
      kind: 'CRITICAL_BLOCK',
      dedupeKey: `knowledge:${job.conversationId}`,
      reasonCode: 'KNOWLEDGE_CONFLICT',
      rejectionRule: detail?.rule ?? null,
      rejectedText: detail?.rejectedText ?? null,
      requiredPermission: 'ASSUMIR_CHAT',
    };
  }
  const closedReason = closedHandoffReason(decision);
  // O motivo fechado que tem Pendência própria vence a lacuna de conhecimento:
  // o dono decide aquele assunto (condição, reclamação, pedido de pessoa,
  // remarcação), não responde uma pergunta genérica. A jornada real de
  // 09/12/2026 (#466) abriu a condição dos 6x como pergunta porque o GAP vinha
  // antes do motivo.
  const closedPendency = closedReason
    ? handoffPendencyForReason(closedReason, job.conversationId)
    : null;
  // Uma Pendência por assunto: o orçamento fora do catálogo já abriu
  // `QUOTE_REQUEST` neste turno; a mesma mensagem não abre também uma pergunta
  // (jornada real de 02/12/2026, achado D).
  if (
    options?.quoteRequestOpened &&
    (closedReason === 'UNANSWERED_QUESTION' ||
      (!closedPendency && decision.knowledge_status === 'GAP'))
  ) {
    return null;
  }
  // Pergunta sem resposta é o motivo 7: Pendência leve, que avisa o dono e deixa
  // a IA continuar a venda, mesmo quando o modelo marcou knowledge_status GAP.
  if (closedReason === 'UNANSWERED_QUESTION') {
    return {
      ...closedPendency!,
      // A emergência usa o mesmo item da pergunta; a frase o marca como urgente.
      ...(decision.handoff.reason === EMERGENCY_REASON_CODE
        ? { reasonCode: EMERGENCY_REASON_CODE }
        : {}),
      rejectionRule: detail?.rule ?? null,
      rejectedText: detail?.rejectedText ?? null,
    };
  }
  // Comprovante sem orçamento enviado nem reserva aguardando Pix: a conferência
  // é a Pendência do turno, com a permissão de pagamento. Com um alvo do fluxo
  // do Pix, o registro da mensagem já abriu a verificação e não há duplicata.
  if (closedReason === 'PAYMENT_RECEIPT') {
    if (options?.paymentVerificationOpened) return null;
    return {
      kind: 'PAYMENT_VERIFICATION',
      dedupeKey: job.conversationId,
      reasonCode: closedHandoffReasonTexts.PAYMENT_RECEIPT,
      rejectionRule: detail?.rule ?? null,
      rejectedText: detail?.rejectedText ?? null,
      requiredPermission: 'APROVAR_PAGAMENTOS',
      targetType: 'CONVERSATION',
      targetId: job.conversationId,
    };
  }
  if (closedPendency) {
    return {
      ...closedPendency,
      rejectionRule: detail?.rule ?? null,
      rejectedText: detail?.rejectedText ?? null,
    };
  }
  // O bloqueio de conhecimento fica para quando nenhum motivo fechado abriu
  // Pendência neste turno. O orçamento fora do catálogo, por exemplo, abre
  // `QUOTE_REQUEST`; sem esse orçamento aberto, a lacuna ainda alerta o dono.
  if (decision.knowledge_status === 'GAP') {
    return {
      kind: 'CRITICAL_BLOCK',
      dedupeKey: `knowledge:${job.conversationId}`,
      reasonCode: 'KNOWLEDGE_GAP',
      rejectionRule: detail?.rule ?? null,
      rejectedText: detail?.rejectedText ?? null,
      requiredPermission: 'ASSUMIR_CHAT',
    };
  }
  // O aviso do orçamento promete um retorno. Quando o fluxo do orçamento não
  // abriu nem manteve um pedido neste turno (o mesmo escopo já foi enviado), a
  // Pendência é o que garante esse retorno (jornada real de 09/12/2026, T3).
  // Um pedido em espera de OUTRO item não cobre este: o assunto novo precisa da
  // própria Pendência. Sem item de um dos lados não há como separar os assuntos,
  // e o pedido existente continua valendo.
  const decisionItem = decision.quote_request?.item?.trim() ?? null;
  const openedItem = options?.quoteRequestItem?.trim() ?? null;
  const quoteRequestCoversDecision =
    options?.quoteRequestOpened === true &&
    (decisionItem === null || openedItem === null || sameQuoteItem(decisionItem, openedItem));
  if (closedReason === 'UNCATALOGUED_QUOTE' && !quoteRequestCoversDecision) {
    return {
      kind: 'HUMAN_REQUEST',
      dedupeKey: job.conversationId,
      reasonCode: closedHandoffReasonTexts.UNCATALOGUED_QUOTE,
      rejectionRule: detail?.rule ?? null,
      rejectedText: detail?.rejectedText ?? null,
      requiredPermission: 'ASSUMIR_CHAT',
    };
  }
  // Motivo fechado cujo assunto o fluxo do orçamento já abriu: sem Pendência nova.
  if (closedReason) return null;
  return {
    kind: 'HUMAN_REQUEST',
    dedupeKey: job.conversationId,
    reasonCode:
      decision.handoff.reason ??
      (decision.proposed_action === 'HANDOFF' ? UNKNOWN_REJECTION_REASON : 'HUMAN_REQUESTED'),
    rejectionRule: detail?.rule ?? null,
    rejectedText: detail?.rejectedText ?? null,
    requiredPermission: 'ASSUMIR_CHAT',
  };
}

/** O que aconteceu ao abrir a Pendência de Handoff depois do aviso ao cliente. */
export type OpenHandoffPendencyResult =
  | { status: 'opened' }
  /** A Pendência não nasceu: a conversa fica com uma pessoa e o erro é gravado. */
  | { status: 'held'; error: string };

/**
 * Abre a Pendência depois do aviso entregue: o assunto fica com o dono e a IA
 * continua o resto da conversa (#459).
 *
 * O cliente já ouviu que uma pessoa vai responder quando esta função roda. A
 * Pendência é o alerta ao dono; só uma mensagem humana inicia o silêncio de 15
 * minutos. Se o banco recusar a Pendência, a conversa não pode continuar
 * `AI_ACTIVE` sem alerta: a abertura é tentada de novo e, persistindo a falha,
 * o controle passa para uma pessoa e o motivo fica em `conversation_jobs`.
 */
/**
 * Resposta curta a uma pergunta da IA ("Bryan", "porte grande") completa o
 * pedido anterior do cliente: o item mostra o pedido e a resposta, não só a
 * resposta (teste real de 23/12/2026).
 */
function withAnsweredRequest(
  messages: ReadonlyArray<{ direction: 'INBOUND' | 'OUTBOUND'; body: string | null }>,
): string {
  const current = currentCustomerTurnText({ recent_messages: messages });
  if (current.includes('?') || current.trim().split(/\s+/u).length > 3) return current;
  let end = messages.length;
  while (end > 0 && messages[end - 1]!.direction === 'INBOUND') end -= 1;
  let asked = end;
  while (asked > 0 && messages[asked - 1]!.direction === 'OUTBOUND') asked -= 1;
  if (!messages.slice(asked, end).some(({ body }) => body?.includes('?'))) return current;
  let start = asked;
  while (start > 0 && messages[start - 1]!.direction === 'INBOUND') start -= 1;
  const request = messages
    .slice(start, asked)
    .map(({ body }) => body?.trim())
    .filter(Boolean)
    .join('\n');
  return request ? `${request}\n${current}` : current;
}

export async function openHandoffPendency(
  database: Pick<
    Database,
    'ensureActionablePendency' | 'hasOpenQuestionPendency' | 'holdConversationForHuman'
  >,
  job: ClaimedSalesJob,
  pendency: HandoffPendency,
  recentMessages: ReadonlyArray<{
    direction: 'INBOUND' | 'OUTBOUND';
    body: string | null;
    sentAt?: Date;
  }> = [],
): Promise<OpenHandoffPendencyResult> {
  // Um assunto de pergunta já em espera não abre uma segunda Pendência quando o
  // cliente cobra ("alguém pode me responder?"). O dono já tem o item daquela
  // conversa; uma pendência por assunto (achado D de 02/12/2026). Só outra
  // pergunta suprime: pagamento, orçamento ou condição abertos não engolem uma
  // pergunta nova que a IA não soube responder. Um pedido novo não é cobrança:
  // o item aberto passa a mostrar esse pedido e o dono é avisado de novo.
  const questionPendency =
    pendency.kind === 'UNANSWERED_QUESTION' ||
    (pendency.kind === 'CRITICAL_BLOCK' && pendency.reasonCode === 'KNOWLEDGE_GAP');
  // Uma emergência que continua não some do item: o pedido novo entra depois dela.
  const newEmergency = reportsEmergency(recentMessages);
  const latestRequest =
    pendency.kind === 'UNANSWERED_QUESTION' && (newEmergency || bringsNewRequest(recentMessages))
      ? newEmergency
        ? currentCustomerTurnText({ recent_messages: recentMessages })
        : withAnsweredRequest(recentMessages)
      : null;
  const emergencyReport = openEmergencyReport(recentMessages);
  const openEmergency = latestRequest === null || newEmergency ? null : emergencyReport;
  // O item aberto antes pode ser uma pergunta de ontem: a emergência mostra a
  // própria hora e o próprio motivo. A pergunta que chega no meio dela não os muda.
  const isEmergency = pendency.reasonCode === EMERGENCY_REASON_CODE;
  const alreadyOpen =
    questionPendency &&
    (latestRequest === null || openEmergency !== null) &&
    (await database.hasOpenQuestionPendency(job.tenantId, job.conversationId).catch(() => false));
  if (alreadyOpen && latestRequest === null) return { status: 'opened' };
  const requestText =
    alreadyOpen && openEmergency !== null
      ? `${openEmergency.body}\n${latestRequest}`
      : latestRequest;
  const input = {
    tenantId: job.tenantId,
    kind: pendency.kind,
    dedupeKey: pendency.dedupeKey,
    targetType: pendency.targetType ?? 'CONVERSATION',
    targetId: pendency.targetId ?? job.conversationId,
    conversationId: job.conversationId,
    requiredPermission: pendency.requiredPermission ?? 'ASSUMIR_CHAT',
    reasonCode: pendency.reasonCode,
    rejectionRule: pendency.rejectionRule,
    rejectedText: pendency.rejectedText,
    ...(isEmergency
      ? { openedAt: (emergencyReport ?? recentMessages.at(-1))?.sentAt ?? null }
      : {}),
    ...(requestText === null
      ? {}
      : {
          requestText,
          replaceRequest: true,
          replaceReason: isEmergency || openEmergency === null,
        }),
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
