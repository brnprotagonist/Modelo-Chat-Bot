import { slotChoiceRefusalPattern } from './agenda.js';
import { localDateOf, sameLocalDate } from './agenda-request.js';
import { catalogFor } from './catalog-price-request.js';
import {
  commercialWords,
  isTransportItem,
  itemNameWords,
  mostSpecificItem,
} from './catalog-specificity.js';
import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { asksUnseenReschedule } from './customer-reason.js';
import { asksForCancellation, asksForScheduling, plain } from './scheduling-question.js';
import { sentencesOf } from './unconfirmed-time.js';

const TIME_ZONE = 'America/Sao_Paulo';
/** "Sexta" dita há mais de um dia pode ser outra sexta. */
const REQUEST_WINDOW_MS = 24 * 60 * 60 * 1_000;

const WEEKDAYS: Readonly<Record<string, string>> = {
  segunda: 'na segunda',
  terca: 'na terça',
  quarta: 'na quarta',
  quinta: 'na quinta',
  sexta: 'na sexta',
  sabado: 'no sábado',
  domingo: 'no domingo',
};
const RELATIVE_DAYS: Readonly<Record<string, string>> = { hoje: 'hoje', amanha: 'amanhã' };
const DAY_PATTERN = new RegExp(
  [
    String.raw`\b(${Object.keys(WEEKDAYS).join('|')})(?:[- ]feira)?\b(?!\s+(?:dose|opcao|alternativa|vez|via|parcela|etapa|parte|sessao))(?:,?\s+(?:(?:dia\s+)?(\d{1,2}/\d{1,2})|dia\s+(\d{1,2}))\b)?`,
    String.raw`\b(hoje|amanha)\b`,
    String.raw`\bdia\s+(\d{1,2}(?:/\d{1,2})?)\b`,
    String.raw`(?<![\d/])(?!24/7)(\d{1,2}/\d{1,2})(?![\d/])`,
  ].join('|'),
  'g',
);
/** "Sexta da semana que vem" e "sexta passada": só o dia da semana diria outra data. */
const OTHER_WEEK_PATTERN = /\b(?:semana|mes|que vem|proxim[oa]s?|passad[oa]|ultim[oa])\b/;
const CLOCK_PATTERN =
  /(?<![\d/:])(\d{1,2})(?:(?:h([0-5]\d)|\s*h(?:oras?|rs?|s)?|:([0-5]\d)h?)(?![\p{L}\d])(?:\s+da\s+(manha|tarde|noite))?|\s+da\s+(manha|tarde|noite))\b/gu;
const OPEN_TIME_PATTERN = /\ba\s+partir\b/;

const BOOKING_VERB_PATTERN = /\b(?:anot|agend|marc(?:a|ar|o)\b|reserv|encaix)/;
const ACCEPTED_PATTERN =
  /^\W*(?:pode|sim|ss?\b|isso|claro|quero|ok|blz|beleza|fechad|fechou|combinad|perfeito|otimo|show|certo|confirm|anota|bora|vamos|por favor|aham|uhum)/;
const PICKUP_PATTERN =
  /\b(leva e traz)\b|\bbusca\b.{0,15}\b(?:em casa|aqui)\b|\b(?:com|mais|e)\s+(?:a\s+)?busca\b|\b(?:busquem|buscam|buscar(?:em)?)\b.{0,15}\b(?:em casa|aqui)\b/;
const NO_PICKUP_PATTERN = /\b(?:sem|nao|nem|levo|levar|trago)\b/;
const SIZE_WORDS = new Set(['de', 'porte', 'tamanho', 'pequeno', 'medio', 'grande']);
/** Como a conversa liga o serviço ao pet, e como a resposta repete isso. */
const PET_LINKS: Readonly<Record<string, string>> = {
  do: 'do',
  da: 'da',
  pro: 'do',
  'para o': 'do',
  'para a': 'da',
  'pra o': 'do',
  'pra a': 'da',
  pra: 'pra',
  para: 'pra',
};

type Said = { text: string; today: boolean };
/** `null`: o texto fala do dado, mas não dá para saber qual vale. */
type Reading = { key: string; label: string } | null;

/** O pedido, do mais novo para o mais antigo. */
type Conversation = {
  turn: Said[];
  /** Pergunta da empresa que o cliente acabou de aceitar. */
  offer: Said[];
  earlier: Said[];
};

