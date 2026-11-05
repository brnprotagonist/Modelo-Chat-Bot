import { useEffect, useId, useRef, type ReactNode } from 'react';

export function AssistantIcon({ name }: { name: 'send' | 'mic' | 'attach' | 'bot' | 'close' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {name === 'send' ? <path d="m5 4 15 8-15 8 3-8-3-8Zm3 8h12" /> : null}
      {name === 'mic' ? (
        <>
          <rect x="9" y="3" width="6" height="12" rx="3" />
          <path d="M6 10v2a6 6 0 0 0 12 0v-2M12 18v3m-4 0h8" />
        </>
      ) : null}
      {name === 'attach' ? (
        <path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9m-6 12 8-8" />
      ) : null}
      {name === 'bot' ? (
        <>
          <rect x="4" y="7" width="16" height="13" rx="4" />
          <path d="M12 3v4M8 13h1m6 0h1m-7 4h6M1 12v4m22-4v4" />
        </>
      ) : null}
      {name === 'close' ? <path d="m6 6 12 12M18 6 6 18" /> : null}
    </svg>
  );
}

export function AssistantPanel(props: {
  title: string;
  open?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const element = dialog.current!;
    if (props.open === false) {
      if (element.open) element.close();
      return;
    }
    const previous = document.activeElement as HTMLElement | null;
    element.showModal();
    return () => {
      element.close();
      previous?.focus();
    };
  }, [props.open]);
  useEffect(() => {
    if (dialog.current?.open) closeButton.current?.focus();
  }, [props.title]);
  return (
    <dialog
      ref={dialog}
      className="assistant-panel"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        close.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close.current();
      }}
    >
      <div className="assistant-panel-sheet">
        <header>
          <h2 id={titleId}>{props.title}</h2>
          <button
            type="button"
            ref={closeButton}
            className="secondary assistant-icon-button"
            aria-label="Fechar painel"
            onClick={props.onClose}
            autoFocus
          >
            <AssistantIcon name="close" />
          </button>
        </header>
        <div className="assistant-panel-content">{props.children}</div>
      </div>
    </dialog>
  );
}
