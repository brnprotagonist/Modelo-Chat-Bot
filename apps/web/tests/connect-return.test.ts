import { describe, expect, it } from 'vitest';
import {
  connectionFailureErrors,
  connectionFailureParams,
  orderConnectionFailureErrors,
  reportsConnectionFailure,
} from '../src/connect-return.js';

describe('volta com falha do WhatsApp', () => {
  it('explica os três erros comuns da Meta, um por linha', () => {
    expect(connectionFailureErrors.map((error) => error.title)).toEqual([
      'Limite de portfólios na Meta',
      'Número ligado a outra API ou provedor',
      'Conta ou portfólio restrito',
    ]);
    expect(connectionFailureErrors.map((error) => error.solution)).toEqual([
      'Volte e selecione o portfólio empresarial que você já tem, em vez de criar outro.',
      'Desconecte o número lá antes de tentar de novo.',
      'Use outro portfólio ou resolva a restrição na Meta.',
    ]);
  });

  it('coloca o motivo reconhecido primeiro e só ele como provável', () => {
    const ordered = orderConnectionFailureErrors('portfolio_limit');
    expect(ordered[0]!.reason).toBe('portfolio_limit');
    expect(ordered[0]!.probable).toBe(true);
    expect(ordered.filter((error) => error.probable)).toHaveLength(1);
    expect(ordered).toHaveLength(3);
  });

  it('destaca outro motivo reconhecido e mantém os demais na ordem', () => {
    const ordered = orderConnectionFailureErrors('restricted_account');
    expect(ordered[0]!.reason).toBe('restricted_account');
    expect(ordered[1]!.reason).toBe('portfolio_limit');
    expect(ordered[2]!.reason).toBe('number_registered');
  });

  it('sem motivo reconhecido não destaca nada', () => {
    const ordered = orderConnectionFailureErrors(null);
    expect(ordered.every((error) => !error.probable)).toBe(true);
    expect(ordered[0]!.reason).toBe('portfolio_limit');
  });

  it('a volta declara falha mesmo se o WhatsApp já constava conectado', () => {
    expect(reportsConnectionFailure('?status=failure&error_code=1690114')).toBe(true);
    expect(reportsConnectionFailure('?status=success')).toBe(false);
    expect(reportsConnectionFailure('')).toBe(false);
  });

  it('manda todos os parâmetros da URL como texto', () => {
    expect(
      connectionFailureParams('?status=failure&error_code=1690114&error_message=Limite'),
    ).toEqual({ status: 'failure', error_code: '1690114', error_message: 'Limite' });
    expect(connectionFailureParams('')).toEqual({});
  });
});