function readConversation({ recent_messages: messages }: ContextPack): Conversation {
  const last = new Date(messages.at(-1)?.sent_at ?? '');
  const recent = messages.flatMap(({ direction, body, media, sent_at }) => {
    const text = body || media?.transcript || '';
    const sentAt = new Date(sent_at);
    if (!text || !(last.getTime() - sentAt.getTime() <= REQUEST_WINDOW_MS)) return [];
    const today = sameLocalDate(localDateOf(sentAt, TIME_ZONE), localDateOf(last, TIME_ZONE));
    return [{ direction, text, today }];
  });
  const turnAt = recent.map(({ direction }) => direction).lastIndexOf('OUTBOUND') + 1;
  const turn = recent.slice(turnAt);
  const before = recent.slice(0, turnAt);
  const customerBefore = before.map(({ direction }) => direction).lastIndexOf('INBOUND') + 1;
  const accepted = turn[0] !== undefined && ACCEPTED_PATTERN.test(plain(turn[0].text));
  return {
    turn,
    offer: accepted
      ? before.slice(customerBefore).flatMap(({ text, today }) =>
          sentencesOf(text)
            .filter((sentence) => sentence.includes('?'))
            .map((sentence) => ({ text: sentence, today })),
        )
      : [],
    earlier: before.filter(({ direction }) => direction === 'INBOUND'),
  };
}

function daysIn({ text, today }: Said): Reading[] {
  const written = plain(text);
  return [...written.matchAll(DAY_PATTERN)].map(
    ([, weekday, fullDate, dayOfMonth, relative, day, date]) => {
      if (OTHER_WEEK_PATTERN.test(written)) return null;
      if (relative) return today ? { key: relative, label: RELATIVE_DAYS[relative]! } : null;
      if (!weekday) return { key: (day ?? date)!, label: `no dia ${day ?? date}` };
      const on = fullDate ?? dayOfMonth;
      return { key: weekday, label: `${WEEKDAYS[weekday]}${on ? `, dia ${on},` : ''}` };
    },
  );
}

function timesIn({ text }: Said): Reading[] {
  const written = plain(text);
  return [...written.matchAll(CLOCK_PATTERN)].map(([, hours, after, colon, period, onlyPeriod]) => {
    const isLate = /tarde|noite/.test(period ?? onlyPeriod ?? '');
    const hour = Number(hours) + (isLate && Number(hours) < 12 ? 12 : 0);
    if (hour > 23 || OPEN_TIME_PATTERN.test(written)) return null;
    const minutes = after ?? colon ?? '00';
    const label = `${hour === 1 ? 'à' : 'às'} ${hour}h${minutes === '00' ? '' : minutes}`;
    return { key: label, label };
  });
}

/** Serviços publicados citados no texto, sem o porte: "banho e tosa". */
function servicesIn(context: ContextPack): (said: Said) => Reading[] {
  const names = catalogFor(context)
    .filter((item) => !isTransportItem(item))
    .map(({ name }) => name.replace(/\s+(?:de\s+)?(?:porte|tamanho)\b.*$/iu, '').trim());
  const services = [...new Set(names)]
    .filter((name) => itemNameWords(name).length > 0)
    .map((name) => ({ name }));
  return ({ text }) => {
    const words = commercialWords(text);
    const named = services.filter(({ name }) =>
      itemNameWords(name).every((word) => words.includes(word)),
    );
    if (named.length === 0) return [];
    const service = mostSpecificItem(text, named);
    if (!service) return [null];
    const label = service.name.replace(/^\p{Lu}(?=\p{Ll})/u, (letter) => letter.toLowerCase());
    return [{ key: plain(label), label }];
  };
}

function pickupIn({ text }: Said): Reading[] {
  const match = PICKUP_PATTERN.exec(plain(text));
  return match ? [{ key: 'busca', label: match[1] ?? 'busca em casa' }] : [];
}

const isUnsure = ({ text }: Said) => slotChoiceRefusalPattern.test(plain(text));

/**
 * O dado vem da fonte mais nova que fala dele. Dois valores, uma recusa ou uma
 * dúvida nessa fonte devolvem `null`: o backend não escolhe pelo cliente.
 */
function readOnce(
  { turn, offer, earlier }: Conversation,
  read: (said: Said) => Reading[],
): Reading {
  for (const source of [turn, offer, earlier]) {
    const found = source
      .map((said) => ({ said, values: read(said) }))
      .filter(({ values }) => values.length > 0);
    if (found.length === 0) continue;
    if (found.some(({ said }) => isUnsure(said))) return null;
    const [first = null, ...others] = found.flatMap(({ values }) => values);
    return first && others.every((value) => value?.key === first.key) ? first : null;
  }
  return null;
}

