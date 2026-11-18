import type { ReactNode } from 'react';

type PageProps = {
  title: string;
  description?: string;
  actions?: ReactNode;
  children?: ReactNode;
};

/**
 * Cabeçalho e conteúdo da página. Largura total, sem cartão em volta:
 * o conteúdo herda a largura da área principal do painel.
 */
export function Page({ title, description, actions, children }: PageProps) {
  return (
    <div className="ui-page" data-testid="ui-page">
      <header className="ui-page-head">
        <div className="ui-page-copy">
          <h1 className="ui-page-title">{title}</h1>
          {description ? <p className="ui-page-description">{description}</p> : null}
        </div>
        {actions ? <div className="ui-page-actions">{actions}</div> : null}
      </header>
      <div className="ui-page-content">{children}</div>
    </div>
  );
}
