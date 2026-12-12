import { describe, expect, it } from 'vitest';
import { configuratorStateFrom, initialConfiguratorState } from '../src/assistant-configurator.js';

// Relato de cliente em 12/12: "quando edito manualmente o chat não enxerga as mudanças".
describe('configuradora enxerga serviços editados à mão', () => {
  const service = (name: string, priceCents: number | null) => ({
    kind: 'SERVICE' as const,
    name,
    priceCents,
    currency: 'BRL' as const,
    unit: priceCents === null ? ('UNSPECIFIED' as const) : ('UNIT' as const),
    scope: '',
    durationDays: null,
  });
  const session = () => {
    const state = initialConfiguratorState('Empresa A');
    return {
      ...state,
      configuration: {
        ...state.configuration,
        businessSummary: 'Loja de roupas femininas.',
        pricingPolicy: 'QUOTE_REQUIRED' as const,
        proposedCatalogEntries: [service('Vestido antigo', null)],
      },
      messages: [
        { id: 'm1', role: 'user' as const, content: 'Oi', createdAt: '2026-12-12T15:00:00.000Z' },
      ],
    };
  };
  const draft = (updatedAt: string) => ({
    updatedAt,
    assistantName: 'Lia',
    companyConfiguration: {
      businessSummary: 'Loja de roupas femininas.',
      pricingPolicy: 'FIXED' as const,
      catalogEntries: [service('Vestido de festa', 25000), service('Blusa', 8000)],
    },
  });

  it('usa a lista do rascunho salvo depois da última mensagem', () => {
    const state = configuratorStateFrom({ revision: 3, session: session() }, 'Empresa A', {
      draft: draft('2026-12-12T15:05:00.000Z'),
    });
    expect(state.configuration.proposedCatalogEntries.map((entry) => entry.name)).toEqual([
      'Vestido de festa',
      'Blusa',
    ]);
    expect(state.configuration.pricingPolicy).toBe('FIXED');
  });

  it('mantém a lista da conversa quando o rascunho é mais antigo', () => {
    const state = configuratorStateFrom({ revision: 3, session: session() }, 'Empresa A', {
      draft: draft('2026-12-12T14:55:00.000Z'),
    });
    expect(state.configuration.proposedCatalogEntries.map((entry) => entry.name)).toEqual([
      'Vestido antigo',
    ]);
  });
});
