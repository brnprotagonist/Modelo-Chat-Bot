const EXPLICIT_PAYMENT_PATTERN =
  /\bcomprovante\b|\bpagamento\s+(?:feito|realizado|efetuado)\b|\b(?:fiz|paguei|mandei|enviei)\s+(?:(?:o|um|seu)\s+)?(?:pix|sinal)\b|\bpix\s+(?:feito|pago|enviado)\b/;
const BARE_PAYMENT_PATTERN = /\bpaguei\b/;
const NOT_PAID_PATTERN = /\bnao\s+(?:te\s+)?(?:paguei|fiz|mandei|enviei)\b/g;
const REFUND_PATTERN =
  /\b(?:reembols\w*|estorn\w*|dinheiro\s+(?:todo\s+)?de\s+volta|meu\s+dinheiro|devol(?:v|u)\w*\b.{0,30}\b(?:dinheiro|valor|grana|sinal|pagamento|pix|paguei|tudo)|(?:dinheiro|valor|grana|sinal|pagamento)\b.{0,20}\bdevol(?:v|u)\w*)\b/;
const DEMAND_PATTERN =
  /\b(?:(?:quero|queria|preciso)(?!\s+(?:saber|entender))|exijo|cade|solicito|me\s+(?:devolv|reembols|estorn)\w+)\b/;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function refundSentences(text: string): string[] {
  const sentences = plain(text).match(/[^.!?;\n]+[.!?;]*/g) ?? [];
  return sentences.filter((sentence) => REFUND_PATTERN.test(sentence));
}

/** O cliente fala em ter o dinheiro de volta: o assunto é do dono, não o Pix. */
export function mentionsRefund(text: string): boolean {
  return refundSentences(text).length > 0;
}

/** O cliente pede o dinheiro de volta, em vez de perguntar pela política. */
export function demandsRefund(text: string): boolean {
  return refundSentences(text).some((sentence) => DEMAND_PATTERN.test(sentence));
}

/** "Paguei" sem dizer o quê: pode ser uma compra antiga, não um comprovante. */
export function saysOnlyPaid(text: string): boolean {
  const said = plain(text).replace(NOT_PAID_PATTERN, ' ');
  return BARE_PAYMENT_PATTERN.test(said) && !EXPLICIT_PAYMENT_PATTERN.test(said);
}

/**
 * O texto anuncia um pagamento para conferir. "Paguei" sozinho só vale quando um
 * pagamento é esperado: arquivo anexado, orçamento enviado ou reserva aguardando
 * Pix. Um pedido de reembolso nunca é comprovante; perguntar pela política de
 * reembolso ao mandar o comprovante não desfaz o envio.
 */
export function announcesPayment(text: string, options: { paymentExpected: boolean }): boolean {
  const said = plain(text).replace(NOT_PAID_PATTERN, ' ');
  const explicit = EXPLICIT_PAYMENT_PATTERN.test(said);
  const refund = refundSentences(text);
  if (refund.length > 0) {
    return explicit && !demandsRefund(text) && refund.every((sentence) => sentence.includes('?'));
  }
  return explicit || (options.paymentExpected && BARE_PAYMENT_PATTERN.test(said));
}
