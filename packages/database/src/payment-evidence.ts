const EXPLICIT_PAYMENT_PATTERN =
  /\bcomprovante\b|\bpagamento\s+(?:feito|realizado|efetuado)\b|\b(?:fiz|paguei|mandei|enviei)\s+(?:(?:o|um|seu)\s+)?(?:pix|sinal)\b|\bpix\s+(?:feito|pago|enviado)\b/;
const BARE_PAYMENT_PATTERN = /\bpaguei\b/;
const NOT_PAID_PATTERN = /\bnao\s+(?:te\s+)?(?:paguei|fiz|mandei|enviei)\b/g;

const MONEY = '(?:dinheiro|valor|grana|sinal|pagamento|pix)';
const GIVE_BACK = String.raw`(?:devol(?:v|u)|reembols|estorn)\w*`;
/** "Dinheiro de volta", "valor do sinal de volta"; "valor pra levar de volta" é o transporte. */
const MONEY_BACK = String.raw`${MONEY}\s+(?:(?:todo|inteiro|do|da|o|que|eu|paguei|sinal|pix|banho|servico)\s+){0,3}de\s+volta`;
const REFUND_PATTERN = new RegExp(
  String.raw`\b(?:reembols\w*|estorn\w*|${MONEY_BACK}|meu\s+dinheiro|devol(?:v|u)\w*\b.{0,30}\b(?:${MONEY}|paguei|tudo)|${MONEY}\b.{0,20}\bdevol(?:v|u)\w*)\b`,
);

/** "Se chover", "caso eu desista", "em caso de erro": o que vem depois é hipótese. */
const HYPOTHESIS_PATTERN = /(?<!\b(?:ve|veja|vejam)\s)\bse\b|\bcaso\b/;
/** Entre "quero" e o reembolso: "quero cancelar e receber meu dinheiro de volta". */
const WANTED_WORDS = String.raw`(?:(?:ja|agora|so|apenas|muito|logo|hoje|urgente|tambem|tb|entao|de|do|da|o|a|um|uma|e|meu|minha|todo|que|me|vcs?|voces?|cancelar|desistir|receber|ter|pedir|solicitar|fazer|pegar)\s+)*`;
/** O cliente quer o dinheiro: "quero o reembolso", "cadê meu estorno". */
const WANTS_REFUND_PATTERN = new RegExp(
  String.raw`\b(?:quero|queria|preciso|exijo|solicito|cade|kd)\s+${WANTED_WORDS}(?:${GIVE_BACK}|${MONEY_BACK}|meu\s+dinheiro\b|de\s+volta\s+(?:o\s+|meu\s+)?${MONEY}\b)`,
);
/** O reembolso que a empresa já deve: "não me devolveram", "se não devolverem". */
const OWED_REFUND_PATTERN =
  /\bnao\s+(?:me\s+)?(?:devolv|reembols|estorn)(?:eram|aram|erem|arem|eu|ou)\b/;
/** Uma ordem ou cobrança: "me devolve", "não devolvem meu dinheiro", "meu reembolso". */
const ASKS_BACK_PATTERN = new RegExp(
  String.raw`\bme\s+${GIVE_BACK}|\bnao\s+${GIVE_BACK}.{0,15}\bmeu\b|\bmeu\s+(?:reembolso|estorno)\b`,
);
/** "Estorna aí", "devolve o valor", "pode devolver". */
const ORDERS_REFUND_PATTERN =
  /(?:^|[,;]|\be\b)\s*(?:(?:por favor|pf|pfv|favor|entao|ai|ja)\s+)*(?:devolv(?:e|a|am)|estorn(?:a|e|em)|reembols(?:a|e|em)|podem?\s+(?:devolver|estornar|reembolsar))\b/;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function refundSentences(text: string): string[] {
  const sentences = plain(text).match(/[^.!?;\n]+[.!?;]*/g) ?? [];
  return sentences.filter((sentence) => REFUND_PATTERN.test(sentence));
}

/** A frase pede de volta um dinheiro já pago, e não pergunta "e se?". */
function demandsInSentence(sentence: string): boolean {
  if (OWED_REFUND_PATTERN.test(sentence)) return true;
  const wanted = WANTS_REFUND_PATTERN.exec(sentence);
  if (wanted) return !HYPOTHESIS_PATTERN.test(sentence.slice(0, wanted.index));
  if (HYPOTHESIS_PATTERN.test(sentence)) return false;
  return (
    ASKS_BACK_PATTERN.test(sentence) ||
    (!sentence.includes('?') && ORDERS_REFUND_PATTERN.test(sentence))
  );
}

/** O cliente pede o dinheiro de volta, em vez de perguntar pela política. */
export function demandsRefund(text: string): boolean {
  return refundSentences(text).some(demandsInSentence);
}

function announcesExplicitPayment(text: string): boolean {
  return EXPLICIT_PAYMENT_PATTERN.test(plain(text).replace(NOT_PAID_PATTERN, ' '));
}

/**
 * O cliente fala em ter o dinheiro de volta: o assunto é do dono, não o Pix. Uma
 * hipótese ("se chover, devolvem?") e a política perguntada junto do comprovante
 * não tiram a conversa do pagamento.
 */
export function mentionsRefund(text: string): boolean {
  if (demandsRefund(text)) return true;
  return (
    !announcesExplicitPayment(text) &&
    refundSentences(text).some((sentence) => !HYPOTHESIS_PATTERN.test(sentence))
  );
}

/** "Paguei" sem dizer o quê: pode ser uma compra antiga, não um comprovante. */
export function saysOnlyPaid(text: string): boolean {
  const said = plain(text).replace(NOT_PAID_PATTERN, ' ');
  return BARE_PAYMENT_PATTERN.test(said) && !announcesExplicitPayment(text);
}

/**
 * O texto anuncia um pagamento para conferir. "Paguei" sozinho só vale quando um
 * pagamento é esperado: arquivo anexado, orçamento enviado ou reserva aguardando
 * Pix. Só o pedido do dinheiro de volta desfaz o anúncio: quem manda o comprovante
 * e fala da política de reembolso pagou, e perderia o horário sem a conferência.
 */
export function announcesPayment(text: string, options: { paymentExpected: boolean }): boolean {
  if (demandsRefund(text)) return false;
  const said = plain(text).replace(NOT_PAID_PATTERN, ' ');
  return (
    announcesExplicitPayment(text) || (options.paymentExpected && BARE_PAYMENT_PATTERN.test(said))
  );
}
