import { useEffect, useState } from 'react';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Tempo decorrido em texto curto: "há 12 s", "há 5 min", "há 3 h", "há 1 dia",
 * "há 4 dias". Devolve `null` para menos de um segundo, que a tela chama de "agora".
 * Com `minUnit: 'minute'`, menos de um minuto também conta como agora.
 */
export function timeAgo(
  elapsedMs: number,
  { minUnit = 'second' }: { minUnit?: 'second' | 'minute' } = {},
): string | null {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (seconds < (minUnit === 'minute' ? MINUTE : 1)) return null;
  if (seconds < MINUTE) return `há ${seconds} s`;
  if (seconds < HOUR) return `há ${Math.floor(seconds / MINUTE)} min`;
  if (seconds < DAY) return `há ${Math.floor(seconds / HOUR)} h`;
  const days = Math.floor(seconds / DAY);
  return days === 1 ? 'há 1 dia' : `há ${days} dias`;
}

/** Hora atual que se renova a cada `intervalMs`, para textos de "há quanto tempo". */
export function useNow(intervalMs: number, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, enabled]);
  return now;
}
