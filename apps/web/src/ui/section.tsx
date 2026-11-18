import type { ReactNode } from 'react';

type SectionProps = {
  title: string;
  /** Texto curto ao lado do título, como "3 pendências". */
  meta?: string;
  /** Ação à direita, como o link "Ver todas". */
  action?: ReactNode;
  children?: ReactNode;
};

/** Bloco de conteúdo com título. Sem borda e sem cartão dentro de cartão. */
export function Section({ title, meta, action, children }: SectionProps) {
  return (
    <section className="ui-section" aria-label={title} data-testid="ui-section">
      <div className="ui-section-head">
        <h2 className="ui-section-title">{title}</h2>
        {meta ? <span className="ui-section-meta">{meta}</span> : null}
        {action}
      </div>
      {children}
    </section>
  );
}