/** O modelo também leu a conversa: se ele citou o dado, tem de ser o mesmo. */
function modelAgrees(reply: Said, value: { key: string }, read: (said: Said) => Reading[]) {
  const stated = read(reply);
  return stated.length === 0 || stated.some((said) => said?.key === value.key);
}

/**
 * "Banho e tosa do Thor": o nome logo depois do serviço, se o cliente o escreveu.
 * "Pra Thor" não diz se é "do" ou "da". Com dois pets, nenhum nome sai.
 */
function petOf(service: string, texts: readonly string[], customer: readonly string[]): string {
  const customerWords = new Set(customer.flatMap(commercialWords));
  const wanted = commercialWords(service);
  const pets = texts.flatMap((text) => {
    const written = text.normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [];
    const words = written.map(plain);
    return words.flatMap((_, at) => {
      if (!wanted.every((word, offset) => words[at + offset] === word)) return [];
      let link = at + wanted.length;
      while (SIZE_WORDS.has(words[link] ?? '')) link += 1;
      const withArticle = PET_LINKS[`${words[link]} ${words[link + 1]}`];
      const preposition = withArticle ?? PET_LINKS[words[link] ?? ''];
      if (!preposition) return [];
      const nameAt = link + (withArticle ? 2 : 1);
      const name = written[nameAt] ?? '';
      const key = plain(name);
      if (!/^\p{Lu}\p{Ll}+$/u.test(name) || !customerWords.has(key)) return [];
      if (Object.hasOwn(WEEKDAYS, key) || Object.hasOwn(RELATIVE_DAYS, key)) return [];
      const another =
        words[nameAt + 1] === 'e' &&
        written.slice(nameAt + 2, nameAt + 4).some((word) => /^\p{Lu}/u.test(word));
      return [{ key: another ? '' : key, preposition, name }];
    });
  });
  if (new Set(pets.map(({ key }) => key)).size !== 1 || !pets[0]!.key) return '';
  const { preposition, name } = pets.find((pet) => pet.preposition !== 'pra') ?? pets[0]!;
  return ` ${preposition} ${name}`;
}

/**
 * Pedido de horário completo, repetido ao cliente sem confirmar nada: "Anotei seu
 * pedido: banho e tosa do Thor na sexta às 14h, com busca em casa. A equipe
 * confirma o horário com você por aqui." Só usa o que está na conversa; sem
 * serviço, dia e hora certos devolve `null`. A empresa com agenda conectada
 * responde pela oferta de horários.
 */
export function bookingRequestReply(
  decision: SalesTurnDecision,
  context: ContextPack,
): string | null {
  if (context.agenda || asksForCancellation(context) || asksUnseenReschedule(context)) return null;
  const conversation = readConversation(context);
  const { turn, offer, earlier } = conversation;
  if (turn.some(isUnsure)) return null;
  const intent = `${decision.intent} ${decision.commercial_stage}`;
  if (
    !asksForScheduling({ ...decision, intent }, context) &&
    ![...turn, ...offer].some(({ text }) => BOOKING_VERB_PATTERN.test(plain(text)))
  ) {
    return null;
  }

  const readService = servicesIn(context);
  const service = readOnce(conversation, readService);
  const day = readOnce(conversation, daysIn);
  const time = readOnce(conversation, timesIn);
  if (!service || !day || !time) return null;
  const reply = { text: decision.reply_parts.join('\n'), today: true };
  if (
    !modelAgrees(reply, service, readService) ||
    !modelAgrees(reply, day, daysIn) ||
    !modelAgrees(reply, time, timesIn)
  ) {
    return null;
  }

  const customer = [...turn, ...earlier].map(({ text }) => text);
  const written = [...customer, ...offer.map(({ text }) => text), reply.text];
  const pickup = turn.some(({ text }) => NO_PICKUP_PATTERN.test(plain(text)))
    ? null
    : readOnce(
        {
          turn: turn.flatMap(statements),
          offer,
          earlier: earlier.flatMap(statements),
        },
        pickupIn,
      );
  const request = `${service.label}${petOf(service.label, written, customer)} ${day.label} ${time.label}`;
  return `Anotei seu pedido: ${request}${pickup ? `, com ${pickup.label}` : ''}. A equipe confirma o horário com você por aqui.`;
}

/** "Vcs buscam em casa?" pergunta pelo serviço; só a afirmação o pede. */
function statements({ text, today }: Said): Said[] {
  return sentencesOf(text)
    .filter((sentence) => !sentence.includes('?'))
    .map((sentence) => ({ text: sentence, today }));
}
