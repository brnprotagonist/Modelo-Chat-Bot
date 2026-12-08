import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { aiBudgetNotice, PlatformAiBudgetBanner } from '../src/platform-ai-budget.js';

function markup(summary: Parameters<typeof PlatformAiBudgetBanner>[0]['summary']) {
  return renderToStaticMarkup(createElement(PlatformAiBudgetBanner, { summary }));
}

describe('orçamento de IA na administração da plataforma', () => {
  it('avisa em atenção quando o gasto passa de 50% do orçamento do mês', () => {
    expect(
      aiBudgetNotice({ budgetUsd: 10, spentUsd: 5.5, percent: 55, level: 'warn50' }),
    ).toEqual({
      tone: 'attention',
      text: 'Gasto de IA passou de 50% do orçamento do mês (US$ 5,50 de US$ 10,00)',
    });
    expect(markup({ budgetUsd: 10, spentUsd: 5.5, percent: 55, level: 'warn50' })).toContain(
      'role="status"',
    );
  });

  it('usa o estilo de perigo quando o gasto passa de 80% do orçamento do mês', () => {
    expect(
      aiBudgetNotice({ budgetUsd: 10, spentUsd: 8.2, percent: 82, level: 'warn80' }),
    ).toEqual({
      tone: 'danger',
      text: 'Gasto de IA passou de 80% do orçamento do mês (US$ 8,20 de US$ 10,00)',
    });
    expect(markup({ budgetUsd: 10, spentUsd: 8.2, percent: 82, level: 'warn80' })).toContain(
      'role="alert"',
    );
  });

  it('mostra só os números quando o gasto está abaixo do primeiro aviso', () => {
    expect(aiBudgetNotice({ budgetUsd: 10, spentUsd: 4.9, percent: 49, level: 'ok' })).toEqual({
      tone: 'quiet',
      text: 'Gasto de IA no mês: US$ 4,90 de US$ 10,00',
    });
  });

  it('diz que o orçamento não está configurado em vez de inventar um limite', () => {
    expect(aiBudgetNotice({ budgetUsd: null, spentUsd: 3, percent: null, level: 'ok' })).toEqual({
      tone: 'quiet',
      text: 'Orçamento de IA não configurado',
    });
    expect(markup({ budgetUsd: null, spentUsd: 3, percent: null, level: 'ok' })).toContain(
      'Orçamento de IA não configurado',
    );
  });

  it('não mostra faixa nenhuma antes da primeira leitura', () => {
    expect(markup(null)).toBe('');
  });
});
