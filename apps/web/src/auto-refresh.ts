/** Painel visível atualiza no máximo a cada 15 minutos, sem polling curto. */
export const PANEL_AUTO_REFRESH_MS = 15 * 60 * 1_000;

export type AutoRefresh = {
  restart: () => void;
  stop: () => void;
};

/**
 * Agenda a próxima atualização para 15 minutos depois que a anterior termina.
 * Abrir/trocar telas, mutações e o refresh explícito continuam chamando a
 * atualização diretamente; não há gatilho por mouse, teclado ou atividade.
 */
export function startAutoRefresh(
  run: () => void | Promise<void>,
  intervalMs = PANEL_AUTO_REFRESH_MS,
): AutoRefresh {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const schedule = () => {
    if (stopped) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void Promise.resolve()
        .then(run)
        .catch(() => {})
        .finally(schedule);
    }, intervalMs);
  };

  schedule();
  return {
    restart: schedule,
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
