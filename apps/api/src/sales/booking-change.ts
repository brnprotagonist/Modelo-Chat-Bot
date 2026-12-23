import { RESCHEDULE_PATTERN } from './customer-reason.js';
import { currentCustomerTurnText, customerTextsBeforeTurn } from './price-authorization.js';
import { plain } from './scheduling-question.js';

type TurnMessage = { direction: 'INBOUND' | 'OUTBOUND'; body: string | null };

/** O que o cliente pede para o que já combinou. */
export type BookingChange = 'cancelar' | 'manter' | 'desistir' | 'remarcar';

const CANCEL_ORDER = /\b(?:cancel(?:a+|e|em|o)|desmarc(?:a+|o)|desmarquem?)\b/;
const CANCEL_WISH =
  /\b(?:cancel|desmarc)a[rm]\b|\b(?:quer\w*|gostaria|solicit\w*|faz\w*|ped\w*|taxa|multa|politica|regras?|prazo)\b[^.!?\n]{0,25}\bcancelamento\b/;
const KEEP =
  /\bnao\s+(?:(?:quero|queria|vou|vamos|precisa|preciso|pode|e|era|pedi|mais|pra|para)\s+){0,4}(?:cancel|desmarc)/;
const GIVE_UP =
  /\bdesist(?:o|i|imos|ir)\b|\bnao\s+(?:quero|queremos|vou\s+querer|precisa|preciso)\s+mais\b(?!\s+(?:nada|esperar|aguardar))|\bdeixa\s+(?:pra|para)\s+la\b/;
/** "Remarcou?" e "e a remarcação?" falam de um pedido já feito. */
const RESCHEDULED = /\b(?:remarc|reagend)(?:ou|aram|ad[oa]s?|acao|amento)\b/g;
/** "Conseguiu cancelar?", "vão remarcar?" e "pedi pra cancelar" cobram o que já foi pedido. */
const CHASED_CHANGE =
  /\b(?:consegui(?:u|ram)|vai|vao|(?:pedi|falei|mandei)(?:\s+(?:pra|para))?)\s+(?:\p{L}+\s+)?(?:cancel|desmarc|remarc|reagend)ar\b/u;
/** Pergunta sobre a regra ("cobra taxa pra cancelar?"), que não pede a mudança. */
const CHANGE_TERMS =
  /\b(?:taxa|multa|cobra\w*|politica|regras?)\b|\b(?:custa|paga\w*|perco|perde|prazo|ate\s+quando|se\s+(?:eu\s+)?(?:precisar\s+|quiser\s+)?(?:cancel|desmarc|remarc))\b[^.!\n]*\?/;

function changeIn(text: string): BookingChange | null {
  if (KEEP.test(text)) return 'manter';
  if (CANCEL_ORDER.test(text) || CANCEL_WISH.test(text)) return 'cancelar';
  if (RESCHEDULE_PATTERN.test(text.replace(RESCHEDULED, ''))) return 'remarcar';
  return GIVE_UP.test(text) ? 'desistir' : null;
}

/** As mudanças que o cliente já tinha pedido antes do turno atual, na ordem. */
function earlierChanges(messages: readonly TurnMessage[]): BookingChange[] {
  return customerTextsBeforeTurn(messages)
    .map((text) => changeIn(plain(text)))
    .filter((change) => change !== null);
}

/**
 * O turno cita cancelar ou remarcar sem ser a cobrança de um pedido que o
 * cliente já tinha feito. Vale também para a pergunta sobre a regra.
 */
export function mentionedChange(messages: readonly TurnMessage[]): BookingChange | null {
  const turn = plain(currentCustomerTurnText({ recent_messages: messages }));
  const change = changeIn(turn);
  const chased =
    change !== null &&
    !CANCEL_ORDER.test(turn) &&
    CHASED_CHANGE.test(turn) &&
    earlierChanges(messages).includes(change);
  return chased ? null : change;
}

/** A mudança que o cliente pede agora; a pergunta sobre taxa ou regra não é pedido. */
export function requestedChange(messages: readonly TurnMessage[]): BookingChange | null {
  const turn = plain(currentCustomerTurnText({ recent_messages: messages }));
  if (!CANCEL_ORDER.test(turn) && CHANGE_TERMS.test(turn)) return null;
  return mentionedChange(messages);
}

/** O último pedido de mudança do cliente era outro, ou não havia nenhum. */
export function requestsNewChange(messages: readonly TurnMessage[]): boolean {
  const change = requestedChange(messages);
  return change !== null && change !== earlierChanges(messages).at(-1);
}

/** O turno sem as frases que pedem a mudança: o que sobra é outro assunto. */
export function withoutChangeClauses(text: string): string {
  return plain(text)
    .split(/(?<=[.,;!?\n])|\s+e\s+/u)
    .filter((clause) => changeIn(clause) === null)
    .join(' ')
    .trim();
}
