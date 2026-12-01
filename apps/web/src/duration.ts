const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/**
 * Tempo de resposta do painel: abaixo de um minuto aparece em segundos
 * ("44 s"), porque é o que aconteceu numa resposta rápida da IA. Daí em diante
 * usa minutos inteiros ("2 min") e horas com uma casa ("1,5 h").
 */
export function formatResponseTime(seconds: number): string {
  const rounded = Math.round(seconds);
  if (rounded < SECONDS_PER_MINUTE) return `${rounded} s`;
  if (rounded < 3_600) return `${Math.round(rounded / SECONDS_PER_MINUTE)} min`;
  return `${(rounded / 3_600).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h`;
}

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
