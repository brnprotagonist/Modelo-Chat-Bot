import { describe, it, expect } from 'vitest';
import { buildContextPack } from '../src/sales/context.js';
import { validateSalesDecision } from '../src/sales/decision.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';

const item = {
  kind: 'SERVICE' as const,
  name: 'depilação a laser',
  priceCents: 15000,
  unit: 'UNSPECIFIED' as const,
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
    expect(context(true).playbook.runtime_content).toContain('R$ 150,00');
    expect(context(false).playbook.runtime_content).not.toContain('150,00');
    expect(context(true).playbook.runtime_content).toContain(
      'unidade/base de cobrança não informada',
    );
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
  const asked = (
    question: string,
    entry: {
      kind: 'SERVICE';
      name: string;
      priceCents: number;
      unit: 'UNSPECIFIED' | 'COURSE';
    } = item,
  ) =>
    buildContextPack({
      tenant: { id: 'catalog-tenant', name: 'Clínica teste' },
      contact: { name: null },
      playbookVersion: 'catalog-v1',
      playbookMarkdown: '# Atendimento da clínica',
      approvedSources: [],
      approvedCatalog: [entry],
      opportunitySummary: null,
      recentMessages: [{ direction: 'INBOUND', body: question, sentAt: new Date() }],
    });
  const treinamento = { ...item, name: 'Treinamento', unit: 'COURSE' as const };
  const nr17 = asked('quero um treinamento para a NR17, quanto custa?', treinamento);
  it('aceita um qualificador feito das palavras que o cliente escreveu', () => {
    expect(
      validateSalesDecision(
        { ...base, reply_parts: ['A depilação a laser na virilha custa R$ 150,00.'] },
        asked('Quanto custa a depilação a laser na virilha?'),
      ),
    ).toBeTruthy();
    for (const reply of [
      'O treinamento de NR17 custa R$ 150,00 por curso completo.',
      'Bryan, o treinamento para a NR17 custa R$ 150,00 por curso completo.',
      'O treinamento de NR17 custa R$ 150,00. Quer seguir?',
      'Bryan, o valor do Treinamento é R$ 150,00, referente ao curso completo.',
      'O Treinamento custa R$ 150,00, cobrado por curso completo.',
    ]) {
      expect(validateSalesDecision({ ...base, reply_parts: [reply] }, nr17)).toBeTruthy();
    }
  });
  it('rejeita qualificador ou complemento que inventa condição, quantidade ou outro item', () => {
    for (const reply of [
      'O treinamento de NR17, consultoria custa R$ 150,00.',
      'Treinamento de NR35 custa R$ 150,00.',
      'Treinamento só hoje custa R$ 150,00.',
      'Treinamento em dez vezes custa R$ 150,00.',
      'Treinamento com consultoria inclusa custa R$ 150,00.',
      'Treinamento com certificado incluso custa R$ 150,00.',
      'Treinamento com garantia custa R$ 150,00.',
      'Treinamento para trinta custa R$ 150,00.',
      'Treinamento para 2 pessoas custa R$ 150,00.',
      'Treinamento de NR17 custa R$ 150,00 por turma.',
      'Treinamento de NR17 custa R$ 150,00 por aluno.',
      'Treinamento de NR17 custa R$ 150,00 cada.',
      'Treinamento de NR17 custa R$ 150,00 no Pix.',
      'Treinamento de NR17 custa R$ 150,00 à vista.',
      'Treinamento de NR17 custa R$ 150,00 por curso completo, com certificado.',
      'Treinamento de NR17 R$ 150,00.',
    ]) {
      expect(() => validateSalesDecision({ ...base, reply_parts: [reply] }, nr17)).toThrow(
        /unapproved price/,
      );
    }
    // A palavra do cliente não autoriza condição: "desconto" continua bloqueado.
    expect(() =>
      validateSalesDecision(
        { ...base, reply_parts: ['Treinamento com desconto fica R$ 150,00.'] },
        asked('tem treinamento com desconto?', treinamento),
      ),
    ).toThrow(/unapproved price/);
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
