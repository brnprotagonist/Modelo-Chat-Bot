import type { ReactNode } from 'react';

type BadgeTone = 'neutral' | 'brand' | 'success' | 'info' | 'warning' | 'danger';

/** Etapas do funil; cada uma tem cor própria em `[data-stage]` (ui.css). */
export type StageTone =
  | 'novo'
  | 'atendimento'
  | 'aguard-orcamento'
  | 'orcamento-enviado'
  | 'aguard-pagamento'
  | 'comprovante'
  | 'comprou'
  | 'sem-interesse';

type BadgeProps = {
  /** Cores de estado do painel; `neutral` para o resto. */
  tone?: BadgeTone;
  /** Etapa do funil. A cor acompanha o nome escrito, nunca o substitui. */
  stage?: StageTone;
  children: ReactNode;
};

/** Etiqueta curta de estado, como a Etapa de um contato. */
export function Badge({ tone = 'neutral', stage, children }: BadgeProps) {
  return (
    <span className="ui-badge" data-tone={tone} data-stage={stage} data-testid="ui-badge">
      {children}
    </span>
  );
}
