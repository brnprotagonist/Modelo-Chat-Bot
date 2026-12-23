import type { ContextPack } from './contracts.js';
import { mentionedTimes } from './agenda.js';

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const BOOKING_PATTERN =
  /\b(?:agend\w*|marc(?:ar|a|o|amos)|reserv\w*|vagas?|disponi\w*|encaix\w*|livres?|remarc\w*|cancel\w*)\b/;

const DAY_OR_TIME = String.raw`(?:segunda|terca|quarta|quinta|sexta|sabados?|domingos?|fim de semana|que horas|hoje|amanha)`;

/** Pergunta do cliente, a frase do dono que a responde e as palavras do assunto. */
const FACT_TOPICS: ReadonlyArray<{ question: RegExp; fact: RegExp; words: RegExp }> = [
  {
    question: new RegExp(
      String.raw`\bhorarios? de (?:funcionamento|atendimento)\b|\b(?:abrem?|abert[oa]s?|fecham?)\b|\b(?:funcionam?|atendem?)\b[^.!?]{0,40}\b${DAY_OR_TIME}\b`,
    ),
    fact: /\b\d{1,2}\s*(?:h\b|h\d{2}\b|:\d{2}\b|horas\b)/,
    words: new RegExp(String.raw`\b(?:horarios?|${DAY_OR_TIME})\b`, 'g'),
  },
  {
    question:
      /\b(?:formas?|meios?) de pagamento\b|\baceitam?\b[^.!?]{0,30}\b(?:pix|cartao|dinheiro|boleto)\b/,
    fact: /\b(?:pix|cartao|cartoes|dinheiro|boleto)\b/,
    words: /\b(?:pagamentos?|pix|cartao|cartoes|credito|debito|dinheiro|boleto)\b/g,
  },
];

function businessSentences(context: ContextPack): string[] {
  return (context.company_configuration?.businessSummary ?? '')
    .split(/(?<=[.!?])\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Frase do dono que responde à pergunta do cliente sobre horário de
 * funcionamento ou formas de pagamento, repetida ao pé da letra. Pedido de
 * agendamento e feriado ficam de fora: a frase não os responde.
 */
export function businessFactForRequest(context: ContextPack, customerText: string): string | null {
  return answeredFact(context, plain(customerText))?.sentence ?? null;
}

/** O texto normalizado sem as palavras da pergunta que a frase do dono já responde. */
export function withoutAnsweredFactWords(context: ContextPack, customerText: string): string {
  const question = plain(customerText);
  const answered = answeredFact(context, question);
  return answered ? question.replace(answered.words, ' ') : question;
}

function answeredFact(
  context: ContextPack,
  question: string,
): { sentence: string; words: RegExp } | null {
  if (BOOKING_PATTERN.test(question) || /\bferiados?\b/.test(question)) return null;
  const topic = FACT_TOPICS.find((candidate) => candidate.question.test(question));
  if (!topic) return null;
  const facts = businessSentences(context).filter((sentence) => topic.fact.test(plain(sentence)));
  return facts.length > 0 ? { sentence: facts.join(' '), words: topic.words } : null;
}

const TIME = String.raw`\d{1,2}(?:\s*h(?:\s*\d{2})?|:\d{2})`;
const TIME_RANGE = new RegExp(String.raw`\b${TIME}\s*(?:as|a|ate(?:\s+as)?|-)\s*${TIME}\b`, 'g');

function rangeKey(range: string): string {
  return mentionedTimes(range).join('-');
}

/**
 * Resposta sem as faixas de funcionamento escritas pelo dono ("das 9h às 18h"),
 * para o guard da agenda não confundir o expediente com um horário oferecido.
 * Frase que fala de vaga ou agendamento mantém os horários e continua barrada.
 */
export function withoutBusinessHours(text: string, context: ContextPack): string {
  const published = new Set(
    businessSentences(context).flatMap((sentence) =>
      [...plain(sentence).matchAll(TIME_RANGE)].map((match) => rangeKey(match[0])),
    ),
  );
  if (published.size === 0) return text;
  return text
    .split(/(?<=[.!?\n])/u)
    .map((sentence) => {
      const normalized = plain(sentence);
      if (BOOKING_PATTERN.test(normalized)) return sentence;
      return normalized.replace(TIME_RANGE, (range) =>
        published.has(rangeKey(range)) ? ' ' : range,
      );
    })
    .join('');
}
