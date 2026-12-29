import type { ContextPack } from './contracts.js';

/**
 * Dia e período que o cliente pediu no texto (#8 da jornada real). Quando a
 * mensagem diz "amanhã de manhã", "sexta" ou "dia 3", a oferta da agenda passa a
 * trazer horários livres daquele dia em vez de só os do dia corrente.
 *
 * A leitura é do texto do cliente, não do modelo: o Context Pack continua com
 * horários calculados pelo backend e a IA só escolhe um `slotStart` oferecido.
 */

/** Dia local da agenda, sem hora. */
export type AgendaLocalDate = { year: number; month: number; day: number };

export type AgendaDayRequest = {
  /**
   * Datas candidatas, na ordem de preferência. Um dia da semana igual ao de
   * hoje fica com hoje e com a semana seguinte: "sexta" numa sexta pode ser
   * hoje, mas se o expediente de hoje acabou a resposta certa é a próxima.
   */
  dates: AgendaLocalDate[];
  /** Início da faixa pedida, em minutos desde a meia-noite local. */
  fromMinutes: number;
  /** Fim exclusivo da faixa pedida, em minutos desde a meia-noite local. */
  toMinutes: number;
};

export type AgendaLocalSlotKey = { date: AgendaLocalDate; minutes: number };

const MINUTES_PER_DAY = 24 * 60;
const MORNING_END = 12 * 60;
const AFTERNOON_END = 18 * 60;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  formatters.set(timeZone, formatter);
  return formatter;
}

/** Dia e minuto locais de um instante, no fuso da agenda. */
export function localSlotKey(instant: Date, timeZone: string): AgendaLocalSlotKey {
  const values: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type === 'literal') continue;
    const parsed = Number(part.value);
    if (Number.isFinite(parsed)) values[part.type] = parsed;
  }
  return {
    date: { year: values.year ?? 1970, month: values.month ?? 1, day: values.day ?? 1 },
    minutes: (values.hour ?? 0) * 60 + (values.minute ?? 0),
  };
}

export function localDateOf(instant: Date, timeZone: string): AgendaLocalDate {
  return localSlotKey(instant, timeZone).date;
}

export function compareLocalDates(left: AgendaLocalDate, right: AgendaLocalDate): number {
  if (left.year !== right.year) return left.year - right.year;
  if (left.month !== right.month) return left.month - right.month;
  return left.day - right.day;
}

export function sameLocalDate(left: AgendaLocalDate, right: AgendaLocalDate): boolean {
  return compareLocalDates(left, right) === 0;
}

