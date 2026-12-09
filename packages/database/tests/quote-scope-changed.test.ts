import { describe, expect, it } from 'vitest';
import { quoteScopeChanged, type OpportunitySummary } from '../src/sales.js';

const summary = (facts: Array<[string, string]>): OpportunitySummary => ({
  facts: facts.map(([key, value]) => ({ key, value })),
  updates: [],
  objection: null,
});

describe('quoteScopeChanged', () => {
  // Jornada real de 09/12 na r6: o modelo reescreveu `empresa` no turno dos
  // horários, e a aprovação do PGR respondeu 409 quote_revalidation_required.
  it('ignora fato reescrito que não é item nem quantidade', () => {
    const scope = {
      summary: 'PGR (Programa de Gerenciamento de Riscos) · quantidade 1',
      facts: [
        { key: 'empresa', value: 'transportadora' },
        { key: 'pedido', value: 'PGR da empresa, com pedido de valor' },
      ],
    };
    const current = summary([
      ['empresa', 'transportadora com 12 funcionários'],
      ['horarios_apresentados', 'quarta 09/12 às 12:30, 13:30 e 14:30'],
    ]);
    expect(quoteScopeChanged(scope, current)).toBe(false);
  });

  it('acusa a mudança da quantidade', () => {
    const scope = { summary: 'PGR · quantidade 1', facts: [{ key: 'quantidade', value: '1' }] };
    expect(quoteScopeChanged(scope, summary([['quantidade', '2']]))).toBe(true);
  });

  it('acusa a quantidade do resumo diferente da quantidade corrente', () => {
    const scope = { summary: 'PGR · quantidade 1', facts: [] };
    expect(quoteScopeChanged(scope, summary([['quantidade', '2']]))).toBe(true);
  });

  it('acusa a mudança do item', () => {
    const scope = { summary: 'laudo', facts: [{ key: 'item', value: 'laudo' }] };
    expect(quoteScopeChanged(scope, summary([['item', 'PGR']]))).toBe(true);
  });
});
