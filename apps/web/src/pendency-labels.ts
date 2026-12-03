/**
 * Motivo da Pendência em português para o dono.
 *
 * `reasonCode` é o contrato interno (UPPER_SNAKE) e nunca deve chegar à tela;
 * um motivo já escrito para o dono, em frase, continua como está.
 */
const REASON_LABELS: Record<string, string> = {
  HUMAN_REQUESTED: 'Cliente pediu uma pessoa',
  HUMAN_REQUEST: 'Cliente pediu uma pessoa',
  KNOWLEDGE_GAP: 'Dúvida que a IA não soube responder',
  KNOWLEDGE_CONFLICT: 'Informação conflitante',
  SALES_RETRY_BLOCKED: 'A IA não conseguiu responder e parou para não repetir mensagem',
  SALES_DECISION_REJECTED: 'A IA preparou uma resposta que não pôde ser enviada',
  SALES_SEND_UNCERTAIN: 'Não deu para confirmar se a mensagem da IA saiu',
  AI_USAGE_LIMIT: 'O limite de uso da IA foi atingido',
  AI_PROVIDER_BUDGET: 'A IA está sem crédito no provedor e parou de responder',
  QUOTE_SEND_UNCERTAIN: 'Não deu para confirmar se o orçamento saiu',
  WHATSAPP_WINDOW_CLOSED: 'A janela de 24 horas do WhatsApp fechou',
  WHATSAPP_DELIVERY_FAILED: 'A mensagem não foi entregue no WhatsApp',
};

const GENERIC_REASON = 'Uma pessoa precisa assumir esta conversa';
const INTERNAL_CODE = /^[A-Z][A-Z0-9_]*$/;

export function isInternalReasonCode(reasonCode: string): boolean {
  return INTERNAL_CODE.test(reasonCode);
}

/** Motivo legível; sem código, explica o silêncio da IA. */
export function pendencyReasonLabel(reasonCode: string | null): string {
  if (!reasonCode) return 'A IA está em silêncio até você resolver.';
  if (!isInternalReasonCode(reasonCode)) return reasonCode;
  return REASON_LABELS[reasonCode] ?? GENERIC_REASON;
}

/** Título curto da Pendência: a categoria do Handoff, não a frase inteira. */
export function pendencyTitle(
  reasonCode: string | null,
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK',
): string {
  if (kind === 'HUMAN_REQUEST') return 'Pedido de atendimento humano';
  if (reasonCode && !isInternalReasonCode(reasonCode)) return reasonCode;
  if (reasonCode) return REASON_LABELS[reasonCode] ?? 'A IA parou nesta conversa';
  return 'A IA parou nesta conversa';
}

/** Detalhe da linha: para Handoff de humano, o motivo; para bloqueio, o silêncio. */
export function pendencyDetail(
  reasonCode: string | null,
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK',
): string {
  if (kind === 'HUMAN_REQUEST') return pendencyReasonLabel(reasonCode);
  // Sem crédito no provedor, a ação é do dono pelo WhatsApp e não uma espera
  // até alguém resolver a conversa.
  if (reasonCode === 'AI_PROVIDER_BUDGET') {
    return 'Responda os clientes pelo WhatsApp até o crédito voltar.';
  }
  return 'A IA está em silêncio até você resolver a pendência.';
}
