import { Button } from './button';

type ErrorStateProps = {
  title?: string;
  description?: string;
  /** Reexecuta o carregamento que falhou. */
  onRetry: () => void;
  retryLabel?: string;
};

/** Erro honesto com "Tentar de novo". Nunca mostra stack nem ID interno. */
export function ErrorState({
  title = 'Não foi possível carregar',
  description = 'Tente de novo. Se continuar, recarregue a página.',
  onRetry,
  retryLabel = 'Tentar de novo',
}: ErrorStateProps) {
  return (
    <div
      className="ui-state-card"
      data-tone="error"
      data-testid="ui-error-state"
      role="alert"
      aria-live="polite"
    >
      <span className="ui-state-icon" aria-hidden="true">
        !
      </span>
      <h2 className="ui-state-title">{title}</h2>
      <p className="ui-state-description">{description}</p>
      <div className="ui-state-actions">
        <Button variant="primary" onClick={onRetry}>
          {retryLabel}
        </Button>
      </div>
    </div>
  );
}
