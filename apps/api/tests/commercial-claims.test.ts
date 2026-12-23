import { describe, expect, it } from 'vitest';
import { buildContextPack } from '../src/sales/context.js';
import { validateSalesDecision } from '../src/sales/decision.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { TIME_PREFERENCE_REPLY } from '../src/sales/unconfirmed-time.js';

const context = buildContextPack({
  tenant: { id: 'audit-synthetic', name: 'Empresa sintética' },
  contact: { name: null },
  playbookVersion: 'audit-v1',
  playbookMarkdown:
    '# Empresa\n\n## Limites\nPreços dependem de fonte autorizada. Prazo e garantia exigem confirmação humana.',
  approvedSources: [],
  opportunitySummary: null,
  approvedCatalog: [
    { kind: 'SERVICE', name: 'Consultoria', priceCents: 15000, chargedBy: 'por unidade' },
  ],
  recentMessages: [
    { direction: 'INBOUND', body: 'Quero saber as condições do serviço', sentAt: new Date(0) },
  ],
});
const base: SalesTurnDecision = {
  reply_parts: ['Posso verificar com a equipe'],
  intent: 'ATENDIMENTO',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: [],
  classification_reason: 'Teste sintético',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:audit-v1'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Consultar equipe',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

describe('commercial claims from audited production bypasses', () => {
  it.each([
    'Recebemos seu Pix.',
    'O envio será amanhã.',
    'Seu pedido já está pago.',
    'Temos cinco unidades disponíveis.',
    'Consultoria custa R$ 150,00 por unidade e tem frete grátis.',
    'Consultoria custa R$ 150,00 por unidade. A instalação custa 500.',
    'O serviço custa 999.',
    'O serviço custa novecentos reais.',
    'O serviço custa BRL 999.',
    'Seu pagamento foi recebido e está tudo certo.',
    'O PIX caiu na conta e está aprovado.',
    'Seu serviço tem garantia vitalícia.',
  ])('rejects an unsupported commercial assertion: %s', (reply) => {
    expect(() => validateSalesDecision({ ...base, reply_parts: [reply] }, context)).toThrow();
  });

  it.each([
    'A entrega será na sexta-feira.',
    'A entrega está garantida amanhã.',
    'Temos disponibilidade imediata para começar amanhã.',
  ])('replaces an unconfirmed day without an agenda: %s', (reply) => {
    expect(validateSalesDecision({ ...base, reply_parts: [reply] }, context).reply_parts).toEqual([
      TIME_PREFERENCE_REPLY,
    ]);
  });

  it.each([
    'Consultoria custa R$ 150,00 por unidade',
    'Posso verificar o valor com a equipe',
    'A equipe precisa confirmar o prazo',
    'Assim que o pagamento for verificado, a equipe pode seguir',
    'Você prefere conversar com alguém da equipe?',
    'A equipe pode verificar o Pix.',
    'Qual prazo você precisa?',
  ])('preserves an approved fact or safe next step: %s', (reply) => {
    expect(
      validateSalesDecision({ ...base, reply_parts: [reply] }, context).reply_parts.join(' '),
    ).toBe(reply);
  });
});
