import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const apiFetchMock = vi.hoisted(() => vi.fn());
vi.mock('../src/api.js', () => ({
  apiFetch: apiFetchMock,
  getSessionGeneration: () => 0,
}));

import { AiUsageCardView, aiUsagePeriodLabel, type AiUsageData } from '../src/ai-usage';

const base: AiUsageData = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  canEdit: false,
  monthlyCapMicroUsd: 10_000_000,
  spentMicroUsd: 1_230_000,
  revision: 1,
  periodStart: '2026-12-01',
  periodEnd: '2027-01-01',
  usedCalls: 3,
  reservedCalls: 1,
  startedCalls: 1,
  failedCalls: 0,
  usage: {
    costMicroUsd: 1_230_000,
    inputTokens: 10,
    outputTokens: 5,
    unmeasuredCostCalls: 0,
    unmeasuredTokenCalls: 0,
  },
  breakdown: [{ source: 'SALES', usedCalls: 3 }],
};

function render(overrides: Partial<AiUsageData> = {}) {
  return renderToStaticMarkup(
    createElement(AiUsageCardView, {
      data: { ...base, ...overrides },
      pending: false,
      error: '',
      onRefresh: vi.fn(),
    }),
  );
}

describe('Consumo de IA somente leitura', () => {
  it('mostra gasto e teto em US$, o mês de Brasília, a nota e o breakdown, sem editar', () => {
    const markup = render();
    expect(markup).toContain('Gasto da IA neste mês: US$ 1,23 de US$ 10,00');
    expect(markup).toContain('12,3% do teto utilizado.');
    expect(markup).toContain('data-tone="normal"');
    expect(markup).toContain('Período: 1 a 31 de dezembro (horário de Brasília).');
    expect(markup).toContain('O teto é definido pela Pulso. Fale com a Pulso para ajustar.');
    expect(markup).toContain('Atendimento comercial');
    expect(markup).toContain('Consultas registradas no mês');
    expect(markup).not.toContain('<form');
    expect(markup).not.toContain('<input');
    expect(markup).not.toContain('Salvar limite');
    expect(markup).not.toContain('Sem limite mensal');
    expect(markup).not.toContain('UTC');
  });

  it('marca warning aos 80% e danger no teto, com o aviso de limite atingido', () => {
    const warning = render({ spentMicroUsd: 8_500_000 });
    expect(warning).toContain('Gasto da IA neste mês: US$ 8,50 de US$ 10,00');
    expect(warning).toContain('85% do teto utilizado.');
    expect(warning).toContain('data-tone="warning"');
    expect(warning).toContain('80% ou mais do teto mensal utilizado.');

    const danger = render({ spentMicroUsd: 10_000_000 });
    expect(danger).toContain('data-tone="danger"');
    expect(danger).toContain('A IA atingiu o limite de uso deste mês.');

    const zeroCap = render({ spentMicroUsd: 0, monthlyCapMicroUsd: 0 });
    expect(zeroCap).toContain('data-tone="danger"');
    expect(zeroCap).toContain('A IA atingiu o limite de uso deste mês.');
  });

  it('sem teto, mostra o gasto sem barra e sem percentual', () => {
    const markup = render({ monthlyCapMicroUsd: null });
    expect(markup).toContain('Gasto da IA neste mês: US$ 1,23 · sem teto definido');
    expect(markup).not.toContain('role="progressbar"');
    expect(markup).toContain('O teto é definido pela Pulso. Fale com a Pulso para ajustar.');
  });

  it('o período exibido é o mês fechado de Brasília, com fevereiro bissexto', () => {
    expect(aiUsagePeriodLabel('2026-12-01', '2027-01-01')).toBe('1 a 31 de dezembro');
    expect(aiUsagePeriodLabel('2028-02-01', '2028-03-01')).toBe('1 a 29 de fevereiro');
  });

  it('nunca chama a API de escrita ao montar a view', () => {
    apiFetchMock.mockClear();
    render();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});
