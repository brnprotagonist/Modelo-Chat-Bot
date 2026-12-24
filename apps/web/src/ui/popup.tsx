import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Icon, type IconName } from './icons.js';
import './popup.css';

/** Elementos que entram no ciclo de Tab de um pop-up aberto. */
export const popupFocusableSelector = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

type Focusable = { focus: () => void };

/** Duração da saída do pop-up; fica dentro da faixa de 140–220 ms do design. */
export const popupExitMs = 170;

/** Marca a entrada como concluída: trocar de largura não repete a animação. */
export function markPopupEntered(element: HTMLElement) {
  element.dataset.entered = 'true';
}

/** Nomes das animações de entrada (centro e folha de baixo), não as de saída. */
export function isPopupEntranceAnimation(animationName: string): boolean {
  return animationName === 'ui-popup-in' || animationName === 'ui-popup-sheet-in';
}

/** Reabre a porta da animação de entrada para a próxima abertura. */
export function clearPopupEntered(element: HTMLElement) {
  delete element.dataset.entered;
}

/**
 * Próximo elemento do ciclo de Tab. Sem elemento ativo, entra pela borda; nas
 * pontas, volta para o outro lado. Devolve `null` quando não há o que focar.
 */
export function cycleFocus<T extends Focusable>(
  items: T[],
  active: T | null,
  shift: boolean,
): T | null {
  if (items.length === 0) return null;
  const index = active ? items.indexOf(active) : -1;
  if (index === -1) return shift ? items[items.length - 1]! : items[0]!;
  const next = shift ? index - 1 : index + 1;
  if (next < 0) return items[items.length - 1]!;
  if (next >= items.length) return items[0]!;
  return items[next]!;
}

/** Devolve o foco ao abridor do pop-up, se ele ainda estiver na página. */
export function restoreFocus(target: (Focusable & { isConnected?: boolean }) | null) {
  if (!target || target.isConnected === false) return;
  target.focus();
}

/**
 * Última modalidade de entrada: quem abriu o pop-up com toque ou mouse não
 * deve ver anel de foco (o Safari pinta `:focus-visible` em foco programático
 * após toque); quem abriu pelo teclado mantém o anel.
 */
export type InputModality = 'keyboard' | 'pointer' | 'unknown';

let lastModality: InputModality = 'unknown';
let trackingModality = false;

export function noteInputModality(modality: InputModality) {
  lastModality = modality;
}

function ensureInputModalityTracking() {
  if (trackingModality || typeof document === 'undefined') return;
  trackingModality = true;
  document.addEventListener(
    'pointerdown',
    () => {
      lastModality = 'pointer';
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (
        event.key === 'Tab' ||
        event.key === 'Enter' ||
        event.key === ' ' ||
        event.key.startsWith('Arrow')
      ) {
        lastModality = 'keyboard';
      }
    },
    true,
  );
}

ensureInputModalityTracking();

/** Modalidade da última entrada; instala a escuta na primeira leitura. */
export function inputModality(): InputModality {
  ensureInputModalityTracking();
  return lastModality;
}

/**
 * Foco ao abrir: teclado foca o primeiro controle (com anel visível); toque,
 * mouse ou abertura sem entrada focam o próprio painel, sem anel em nenhum
 * controle até a pessoa Tabular ou tocar.
 */
export function focusOnOpen(panel: {
  querySelector: (selector: string) => Focusable | null;
  querySelectorAll?: (selector: string) => ArrayLike<Focusable>;
  focus?: () => void;
}): Focusable | null {
  if (inputModality() === 'keyboard') return focusFirst(panel);
  if (panel.focus) {
    panel.focus();
    return null;
  }
  return focusFirst(panel);
}

/** Foca o elemento marcado com `data-autofocus` ou o primeiro focável do pop-up. */
export function focusFirst(panel: {
  querySelector: (selector: string) => Focusable | null;
  querySelectorAll?: (selector: string) => ArrayLike<Focusable>;
  focus?: () => void;
}): Focusable | null {
  const marked = panel.querySelector('[data-autofocus]');
  if (marked) {
    marked.focus();
    return marked;
  }
  const all = panel.querySelectorAll?.(popupFocusableSelector) ?? [];
  const first = all[0];
  if (first) {
    first.focus();
    return first;
  }
  panel.focus?.();
  return null;
}

