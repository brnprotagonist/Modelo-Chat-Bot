const periodFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
});

/**
 * Mês calendário em America/Sao_Paulo, no formato `YYYY-MM`. O relógio vem
 * sempre de fora para que os testes controlem a data.
 */
export function operationalPeriod(date: Date): string {
  const parts = periodFormatter.formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  if (!year || !month) throw new Error('invalid_operational_period');
  return `${year}-${month}`;
}
