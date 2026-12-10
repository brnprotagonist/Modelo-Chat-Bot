import type { ButtonHTMLAttributes } from 'react';

/**
 * Variantes do design aprovado (export 10/12/2026):
 * - `primary` é a ação principal e usa o roxo da marca;
 * - `success` é o verde e fica só para confirmação/estado, nunca para a ação
 *   principal (por exemplo, nada além de **Confirmar pagamento** no fluxo de
 *   pagamento);
 * - `danger` é a ação destrutiva suave e `danger-ghost` a destrutiva discreta.
 */
type ButtonVariant =
  'default' | 'primary' | 'soft' | 'ghost' | 'danger' | 'danger-ghost' | 'success';
type ButtonSize = 'md' | 'sm' | 'lg';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

/** Botão base do painel: uma ação por tela em `primary`. */
export function Button({
  variant = 'default',
  size = 'md',
  type = 'button',
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      data-variant={variant}
      data-size={size}
      className={className ? `ui-button ${className}` : 'ui-button'}
    />
  );
}
