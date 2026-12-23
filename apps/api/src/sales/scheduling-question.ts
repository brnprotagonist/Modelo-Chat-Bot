import { mentionedTimes } from './agenda.js';
import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { currentCustomerTurnText } from './price-authorization.js';

const MAX_QUESTION_CHARS = 140;

const SCHEDULING_PATTERN = /\b(?:agend\w*|marc(?:ar|o|amos|acao)|reserv\w*|encaix\w*)\b/;
const CANCELLATION_PATTERN = /\b(?:cancel\w*|desmarc\w*|reembols\w*|estorn\w*)\b/;

/** Horário aceito, dia citado ou vaga prometida: só o dono confirma. */
const TIME_PROMISE_PATTERN =
  /\b(?:fechad[oa]|fechou|combinad[oa]|marcad[oa]|marquei|agendad[oa]|agendei|na agenda|reservad[oa]|reservei|confirmad[oa]|confirmei|confirmo|garantid[oa]|anotad[oa]|anotei|esper(?:o|amos)|(?:pode|podem) (?:vir|trazer|levar)|vagas?|livres?|domingo|segunda|terca|quarta|quinta|sexta|sabado|hoje|amanha)\b/;

export const ASKING_PATTERN =
  /\?|\bme (?:confirma|passa|diz|fala|informa|manda|conta)\b|\bpreciso (?:de|do|da|dos|das|saber)\b|\b(?:falta|faltam|faltou) (?:so|apenas|o|a|os|as)\b/;

/** Pendência que depende do dono, não um dado que o cliente possa informar. */
const OWNER_FIELD_PATTERN =
  /\bconfirm\w*.*\b(?:horario|agenda|dono|equipe|responsavel|pessoa)\b|\bhorario\b.*\bconfirm|\b(?:disponib\w*|aprov\w*|vagas?|preco|valor|orcamento)\b/;

export function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('_', ' ').toLowerCase();
}

export function asksForCancellation(context: ContextPack): boolean {
  return CANCELLATION_PATTERN.test(plain(currentCustomerTurnText(context)));
}

export function customerAsksForScheduling(context: ContextPack): boolean {
  return SCHEDULING_PATTERN.test(plain(currentCustomerTurnText(context)));
}

export function asksForScheduling(decision: SalesTurnDecision, context: ContextPack): boolean {
  if (asksForCancellation(context)) return false;
  return customerAsksForScheduling(context) || SCHEDULING_PATTERN.test(plain(decision.intent));
}

function customerFields(
  decision: SalesTurnDecision,
  guard: (text: string) => string | null,
): string[] {
  const fields = decision.missing_required_fields
    .map((field) => field.replaceAll('_', ' ').trim())
    .filter((field) => field && !OWNER_FIELD_PATTERN.test(plain(field)) && guard(field) !== null)
    .map((field) => field.replace(/^\p{Lu}(?=\p{Ll})/u, (letter) => letter.toLowerCase()));
  return [...new Set(fields)];
}

function modelQuestion(
  replyParts: readonly string[],
  fields: readonly string[],
  guard: (text: string) => string | null,
): string | null {
  const fieldWords = new Set(fields.flatMap((field) => plain(field).match(/\p{L}{4,}/gu) ?? []));
  const question = replyParts
    .flatMap((part) => part.split(/(?<=[.!?])\s+|\n+/u))
    .filter((sentence) => {
      const text = plain(sentence);
      return (
        ASKING_PATTERN.test(text) &&
        !TIME_PROMISE_PATTERN.test(text) &&
        mentionedTimes(sentence).length === 0 &&
        (text.match(/\p{L}{4,}/gu) ?? []).some((word) => fieldWords.has(word))
      );
    })
    .map(guard)
    .filter((sentence) => sentence !== null)
    .join(' ');
  return question && question.length <= MAX_QUESTION_CHARS ? question : null;
}

/** Rótulo cru do modelo ("nome tutor") vira fala ("seu nome"), teste real de 23/12/2026. */
function spokenField(field: string): string {
  return field
    .replace(/^nome(?: d[oa])? (?:tutora?|cliente|respons[aá]vel|dono|dona)$/iu, 'seu nome')
    .replace(/^nome(?: d[oa])? (?:pet|animal|cachorro|c[aã]o|gato|gata)$/iu, 'o nome do pet');
}

function backendQuestion(fields: readonly string[]): string | null {
  const list = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
  const compose = (asked: readonly string[]) =>
    `Pra pedir a confirmação do horário, me passa ${list.format(asked)}?`;
  const asked: string[] = [];
  for (const field of new Set(fields.map(spokenField))) {
    if (compose([...asked, field]).length <= MAX_QUESTION_CHARS) asked.push(field);
  }
  return asked.length > 0 ? compose(asked) : null;
}

/** Pergunta do backend pelos dados que o cliente pode informar, se houver. */
export function schedulingDataQuestion(
  decision: SalesTurnDecision,
  guard: (text: string) => string | null,
): string | null {
  return backendQuestion(customerFields(decision, guard));
}

/**
 * Pergunta pelos dados que faltam num pedido de agendamento que o modelo levou
 * ao dono (#539). Vale a pergunta do modelo que passa em `guard` e não confirma
 * o horário; sem ela, o backend pergunta pelos `missing_required_fields`.
 * Devolve `null` quando não há dado a pedir: a fala fixa do Handoff continua.
 */
export function missingSchedulingDataQuestion(
  decision: SalesTurnDecision,
  modelReplyParts: readonly string[],
  context: ContextPack,
  guard: (text: string) => string | null,
): string | null {
  if (
    decision.proposed_action !== 'HANDOFF' ||
    decision.handoff.reason_code !== 'UNANSWERED_QUESTION' ||
    decision.knowledge_status === 'CONFLICT' ||
    decision.agendaAction ||
    !asksForScheduling(decision, context)
  ) {
    return null;
  }
  const fields = customerFields(decision, guard);
  if (fields.length === 0) return null;
  return modelQuestion(modelReplyParts, fields, guard) ?? backendQuestion(fields);
}
