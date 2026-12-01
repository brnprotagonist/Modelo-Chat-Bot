/**
 * Formatação única de data e hora do painel. O mesmo instante é lido igual em
 * todas as telas: "27/11 às 09:30" nos cards e "27/11/2026" quando a hora não
 * importa. Nenhum texto para o dono mostra segundos.
 */

export type DateInput = string | number | Date | null | undefined;

const dateTimeFormat = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const dateFormat = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function part(date: Date, format: Intl.DateTimeFormat, type: Intl.DateTimeFormatPartTypes) {
  return format.formatToParts(date).find((item) => item.type === type)?.value ?? '';
}

/** "27/11 às 09:30": data curta com hora e minuto. */
export function formatDateTime(value: DateInput): string {
  const date = toDate(value);
  if (!date) return '';
  const day = part(date, dateTimeFormat, 'day');
  const month = part(date, dateTimeFormat, 'month');
  const hour = part(date, dateTimeFormat, 'hour');
  const minute = part(date, dateTimeFormat, 'minute');
  return `${day}/${month} às ${hour}:${minute}`;
}

/** "27/11/2026": só a data, para quando a hora não muda a decisão. */
export function formatDate(value: DateInput): string {
  const date = toDate(value);
  if (!date) return '';
  return `${part(date, dateFormat, 'day')}/${part(date, dateFormat, 'month')}/${part(
    date,
    dateFormat,
    'year',
  )}`;
}
