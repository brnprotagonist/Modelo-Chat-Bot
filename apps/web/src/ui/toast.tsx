type ToastTone = 'info' | 'success' | 'danger';

type ToastProps = {
  /** Texto curto; o resultado de uma ação, não um erro de página. */
  message: string;
  /** `danger` é a única variação anunciada de imediato (assertiva). */
  tone?: ToastTone;
  /** Liga a animação de entrada; `false` esconde sem desmontar. */
  visible?: boolean;
};

/**
 * Aviso temporário no rodapé da tela. Sem interação e sem fechar sozinho aqui.
 * O leitor de tela anuncia em voz educada, menos no erro, que é assertivo.
 */
export function Toast({ message, tone = 'info', visible = true }: ToastProps) {
  const urgent = tone === 'danger';
  return (
    <div
      className="ui-toast"
      data-tone={tone}
      data-visible={visible ? 'true' : 'false'}
      data-testid="ui-toast"
      role={urgent ? 'alert' : 'status'}
      aria-live={urgent ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      {message}
    </div>
  );
}