/** Focáveis visíveis de um painel aberto, na ordem do documento. */
export function focusableItems(element: HTMLElement): HTMLElement[] {
  return Array.from(element.querySelectorAll<HTMLElement>(popupFocusableSelector)).filter(
    (candidate) => candidate.getClientRects().length > 0,
  );
}

export type PopupProps = {
  title: string;
  /** Linha curta abaixo do título. */
  description?: string;
  /** Símbolo no selo do cabeçalho. */
  icon?: IconName;
  /** `wide` para formulários longos; o padrão serve a listas e avisos. */
  size?: 'default' | 'wide';
  /** Sem a prop, o pop-up nasce aberto. */
  open?: boolean;
  onClose: () => void;
  /** Rótulo do botão de fechar; "Fechar painel" é o padrão do painel. */
  closeLabel?: string;
  /** Rodapé fixo: a ação principal e o cancelar. */
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
};

/**
 * Pop-up do design system: surge no centro (no celular, sobe da base), prende o
 * foco, fecha com Esc ou clique no fundo e devolve o foco ao abridor.
 */
export function Popup({
  title,
  description,
  icon,
  size = 'default',
  open = true,
  onClose,
  closeLabel = 'Fechar painel',
  footer,
  className,
  children,
}: PopupProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const element = dialog.current;
    if (!element || !open) return;
    delete element.dataset.closing;
    clearPopupEntered(element);
    if (!element.open) {
      returnTo.current = document.activeElement as HTMLElement | null;
      element.showModal();
    }
    const frame = requestAnimationFrame(() => {
      if (element.open) focusOnOpen(element);
    });
    const onEnterEnd = (event: AnimationEvent) => {
      if (event.target === element && isPopupEntranceAnimation(event.animationName))
        markPopupEntered(element);
    };
    element.addEventListener('animationend', onEnterEnd);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener('animationend', onEnterEnd);
    };
  }, [open]);

  // A saída também anima: fecha só depois de tocar o keyframe de saída.
  useEffect(() => {
    const element = dialog.current;
    if (!element || open || !element.open) return;
    element.dataset.closing = 'true';
    const timer = window.setTimeout(() => {
      delete element.dataset.closing;
      if (element.open) element.close();
      const previous = returnTo.current;
      returnTo.current = null;
      restoreFocus(previous);
    }, popupExitMs);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Desmontar sem passar por `open=false` ainda fecha o diálogo e devolve o foco.
  useEffect(() => {
    const element = dialog.current;
    return () => {
      if (element?.open) element.close();
      const previous = returnTo.current;
      returnTo.current = null;
      restoreFocus(previous);
    };
  }, []);

  function keepFocusInside(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return;
    // O Tab de um pop-up aberto por cima deste já foi tratado lá.
    if ((event.target as HTMLElement).closest('dialog') !== event.currentTarget) return;
    const items = focusableItems(event.currentTarget);
    const next = cycleFocus(items, document.activeElement as HTMLElement | null, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  return (
    <dialog
      ref={dialog as RefObject<HTMLDialogElement>}
      className={['ui-popup', size === 'wide' ? 'ui-popup-wide' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        // No React o cancel sobe: o Esc de um pop-up aberto por cima não fecha este.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close.current();
      }}
      onKeyDown={keepFocusInside}
    >
      <div className="ui-popup-sheet">
        <header className="ui-popup-head">
          {icon ? (
            <span className="ui-popup-badge">
              <Icon name={icon} />
            </span>
          ) : null}
          <div className="ui-popup-copy">
            <h2 id={titleId}>{title}</h2>
            {description ? <p id={descriptionId}>{description}</p> : null}
          </div>
          <button
            type="button"
            className="ui-popup-close"
            aria-label={closeLabel}
            onClick={() => close.current()}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="ui-popup-content">{children}</div>
        {footer ? <footer className="ui-popup-footer">{footer}</footer> : null}
      </div>
    </dialog>
  );
}

/** Bloco do pop-up, com título curto e símbolo opcionais. */
export function PopupSection({
  title,
  icon,
  children,
}: {
  title?: string;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <section className="ui-popup-section" aria-label={title}>
      {title ? (
        <h3 className="ui-popup-section-title">
          {icon ? <Icon name={icon} /> : null}
          {title}
        </h3>
      ) : null}
      {children}
    </section>
  );
}