function reportLocalDate(year: number, month: number, day: number): AgendaLocalDate | null {
  const instant = new Date(Date.UTC(year, month - 1, day));
  if (
    instant.getUTCFullYear() !== year ||
    instant.getUTCMonth() + 1 !== month ||
    instant.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function addLocalDays(date: AgendaLocalDate, days: number): AgendaLocalDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function weekdayOf(date: AgendaLocalDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

/** Sem acento e em minúsculas: "amanhã" vira "amanha", "terça-feira" vira "terca-feira". */
function normalized(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const MONTH_NAMES: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

/** "segunda opção" não é segunda-feira: o dia da semana pede um dia, não uma escolha. */
const notAnOrdinal = '(?!\\s+(?:opcao|vez|etapa|alternativa|parte))';

const WEEKDAYS: ReadonlyArray<{ pattern: RegExp; weekday: number }> = [
  { pattern: new RegExp(`\\bdomingo\\b${notAnOrdinal}`), weekday: 0 },
  { pattern: new RegExp(`\\bsegunda(?:\\s*-?\\s*feira)?\\b${notAnOrdinal}`), weekday: 1 },
  { pattern: new RegExp(`\\bterca(?:\\s*-?\\s*feira)?\\b${notAnOrdinal}`), weekday: 2 },
  { pattern: new RegExp(`\\bquarta(?:\\s*-?\\s*feira)?\\b${notAnOrdinal}`), weekday: 3 },
  { pattern: new RegExp(`\\bquinta(?:\\s*-?\\s*feira)?\\b${notAnOrdinal}`), weekday: 4 },
  { pattern: new RegExp(`\\bsexta(?:\\s*-?\\s*feira)?\\b${notAnOrdinal}`), weekday: 5 },
  { pattern: new RegExp(`\\bsabado\\b${notAnOrdinal}`), weekday: 6 },
];

/**
 * Data pedida, se o texto pedir uma. `dd/mm` e "8 de dezembro" aceitam ano
 * opcional; sem ano, uma data que já passou aponta para o ano seguinte.
 */
function requestedDates(text: string, today: AgendaLocalDate): AgendaLocalDate[] | null {
  if (/\bdepois de amanha\b/.test(text)) return [addLocalDays(today, 2)];
  if (/\bamanha\b/.test(text)) return [addLocalDays(today, 1)];
  if (/\bhoje\b/.test(text)) return [today];

  const slash = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(text);
  if (slash) {
    const day = Number(slash[1]);
    const month = Number(slash[2]);
    const rawYear = slash[3];
    const year =
      rawYear === undefined
        ? today.year
        : rawYear.length === 2
          ? 2000 + Number(rawYear)
          : Number(rawYear);
    const date = reportLocalDate(year, month, day);
    if (date) {
      return [
        rawYear === undefined && compareLocalDates(date, today) < 0
          ? { ...date, year: date.year + 1 }
          : date,
      ];
    }
  }

  const named = /\b(\d{1,2})\s+de\s+([a-z]+)\b/.exec(text);
  if (named) {
    const month = MONTH_NAMES[named[2] ?? ''];
    if (month !== undefined) {
      const date = reportLocalDate(today.year, month, Number(named[1]));
      if (date) {
        return [compareLocalDates(date, today) < 0 ? { ...date, year: date.year + 1 } : date];
      }
    }
  }

  const dayNumber = /\bdia\s+(\d{1,2})\b/.exec(text);
  if (dayNumber) {
    const day = Number(dayNumber[1]);
    const thisMonth = reportLocalDate(today.year, today.month, day);
    if (thisMonth) {
      if (thisMonth.day >= today.day) return [thisMonth];
      const nextMonth =
        today.month === 12
          ? { year: today.year + 1, month: 1 }
          : { year: today.year, month: today.month + 1 };
      const rolled = reportLocalDate(nextMonth.year, nextMonth.month, day);
      return rolled ? [rolled] : null;
    }
  }

  const weekday = WEEKDAYS.find((item) => item.pattern.test(text));
  if (weekday) {
    const offset = (weekday.weekday - weekdayOf(today) + 7) % 7;
    return offset === 0 ? [today, addLocalDays(today, 7)] : [addLocalDays(today, offset)];
  }

  return null;
}

type Period = { fromMinutes: number; toMinutes: number };

function requestedPeriod(text: string): Period | null {
  // "amanhã" contém "manhã", mas só a palavra solta indica o período da manhã.
  if (/\bmanha\b/.test(text)) return { fromMinutes: 0, toMinutes: MORNING_END };
  if (/\btarde\b/.test(text)) return { fromMinutes: MORNING_END, toMinutes: AFTERNOON_END };
  if (/\bnoite\b/.test(text)) return { fromMinutes: AFTERNOON_END, toMinutes: MINUTES_PER_DAY };
  return null;
}

/**
 * Dia e período pedidos no texto, ou null quando a mensagem não pede outro dia.
 * Um horário solto ("pode ser às 12:00") é escolha de um horário já oferecido e
 * não vira janela: mexer na oferta nesse turno invalidaria a escolha do cliente.
 */
export function agendaDayRequest(
  text: string,
  now: Date,
  timeZone: string,
): AgendaDayRequest | null {
  const normalizedText = normalized(text);
  const today = localDateOf(now, timeZone);
  const period = requestedPeriod(normalizedText);
  const dates = requestedDates(normalizedText, today);
  if (!dates) {
    if (!period) return null;
    return { dates: [today], fromMinutes: period.fromMinutes, toMinutes: period.toMinutes };
  }
  return {
    dates,
    fromMinutes: period?.fromMinutes ?? 0,
    toMinutes: period?.toMinutes ?? MINUTES_PER_DAY,
  };
}

/**
 * Dia e período pedidos neste turno. A mensagem mais nova manda: quando ela
 * pede outro dia ("amanhã de manhã", "sexta", "dia 3"), a oferta vem dessa
 * janela. Quando ela não nomeia dia nem período ("pode ser a segunda opção"),
 * vale a janela da última mensagem do cliente que nomeou, lida no horário em
 * que ela chegou — é a mesma janela da última oferta, então a escolha do
 * cliente continua valendo contra os horários que ele recebeu.
 */
export function agendaTurnRequest(
  messages: ContextPack['recent_messages'],
  now: Date,
  timeZone: string,
): AgendaDayRequest | null {
  return readTurnRequest(messages, now, timeZone).request;
}

/**
 * Horas que o cliente pediu, da mais nova para a mais antiga, desde a mensagem que
 * nomeou o dia ("sexta 14h", depois "e às 16h?"). Sem isso a oferta traria só os
 * primeiros horários do dia e a vaga pedida, mesmo livre, nunca poderia ser marcada.
 */
export function agendaAskedMinutes(
  messages: ContextPack['recent_messages'],
  now: Date,
  timeZone: string,
): number[] {
  const { request, texts } = readTurnRequest(messages, now, timeZone);
  return [...new Set((request ? texts : texts.slice(0, 1)).flatMap(askedMinutesIn))];
}

const CLOCK_PATTERN =
  /(?<![\d/])(\d{1,2})(?:\s*(?:h(?:rs?|oras?)?|:)\s*([0-5]\d)?(?![a-z\d])|(?=\s+da\s+(?:manha|tarde|noite)\b))(?:\s+da\s+(manha|tarde|noite))?/g;
const FIRST_LIKELY_HOUR = 7;

/** "14h", "14:30", "3h da tarde", "3 da tarde"; "às 3h" sem período é a tarde. */
export function askedMinutesIn(text: string): number[] {
  return [...normalized(text).matchAll(CLOCK_PATTERN)].flatMap((match) => {
    const hour = Number(match[1]);
    const period = match[3];
    const afternoon =
      hour < 12 &&
      (period === 'tarde' || period === 'noite' || (!period && hour < FIRST_LIKELY_HOUR));
    const minutes = (afternoon ? hour + 12 : hour) * 60 + Number(match[2] ?? 0);
    return hour <= 23 && minutes < MINUTES_PER_DAY ? [minutes] : [];
  });
}

/** O pedido de dia que vale neste turno e as mensagens do cliente desde ele. */
function readTurnRequest(
  messages: ContextPack['recent_messages'],
  now: Date,
  timeZone: string,
): { request: AgendaDayRequest | null; texts: string[] } {
  const texts: string[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.direction !== 'INBOUND' || !message.body) continue;
    texts.push(message.body);
    const sentAt = new Date(message.sent_at);
    const request = agendaDayRequest(
      message.body,
      Number.isNaN(sentAt.getTime()) ? now : sentAt,
      timeZone,
    );
    if (request) return { request, texts };
  }
  return { request: null, texts };
}
