import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons';

type EmptyStateProps = {
  title: string;
  description?: string;
  /** Ação principal, normalmente um `Button`. */
  action?: ReactNode;
  /** Ícone do catálogo do painel; é o padrão de todo estado vazio. */
  icon?: IconName;
  /** Texto curto no lugar do ícone, só para estados que pedem outra leitura. */
  symbol?: string;
  /** Dentro de um cartão já existente, some a moldura: nada de card em card. */
  flat?: boolean;
};

/** Vazio que ensina: diz o que falta e qual é o próximo passo. */
export function EmptyState({
  title,
  description,
  action,
  icon = 'sparkles',
  symbol,
  flat = false,
}: EmptyStateProps) {
  return (
    <div className="ui-state-card" data-testid="ui-empty-state" data-flat={flat ? true : undefined}>
      <span className="ui-state-icon" aria-hidden="true">
        {symbol ?? <Icon name={icon} />}
      </span>
      <h2 className="ui-state-title">{title}</h2>
      {description ? <p className="ui-state-description">{description}</p> : null}
      {action ? <div className="ui-state-actions">{action}</div> : null}
    </div>
  );
}
