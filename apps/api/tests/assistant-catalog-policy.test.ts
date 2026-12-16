import { describe, it, expect } from 'vitest';
import { buildContextPack } from '../src/sales/context.js';
import { validateSalesDecision } from '../src/sales/decision.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';

const item = {
  kind: 'SERVICE' as const,
  name: 'depilação a laser',
  priceCents: 15000,
  chargedBy: '' as const,
};
const context = (approved: boolean) =>
  buildContextPack({
    tenant: { id: 'catalog-tenant', name: 'Clínica teste' },
    contact: { name: null },
    playbookVersion: 'catalog-v1',
    playbookMarkdown: '# Atendimento da clínica',
    approvedSources: [],
    approvedCatalog: approved ? [item] : [],
    opportunitySummary: null,
    recentMessages: [
      { direction: 'INBOUND', body: 'Quanto custa a depilação a laser?', sentAt: new Date() },
    ],
  });
const base: SalesTurnDecision = {
  reply_parts: ['Olá! Posso ajudar com os detalhes do serviço.'],
  intent: 'ATENDIMENTO',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['pediu preço'],
  classification_reason: 'Cliente procura serviço',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:catalog-v1'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Esclarecer o serviço.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};
describe('Motor protege valores do catálogo do proprietário', () => {
  it('inclui o valor aprovado no Context Pack apenas quando publicado', () => {
    expect(context(true).approved_catalog).toEqual([item]);
    expect(context(false).approved_catalog).toEqual([]);
    // O catálogo não se repete como texto no Playbook do turno (#478).
    expect(context(true).playbook.runtime_content).not.toContain('150,00');
    expect(context(true).motor_rules.join(' ')).toContain('Pedido de preço de item com valor');
  });
  it('aceita somente o valor correto e o nome do serviço na resposta', () => {
    expect(
      validateSalesDecision(
        { ...base, reply_parts: ['A depilação a laser custa R$ 150,00.'] },
        context(true),
      ),
    ).toBeTruthy();
    expect(() =>
      validateSalesDecision(
        { ...base, reply_parts: ['A depilação a laser custa R$ 150,00.'] },
        context(false),
      ),
    ).toThrow(/unapproved price/);
    expect(() =>
      validateSalesDecision(
        { ...base, reply_parts: ['A depilação a laser custa R$ 250,00.'] },
        context(true),
      ),
    ).toThrow(/unapproved price/);
    expect(() =>
      validateSalesDecision(
        { ...base, reply_parts: ['Outro serviço custa R$ 150,00.'] },
        context(true),
      ),
    ).toThrow(/unapproved price/);
  });
  it('rejeita preço de outro serviço mesmo com valor igual ao aprovado', () => {
    for (const reply of [
      'A depilação a laser custa R$ 150,00 e a limpeza de pele custa R$ 150,00.',
      'A depilação a laser existe, mas outro serviço custa R$ 150,00.',
    ]) {
      expect(() => validateSalesDecision({ ...base, reply_parts: [reply] }, context(true))).toThrow(
        /unapproved price/,
      );
    }
  });
  it('permite nomes de serviços que possuem a conjunção e', () => {
    const pack = {
      ...context(true),
      approved_catalog: [{ ...item, name: 'corte e escova' }],
    };
    expect(
      validateSalesDecision({ ...base, reply_parts: ['Corte e escova custa R$ 150,00.'] }, pack),
    ).toBeTruthy();
  });
  it('carrega chargedBy exato no contexto e aceita só a base do dono', () => {
    const ownerItem = { ...item, name: 'massagem', priceCents: 5000, chargedBy: 'por pessoa' };
    const pack = buildContextPack({
      tenant: { id: 'catalog-tenant', name: 'Clínica teste' },
      contact: { name: null },
      playbookVersion: 'catalog-v1',
      playbookMarkdown: '# Atendimento da clínica',
      approvedSources: [],
      approvedCatalog: [ownerItem],
      opportunitySummary: null,
      recentMessages: [
        { direction: 'INBOUND', body: 'Quanto custa a massagem?', sentAt: new Date() },
      ],
    });
    expect(pack.approved_catalog).toEqual([ownerItem]);
    expect(pack.motor_rules.join(' ')).toContain('chargedBy');
    expect(
      validateSalesDecision(
        { ...base, reply_parts: ['A massagem custa R$ 50,00 por pessoa.'] },
        pack,
      ),
    ).toBeTruthy();
    expect(() =>
      validateSalesDecision(
        { ...base, reply_parts: ['A massagem custa R$ 50,00 por sessão.'] },
        pack,
      ),
    ).toThrow(/unapproved price/);
    // Com chargedBy vazio, nenhuma base pode ser inventada (item acima).
    expect(() =>
      validateSalesDecision(
        { ...base, reply_parts: ['A depilação a laser custa R$ 150,00 por pessoa.'] },
        context(true),
      ),
    ).toThrow(/unapproved price/);
  });
  it('compara a base do dono por palavras inteiras, não por substring', () => {
    const packFor = (chargedBy: string) =>
      buildContextPack({
        tenant: { id: 'catalog-tenant', name: 'Clínica teste' },
        contact: { name: null },
        playbookVersion: 'catalog-v1',
        playbookMarkdown: '# Atendimento da clínica',
        approvedSources: [],
        approvedCatalog: [{ ...item, name: 'massagem', priceCents: 5000, chargedBy }],
        opportunitySummary: null,
        recentMessages: [
          { direction: 'INBOUND', body: 'Quanto custa a massagem?', sentAt: new Date() },
        ],
      });
    const reply = (basis: string) => `A massagem custa R$ 50,00 ${basis}.`;

    // Exata também aceita, com acento normalizado dos dois lados.
    expect(
      validateSalesDecision({ ...base, reply_parts: [reply('por mesa')] }, packFor('por mesa')),
    ).toBeTruthy();
    expect(
      validateSalesDecision(
        { ...base, reply_parts: [reply('por horário')] },
        packFor('por horário'),
      ),
    ).toBeTruthy();
    expect(
      validateSalesDecision(
        { ...base, reply_parts: [reply('por curso completo')] },
        packFor('por curso completo'),
      ),
    ).toBeTruthy();
    // Sequência inicial de palavras inteiras da base também aceita.
    expect(
      validateSalesDecision(
        { ...base, reply_parts: [reply('por curso')] },
        packFor('por curso completo'),
      ),
    ).toBeTruthy();
    // "por mês" não é "por mesa" e "por hora" não é "por horário".
    expect(() =>
      validateSalesDecision({ ...base, reply_parts: [reply('por mês')] }, packFor('por mesa')),
    ).toThrow(/unapproved price/);
    expect(() =>
      validateSalesDecision({ ...base, reply_parts: [reply('por hora')] }, packFor('por horário')),
    ).toThrow(/unapproved price/);
  });
  it('lê unit legado do catálogo publicado como chargedBy no Context Pack', () => {
    const legacy = {
      kind: 'SERVICE' as const,
      name: 'Treinamento',
      priceCents: 55000,
      unit: 'COURSE',
    };
    const pack = buildContextPack({
      tenant: { id: 'catalog-tenant', name: 'Clínica teste' },
      contact: { name: null },
      playbookVersion: 'catalog-v1',
      playbookMarkdown: '# Atendimento da clínica',
      approvedSources: [],
      companyConfiguration: {
        businessSummary: 'Treinamentos.',
        pricingPolicy: 'FIXED',
        requiredCustomerData: 'Nome.',
        handoffRules: 'Humano nas exceções.',
        catalogEntries: [legacy],
      },
      opportunitySummary: null,
      recentMessages: [
        { direction: 'INBOUND', body: 'Quanto custa o Treinamento?', sentAt: new Date() },
      ],
    });
    expect(pack.approved_catalog).toEqual([
      expect.objectContaining({ name: 'Treinamento', chargedBy: 'por curso completo' }),
    ]);
    expect(pack.approved_catalog?.[0]).not.toHaveProperty('unit');
    expect(JSON.stringify(pack.approved_catalog)).toContain('por curso completo');

    const catalogOnly = buildContextPack({
      tenant: { id: 'catalog-tenant', name: 'Clínica teste' },
      contact: { name: null },
      playbookVersion: 'catalog-v1',
      playbookMarkdown: '# Atendimento da clínica',
      approvedSources: [],
      approvedCatalog: [legacy] as unknown as (typeof item)[],
      opportunitySummary: null,
      recentMessages: [
        { direction: 'INBOUND', body: 'Quanto custa o Treinamento?', sentAt: new Date() },
      ],
    });
    expect(catalogOnly.approved_catalog).toEqual([
      expect.objectContaining({ chargedBy: 'por curso completo' }),
    ]);
    expect(catalogOnly.approved_catalog?.[0]).not.toHaveProperty('unit');
  });
  it('não inventa base por sessão, desconto ou parcelamento', () => {
    expect(() =>
      validateSalesDecision(
        { ...base, reply_parts: ['A depilação a laser custa R$ 150,00 por sessão.'] },
        context(true),
      ),
    ).toThrow(/unapproved price/);
    expect(() =>
      validateSalesDecision(
        { ...base, reply_parts: ['A depilação a laser custa R$ 150,00 com desconto.'] },
        context(true),
      ),
    ).toThrow(/unapproved price/);
  });
});
