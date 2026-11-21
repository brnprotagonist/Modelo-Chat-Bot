import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ConnectionFailureList,
  connectionFailureParamLines,
  connectionFailureReasonLabel,
  connectionFailureUnknownReason,
  formatConnectionFailureDate,
  type PlatformConnectionFailure,
} from '../src/platform-connection-failures.js';

function failure(overrides: Partial<PlatformConnectionFailure> = {}): PlatformConnectionFailure {
  return {
    id: 'failure-1',
    tenantId: '60606060-6060-4060-8060-606060606060',
    companyName: 'Empresa Exemplo',
    createdAt: '2026-11-20T18:42:00.000Z',
    reason: 'portfolio_limit',
    params: { error_subcode: '1690114' },
    ...overrides,
  };
}

function markup(failures: PlatformConnectionFailure[]) {
  return renderToStaticMarkup(createElement(ConnectionFailureList, { failures }));
}

describe('motivo da falha de conexão', () => {
  it('traduz os três motivos reconhecidos pelo servidor', () => {
    expect(connectionFailureReasonLabel('portfolio_limit')).toBe('Limite de portfólios na Meta');
    expect(connectionFailureReasonLabel('number_registered')).toBe(
      'Número ligado a outra API ou provedor',
    );
    expect(connectionFailureReasonLabel('restricted_account')).toBe('Conta ou portfólio restrito');
  });

  it('mostra "Não informado" quando o servidor não reconheceu o motivo', () => {
    expect(connectionFailureReasonLabel(null)).toBe(connectionFailureUnknownReason);
    expect(connectionFailureReasonLabel('motivo_novo')).toBe(connectionFailureUnknownReason);
    expect(connectionFailureUnknownReason).toBe('Não informado');
  });
});

describe('data da falha de conexão', () => {
  it('mostra dia, mês, ano, hora e minuto no formato do painel', () => {
    expect(formatConnectionFailureDate('2026-11-20T18:42:00.000Z')).toMatch(
      /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/,
    );
  });

  it('não inventa data quando o valor não é uma data', () => {
    expect(formatConnectionFailureDate('ontem')).toBe('Data não informada');
  });
});

describe('parâmetros da falha de conexão', () => {
  it('lista chave e valor em ordem estável', () => {
    expect(
      connectionFailureParamLines({ error_message: 'Limite', error_subcode: '1690114' }),
    ).toEqual(['error_message: Limite', 'error_subcode: 1690114']);
    expect(connectionFailureParamLines({})).toEqual([]);
  });
});

describe('lista de conexões com falha', () => {
  it('mostra empresa, quando e motivo, com os parâmetros recolhidos', () => {
    const html = markup([failure()]);

    expect(html).toContain('Empresa Exemplo');
    expect(html).toContain('Limite de portfólios na Meta');
    expect(html).toMatch(/\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
    expect(html).toContain('<details>');
    expect(html).toContain('Ver parâmetros');
    expect(html).toContain('error_subcode: 1690114');
  });

  it('escreve os parâmetros como texto, nunca como HTML', () => {
    const html = markup([failure({ params: { error_message: '<img src=x onerror="alert(1)">' } })]);

    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).not.toContain('<img');
  });

  it('mostra "Não informado" quando não há motivo e avisa quando não há parâmetros', () => {
    const html = markup([failure({ reason: null, params: {} })]);

    expect(html).toContain('Não informado');
    expect(html).toContain('Nenhum parâmetro recebido.');
  });

  it('sem falhas, mostra o estado vazio', () => {
    expect(markup([])).toContain('Nenhuma falha de conexão registrada.');
  });
});
