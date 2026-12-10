/**
 * Painel visível atualiza de hora em hora; com a aba escondida não há request
 * nenhum. Cada request mantém a compute do Neon acordada por 5 minutos.
 */
export const PANEL_AUTO_REFRESH_MS = 60 * 60 * 1_000;

export type AutoRefreshVisibility = {
  isVisible: () => boolean;
  subscribe: (listener: () => void) => () => void;
};

export type AutoRefresh = {
  restart: () => void;
  stop: () => void;
};

const browserVisibility: AutoRefreshVisibility = {
  isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  subscribe: (listener) => {
    if (typeof document === 'undefined') return () => {};
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
};

/**
 * Agenda a próxima atualização para 60 minutos depois da última (ou depois de
 * `restart`, usado pelas mutações do próprio painel). A aba escondida pausa o
 * timer e, ao voltar a ficar visível, atualiza na hora se o intervalo já passou.
 * Não há gatilho por mouse, teclado ou atividade.
 */
export function startAutoRefresh(
  run: () => void | Promise<void>,
  intervalMs = PANEL_AUTO_REFRESH_MS,
  visibility: AutoRefreshVisibility = browserVisibility,
  /** Quando quem chama já atualiza ao voltar a ficar visível, não repita a corrida aqui. */
  catchUpOnVisible = true,
): AutoRefresh {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let lastRefreshAt = Date.now();
  let unsubscribe: (() => void) | null = null;

  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const schedule = () => {
    clear();
    if (stopped || !visibility.isVisible()) return;
    const remaining = Math.max(0, intervalMs - (Date.now() - lastRefreshAt));
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      if (!visibility.isVisible()) return;
      void Promise.resolve()
        .then(run)
        .catch(() => {})
        .finally(() => {
          lastRefreshAt = Date.now();
          schedule();
        });
    }, remaining);
  };

  const onVisibilityChange = () => {
    if (stopped) return;
    if (!visibility.isVisible()) {
      clear();
      return;
    }
    if (Date.now() - lastRefreshAt >= intervalMs && catchUpOnVisible) {
      clear();
      void Promise.resolve()
        .then(run)
        .catch(() => {})
        .finally(() => {
          lastRefreshAt = Date.now();
          schedule();
        });
      return;
    }
    schedule();
  };

  lastRefreshAt = Date.now();
  unsubscribe = visibility.subscribe(onVisibilityChange);
  schedule();
  return {
    restart() {
      lastRefreshAt = Date.now();
      schedule();
    },
    stop() {
      stopped = true;
      clear();
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
