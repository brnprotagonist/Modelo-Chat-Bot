import { useId, type ReactNode } from 'react';

export type FieldControlProps = {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': boolean | undefined;
  className: string;
};

type FieldProps = {
  label: string;
  /** Dica curta abaixo do campo. */
  hint?: string;
  /** Exemplo real, só onde a pessoa decide algo. */
  example?: string;
  /** Erro do campo; substitui a dica como mensagem. */
  error?: string;
  /** Campos de dado simples não são opcionais por decisão de produto. */
  optional?: boolean;
  /** Id estável; sem ele o campo gera um. */
  id?: string;
  /** Recebe id e atributos de acessibilidade já ligados ao rótulo, dica e erro. */
  control: (props: FieldControlProps) => ReactNode;
};

/** Campo de formulário: rótulo, dica, exemplo opcional e erro. */
export function Field({ label, hint, example, error, optional, id, control }: FieldProps) {
  const generated = useId();
  const fieldId = id ?? `field-${generated}`;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className="ui-field" data-invalid={error ? 'true' : undefined} data-testid="ui-field">
      <label className="ui-field-label" htmlFor={fieldId}>
        {label}
        {optional ? <span className="ui-field-optional"> (opcional)</span> : null}
      </label>
      {control({
        id: fieldId,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        className: 'ui-field-control',
      })}
      {error ? (
        <p className="ui-field-error" id={errorId} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="ui-field-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {example ? (
        <div className="ui-field-example">
          <span className="ui-field-example-label">Exemplo</span>
          <p className="ui-field-example-text">{example}</p>
        </div>
      ) : null}
    </div>
  );
}
