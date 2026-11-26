import { useEffect, useState } from 'react';
import { formatElapsedMinutes } from './duration.js';

const MINUTE = 60;

/**
 * Tempo decorrido em texto curto: "há 12 s", "há 5 min", "há 2h30",
 * "há 1 dia e 3h00". Devolve `null` para menos de um segundo, que a tela chama
 * de "agora". Com `minUnit: 'minute'`, menos de um minuto também conta como agora.
 */
export function timeAgo(
  elapsedMs: number,
  { minUnit = 'second' }: { minUnit?: 'second' | 'minute' } = {},
): string | null {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (seconds < (minUnit === 'minute' ? MINUTE : 1)) return null;
  if (seconds < MINUTE) return `há ${seconds} s`;
  return `há ${formatElapsedMinutes(Math.floor(seconds / MINUTE))}`;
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
