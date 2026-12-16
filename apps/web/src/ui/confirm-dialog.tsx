import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  cycleFocus,
  focusOnOpen,
  popupFocusableSelector,
  popupExitMs,
  restoreFocus,
} from './popup.js';
import './confirm-dialog.css';

export type ConfirmTone = 'default' | 'danger';

export type ConfirmOptions = {
  title: string;
  /** Uma ou duas frases curtas. */
  text?: string;
  /** Rótulo da ação principal; o padrão é "Confirmar". */
  confirmLabel?: string;
  /** Rótulo do botão de saída; o padrão é "Cancelar". */
  cancelLabel?: string;
  /** `danger` pinta a ação principal como destrutiva. */
  tone?: ConfirmTone;
};

export type ConfirmRunState =
  | { status: 'idle'; message: '' }
  | { status: 'pending'; message: '' }
  | { status: 'error'; message: string };

const idle: ConfirmRunState = { status: 'idle', message: '' };

/** Mensagem curta para a linha de erro da confirmação. */
export function confirmErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return 'Não foi possível concluir. Tente de novo.';
}

/**
 * Roda a ação confirmada, avisando o estado: `pending` enquanto espera e
 * `error` com a mensagem quando ela rejeita. Devolve se a ação concluiu.
 */
export async function runConfirmedAction(
  action: () => void | Promise<void>,
  onChange: (state: ConfirmRunState) => void = () => {},
): Promise<boolean> {
  onChange({ status: 'pending', message: '' });
  try {
    await action();
    onChange(idle);
    return true;
  } catch (error) {
    onChange({ status: 'error', message: confirmErrorMessage(error) });
    return false;
  }
}

type ConfirmBoxProps = ConfirmOptions & {
  pending?: boolean;
  error?: string;
  /** Id do título, para o `<dialog>` apontar o `aria-labelledby`. */
  titleId?: string;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Caixa pequena no centro. Presentacional: recebe o estado de espera e o erro
 * já prontos para que o mesmo visual sirva ao diálogo e ao hook.
 */
export function ConfirmBox({
  title,
  text,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  tone = 'default',
  pending = false,
  error,
  titleId: providedTitleId,
  onConfirm,
  onCancel,
}: ConfirmBoxProps) {
  const generatedTitleId = useId();
  const titleId = providedTitleId ?? generatedTitleId;
  const textId = useId();
  return (
    <div className="ui-confirm-box" role="document">
      <h2 id={titleId} className="ui-confirm-title">
        {title}
      </h2>
      {text ? (
        <p id={textId} className="ui-confirm-text">
          {text}
        </p>
      ) : null}
      {error ? (
        <div className="ui-confirm-error" role="alert">
          <p>{error}</p>
          <button type="button" className="ui-confirm-retry" disabled={pending} onClick={onConfirm}>
            Tentar de novo
          </button>
        </div>
      ) : null}
      <div className="ui-confirm-actions">
        <button
          type="button"
          className="ui-confirm-primary"
          data-tone={tone}
          data-autofocus
          disabled={pending}
          aria-busy={pending ? true : undefined}
          onClick={onConfirm}
        >
          {pending ? (
            <>
              <span className="ui-confirm-spinner" aria-hidden="true" />
              Aguarde…
            </>
          ) : (
            confirmLabel
          )}
        </button>
        <button type="button" className="ui-confirm-cancel" disabled={pending} onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </div>
  );
}

export type ConfirmDialogProps = ConfirmOptions & {
  /** Sem a prop, a caixa nasce aberta. */
  open?: boolean;
  /**
   * Ação confirmada. Se devolver uma promessa, a caixa mostra a espera e o
   * erro; ao concluir, chama `onClose`.
   */
  onConfirm: () => void | Promise<void>;
  /** Esc, "Cancelar" e clique no fundo fecham; também é chamado após sucesso. */
  onClose: () => void;
};

/**
 * Confirmação do design system: caixa centrada com título curto, ação
 * principal (opcionalmente destrutiva) e "Cancelar". Esc cancela, o foco
 * começa na ação principal e volta ao abridor.
 */
export function ConfirmDialog({ open = true, onConfirm, onClose, ...options }: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const [run, setRun] = useState<ConfirmRunState>(idle);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element || !open) return;
    delete element.dataset.closing;
    setRun(idle);
    if (!element.open) {
      returnTo.current = document.activeElement as HTMLElement | null;
      element.showModal();
    }
    const frame = requestAnimationFrame(() => {
      if (element.open) focusOnOpen(element);
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Fecha depois da animação de saída, devolvendo o foco ao abridor.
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
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(popupFocusableSelector),
    ).filter((candidate) => candidate.getClientRects().length > 0);
    const next = cycleFocus(items, document.activeElement as HTMLElement | null, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  async function confirm() {
    if (run.status === 'pending') return;
    const done = await runConfirmedAction(onConfirm, setRun);
    if (done) closeRef.current();
  }

  return (
    <dialog
      ref={dialog}
      className="ui-confirm-dialog"
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (run.status !== 'pending') closeRef.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && run.status !== 'pending') closeRef.current();
      }}
      onKeyDown={keepFocusInside}
    >
      <ConfirmBox
        {...options}
        titleId={titleId}
        pending={run.status === 'pending'}
        {...(run.status === 'error' ? { error: run.message } : {})}
        onConfirm={() => void confirm()}
        onCancel={() => {
          if (run.status !== 'pending') closeRef.current();
        }}
      />
    </dialog>
  );
}

type ConfirmRequest = { id: number; options: ConfirmOptions; resolve: (accepted: boolean) => void };

let root: Root | null = null;
let container: HTMLElement | null = null;
let active: ConfirmRequest | null = null;
let lastOptions: ConfirmOptions = { title: '' };
let nextId = 1;
const queue: ConfirmRequest[] = [];

function settle(accepted: boolean) {
  const current = active;
  active = queue.shift() ?? null;
  if (active) lastOptions = active.options;
  current?.resolve(accepted);
  renderHost();
}

function renderHost() {
  if (!root) return;
  const current = active;
  const options = current?.options ?? lastOptions;
  root.render(
    <ConfirmDialog
      key={current?.id ?? 'closed'}
      open={Boolean(current)}
      {...options}
      onConfirm={() => {
        if (active === current) settle(true);
      }}
      onClose={() => {
        if (active === current) settle(false);
      }}
    />,
  );
}

function ensureHost() {
  if (root || typeof document === 'undefined') return;
  container = document.createElement('div');
  container.dataset.confirmHost = 'true';
  document.body.appendChild(container);
  root = createRoot(container);
}

/**
 * Confirmação simples de sim/não em qualquer componente. A promessa resolve
 * `true` quando a pessoa confirma e `false` quando cancela ou fecha.
 */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    queue.push({ id: nextId++, options, resolve });
    if (!active) {
      active = queue.shift()!;
      lastOptions = active.options;
    }
    ensureHost();
    renderHost();
  });
}

/** Atalho de React para `confirm`, sem estado local nem provider. */
export function useConfirm() {
  return confirm;
}
