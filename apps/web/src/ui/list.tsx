import type { ReactNode } from 'react';

type ListProps = {
  /** Nome acessível da lista. */
  label: string;
  children: ReactNode;
};

/** Lista densa de linhas, como a fila de pendências do Hoje. */
export function List({ label, children }: ListProps) {
  return (
    <ul className="ui-list" aria-label={label} data-testid="ui-list">
      {children}
    </ul>
  );
}

type ListRowProps = {
  title: string;
  description?: string;
  /** Conteúdo à direita, como o horário. */
  trailing?: ReactNode;
  /** Ícone ou iniciais à esquerda. */
  leading?: ReactNode;
  /** Torna a linha clicável. Sem `onClick`, a linha é só leitura. */
  onClick?: () => void;
  /** Nome acessível do botão quando a linha é clicável. */
  actionLabel?: string;
};

/** Linha densa de 64 px. */
export function ListRow({
  title,
  description,
  trailing,
  leading,
  onClick,
  actionLabel,
}: ListRowProps) {
  const content = (
    <>
      {leading ? <span className="ui-list-leading">{leading}</span> : null}
      <span className="ui-list-main">
        <span className="ui-list-title">{title}</span>
        {description ? <span className="ui-list-description">{description}</span> : null}
      </span>
      {trailing ? <span className="ui-list-trailing">{trailing}</span> : null}
    </>
  );

  return (
    <li className="ui-list-item" data-testid="ui-list-row">
      {onClick ? (
        <button className="ui-list-row" type="button" onClick={onClick} aria-label={actionLabel}>
          {content}
        </button>
      ) : (
        <div className="ui-list-row">{content}</div>
      )}
    </li>
  );
}
