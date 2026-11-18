type ToastTone = 'info' | 'success' | 'danger';

type ToastProps = {
  /** Texto curto; o resultado de uma ação, não um erro de página. */
  message: string;
  tone?: ToastTone;
  /** Liga a animação de entrada; `false` esconde sem desmontar. */
  visible?: boolean;
};

/** Aviso temporário no rodapé da tela. Sem interação e sem fechar sozinho aqui. */
export function Toast({ message, tone = 'info', visible = true }: ToastProps) {
  return (
    <div
      className="ui-toast"
      data-tone={tone}
      data-visible={visible ? 'true' : 'false'}
      data-testid="ui-toast"
      role="status"
      aria-live="polite"
    >
      {message}
    </div>
  );
}
