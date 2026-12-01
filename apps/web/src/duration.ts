const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/**
 * Tempo decorrido em minutos para o texto do dono: "agora", "45 min",
 * "2 h 30 min" e "43 dias e 7 h". A mesma unidade espaço-hora aparece em todo
 * o painel, sem formato compacto. Minutos fracionários descem para o inteiro
 * anterior e valores negativos contam como agora.
 */
export function formatElapsedMinutes(minutes: number): string {
  const total = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  if (total < 1) return 'agora';
  if (total < MINUTES_PER_HOUR) return `${total} min`;
  const hours = Math.floor(total / MINUTES_PER_HOUR);
  const restMinutes = total % MINUTES_PER_HOUR;
  if (total < MINUTES_PER_DAY) {
    return restMinutes ? `${hours} h ${restMinutes} min` : `${hours} h`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  const dayText = `${days} ${days === 1 ? 'dia' : 'dias'}`;
  return restHours ? `${dayText} e ${restHours} h` : dayText;
}
