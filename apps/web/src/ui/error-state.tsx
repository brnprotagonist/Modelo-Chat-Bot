import { Button } from './button';

type ErrorStateProps = {
  title?: string;
  description?: string;
  /** Reexecuta o carregamento que falhou. */
  onRetry: () => void;
  retryLabel?: string;
  /** Dentro de um cartão já existente, some a moldura: nada de card em card. */
  flat?: boolean;
};

/** Erro honesto com "Tentar de novo". Nunca mostra stack nem ID interno. */
export function ErrorState({
  title = 'Não foi possível carregar',
  description = 'Tente de novo. Se continuar, recarregue a página.',
  onRetry,
  retryLabel = 'Tentar de novo',
  flat = false,
}: ErrorStateProps) {
  return (
    <div
      className="ui-state-card"
      data-tone="error"
      data-testid="ui-error-state"
      data-flat={flat ? true : undefined}
      role="alert"
      aria-live="assertive"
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
