import type { ReactNode } from 'react';

type BadgeTone = 'neutral' | 'brand' | 'success' | 'info' | 'warning' | 'danger';

type BadgeProps = {
  /** Cores de estado do painel; `neutral` para o resto. */
  tone?: BadgeTone;
  children: ReactNode;
};

/** Etiqueta curta de estado, como a Etapa de um contato. */
export function Badge({ tone = 'neutral', children }: BadgeProps) {
  return (
    <span className="ui-badge" data-tone={tone} data-testid="ui-badge">
      {children}
    </span>
  );
}
