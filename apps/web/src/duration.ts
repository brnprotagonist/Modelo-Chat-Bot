const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/**
 * Duração decorrida em minutos para o painel: "45 min", "2h30", "1 dia e 3h00".
 * Minutos fracionários descem para o inteiro anterior e valores negativos viram zero.
 */
export function formatElapsedMinutes(minutes: number): string {
  const total = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  if (total < 1) return '0 min';
  if (total < MINUTES_PER_HOUR) return `${total} min`;
  const hours = Math.floor(total / MINUTES_PER_HOUR);
  const restMinutes = String(total % MINUTES_PER_HOUR).padStart(2, '0');
  if (total < MINUTES_PER_DAY) return `${hours}h${restMinutes}`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return `${days} ${days === 1 ? 'dia' : 'dias'} e ${restHours}h${restMinutes}`;
}
