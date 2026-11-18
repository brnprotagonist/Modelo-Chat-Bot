import type { ReactNode } from 'react';

type EmptyStateProps = {
  title: string;
  description?: string;
  /** Ação principal, normalmente um `Button`. */
  action?: ReactNode;
  /** Símbolo curto; não é imagem. */
  symbol?: string;
};

/** Vazio que ensina: diz o que falta e qual é o próximo passo. */
export function EmptyState({ title, description, action, symbol = '·' }: EmptyStateProps) {
  return (
    <div className="ui-state-card" data-testid="ui-empty-state">
      <span className="ui-state-icon" aria-hidden="true">
        {symbol}
      </span>
      <h2 className="ui-state-title">{title}</h2>
      {description ? <p className="ui-state-description">{description}</p> : null}
      {action ? <div className="ui-state-actions">{action}</div> : null}
    </div>
  );
}
