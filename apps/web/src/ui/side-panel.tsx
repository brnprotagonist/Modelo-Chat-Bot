import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import './side-panel.css';

/** Elementos que entram no ciclo de Tab de um painel aberto. */
export const sidePanelFocusableSelector = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

type Focusable = { focus: () => void };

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

/** Devolve o foco ao abridor do painel, se ele ainda estiver na página. */
export function restoreFocus(target: (Focusable & { isConnected?: boolean }) | null) {
  if (!target || target.isConnected === false) return;
  target.focus();
}

/** Foca o elemento marcado com `data-autofocus` ou o primeiro focável do painel. */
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
  const all = panel.querySelectorAll?.(sidePanelFocusableSelector) ?? [];
  const first = all[0];
  if (first) {
    first.focus();
    return first;
  }
  panel.focus?.();
  return null;
}

function focusableItems(element: HTMLElement): HTMLElement[] {
  return Array.from(element.querySelectorAll<HTMLElement>(sidePanelFocusableSelector)).filter(
    (candidate) => candidate.getClientRects().length > 0,
  );
}

export type SidePanelProps = {
  title: string;
  /** Linha curta abaixo do título. */
  description?: string;
  /** Sem a prop, o painel nasce aberto. */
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
 * Painel lateral de edição do design system: desliza da direita, prende o foco,
 * fecha com Esc ou clique no fundo e devolve o foco ao abridor.
 */
export function SidePanel({
  title,
  description,
  open = true,
  onClose,
  closeLabel = 'Fechar painel',
  footer,
  className,
  children,
}: SidePanelProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!open) {
      if (element.open) element.close();
      return;
    }
    returnTo.current = document.activeElement as HTMLElement | null;
    element.showModal();
    const frame = requestAnimationFrame(() => {
      if (element.open) focusFirst(element);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (element.open) element.close();
      const previous = returnTo.current;
      returnTo.current = null;
      restoreFocus(previous);
    };
  }, [open]);

  function keepFocusInside(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return;
    const items = focusableItems(event.currentTarget);
    const next = cycleFocus(items, document.activeElement as HTMLElement | null, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  return (
    <dialog
      ref={dialog as RefObject<HTMLDialogElement>}
      className={className ? `ui-side-panel ${className}` : 'ui-side-panel'}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        close.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close.current();
      }}
      onKeyDown={keepFocusInside}
    >
      <div className="ui-side-panel-sheet">
        <header className="ui-side-panel-head">
          <div className="ui-side-panel-copy">
            <h2 id={titleId}>{title}</h2>
            {description ? <p id={descriptionId}>{description}</p> : null}
          </div>
          <button
            ref={closeButton}
            type="button"
            className="ui-side-panel-close"
            aria-label={closeLabel}
            onClick={() => close.current()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        <div className="ui-side-panel-content">{children}</div>
        {footer ? <footer className="ui-side-panel-footer">{footer}</footer> : null}
      </div>
    </dialog>
  );
}

/** Seção com respiro dentro do painel lateral, com título curto opcional. */
export function SidePanelSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="ui-side-panel-section" aria-label={title}>
      {title ? <h3 className="ui-side-panel-section-title">{title}</h3> : null}
      {children}
    </section>
  );
}
