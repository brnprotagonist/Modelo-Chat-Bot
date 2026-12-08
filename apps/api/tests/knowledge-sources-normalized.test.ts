import { describe, expect, it, vi } from 'vitest';
import { buildContextPack } from '../src/sales/context.js';
import { validateSalesDecision } from '../src/sales/decision.js';

/**
 * Produção de 08/12/2026: o schema relaxado da Eve aceitou
 * `knowledge_sources_used` fora do Context Pack, e `validateSalesDecision`
 * recusava o turno inteiro. O cliente ficava sem resposta da IA. A lista de
 * fontes é referência, não decisão: o backend normaliza contra o Context Pack e
 * o turno continua. O guard final permanece como última linha de defesa.
 */

const context = buildContextPack({
  tenant: { id: 'tenant-fontes', name: 'Empresa Teste' },
  contact: { name: 'Cliente' },
  playbookVersion: '1.0',
  playbookMarkdown: '# Playbook\n\n## Identidade\nAssistente virtual.',
  approvedSources: ['PLAYBOOK.md'],
  opportunitySummary: null,
  recentMessages: [{ direction: 'INBOUND', body: 'Oi', sentAt: new Date(0) }],
});

const baseDecision = {
  reply_parts: ['Me conta um pouco mais sobre o que você precisa'],
  intent: 'DISCOVERY',
  commercial_stage: 'DISCOVERY',
  contact_stage: 'Em atendimento' as const,
  temperature: 'MORNO' as const,
  signals: [],
  classification_reason: 'Cliente iniciou a conversa.',
  owner_summary: 'Cliente iniciou a conversa.\nPróximo passo: entender a necessidade.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:1.0'],
  knowledge_status: 'SUFFICIENT' as const,
  missing_required_fields: [],
  next_best_action: 'Entender a necessidade.',
  proposed_action: 'REPLY_ONLY' as const,
  chasing_pending_subject: false,
  handoff: { requested: false, reason: null, reason_code: null },
  memory_updates: [],
  opportunity_updates: [],
};

function decisionWithSources(sources: unknown[]): Record<string, unknown> {
  return { ...baseDecision, knowledge_sources_used: sources };
}

/** Executa a validação e devolve as fontes aceitas mais as linhas de log. */
function validate(sources: unknown[]): { accepted: string[]; logs: string[] } {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const decision = validateSalesDecision(decisionWithSources(sources), context);
    return {
      accepted: decision.knowledge_sources_used,
      logs: warn.mock.calls.map((call) => String(call[0])),
    };
  } finally {
    warn.mockRestore();
  }
}

describe('fontes citadas fora do Context Pack não recusam o turno', () => {
  it('aceita "playbook: <versão>" com espaço como a versão do Context Pack', () => {
    const { accepted, logs } = validate(['playbook: 1.0']);

    expect(accepted).toEqual(['playbook:1.0']);
    // Ajuste de espaço não é mapa nem descarte: nada a logar.
    expect(logs).toEqual([]);
  });

  it('converte uma seção inventada do Playbook na versão do Context Pack', () => {
    const { accepted, logs } = validate(['playbook:7-preco-e-proposta-comercial']);

    expect(accepted).toEqual(['playbook:1.0']);
    expect(logs).toHaveLength(1);
    const line = logs[0]!;
    expect(line).not.toContain('\n');
    expect(JSON.parse(line)).toEqual({
      event: 'sales_decision_knowledge_sources_normalized',
      mapped: 1,
      dropped: 0,
    });
    // Só contagens no log, nunca o identificador citado.
    expect(line).not.toContain('7-preco-e-proposta-comercial');
  });

  it('descarta fonte desconhecida e mantém a fonte aprovada', () => {
    const { accepted, logs } = validate(['site:example', 'PLAYBOOK.md']);

    expect(accepted).toEqual(['PLAYBOOK.md']);
    expect(logs).toHaveLength(1);
    const line = logs[0]!;
    expect(JSON.parse(line)).toEqual({
      event: 'sales_decision_knowledge_sources_normalized',
      mapped: 0,
      dropped: 1,
    });
    expect(line).not.toContain('site:example');
  });

  it('colapsa fontes repetidas em uma entrada', () => {
    const { accepted, logs } = validate([
      'playbook:1.0',
      'playbook:1.0',
      'PLAYBOOK.md',
      'PLAYBOOK.md',
    ]);

    expect(accepted).toEqual(['playbook:1.0', 'PLAYBOOK.md']);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!)).toEqual({
      event: 'sales_decision_knowledge_sources_normalized',
      mapped: 0,
      dropped: 2,
    });
  });

  it('aceita o payload da produção: espaço e seção inventada juntos', () => {
    const { accepted, logs } = validate([
      'playbook: 1.0',
      'playbook:11-handoff-humano',
      'site:example',
      'PLAYBOOK.md',
    ]);

    expect(accepted).toEqual(['playbook:1.0', 'PLAYBOOK.md']);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!)).toEqual({
      event: 'sales_decision_knowledge_sources_normalized',
      // A seção inventada é mapeada e, como repete a versão já citada, também
      // conta como descartada; `site:example` é só descartada.
      mapped: 1,
      dropped: 2,
    });
  });
});
