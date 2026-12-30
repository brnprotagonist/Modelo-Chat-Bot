import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack } from '../src/sales/contracts.js';
import { validateSalesDecision } from '../src/sales/decision.js';
import { rejectedDecisionFallback, SALES_FALLBACK_REPLY } from '../src/sales/fallback.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Produção de 22/12/2026 (r31): o teste do Meu Assistente de um pet shop novo
 * respondia preço e horário com a fala genérica. Configuração fictícia, igual
 * ao rascunho daquele tenant.
 */
const service = (name: string, priceCents: number, chargedBy: string, scope = name) => ({
  kind: 'SERVICE' as const,
  name,
  scope,
  currency: 'BRL' as const,
  chargedBy,
  priceCents,
  durationDays: null,
});

const companyConfiguration = {
  handoffRules: 'Encaminhar para uma pessoa para confirmar horário ou em caso de emergência.',
  pricingPolicy: 'FIXED',
  catalogEntries: [
    service('Banho porte pequeno', 5000, 'por banho'),
    service('Banho porte médio', 7000, 'por banho'),
    service('Banho porte grande', 9500, 'por banho'),
    service('Banho e tosa porte pequeno', 9000, 'por atendimento'),
    service('Banho e tosa porte médio', 12000, 'por atendimento'),
    service('Banho e tosa porte grande', 16000, 'por atendimento'),
    service('Consulta veterinária', 15000, 'por consulta'),
    service('Leva e traz', 2000, 'por ida e volta', 'Leva e traz em Santos'),
    {
      kind: 'PRODUCT' as const,
      name: 'Ração',
      scope: 'Valor informado pela equipe',
      currency: 'BRL' as const,
      chargedBy: '',
      priceCents: null,
      durationDays: null,
    },
  ],
  businessSummary:
    'Pet shop em Santos-SP, no Gonzaga, para tutores de cães e gatos. Funciona de segunda a sexta, das 9h às 18h, e aos sábados, das 9h às 13h. Aceita Pix e cartão.',
  commercialPolicy: {
    deposit: { percent: null, required: false },
    discount: { offered: false, maxPercentPix: null },
    installments: { offered: true, withInterest: false, maxInstallments: 3 },
  },
  configuratorRevision: 1,
  requiredCustomerData: 'Nome do tutor, nome do pet e porte.',
};

const PLAYBOOK_SOURCE = `playbook:${ASSISTANT_BASE_PLAYBOOK.version}`;
const CATALOG_SOURCE = 'catalog:owner-draft-preview';
const PRICE_QUESTION = 'Oi! Quanto fica banho e tosa pro meu cachorro de porte grande?';
const PRICE_REPLY = 'Banho e tosa porte grande fica R$ 160 por atendimento';

function petshop(...inbound: string[]): Promise<ContextPack> {
  return buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Pet Shop Teste' },
      contact: { name: null, relationship: 'FIRST_CONTACT' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      configurationSource: 'DRAFT_PREVIEW',
      opportunitySummary: null,
      recentMessages: inbound.map((body, index) => ({
        direction: 'INBOUND' as const,
        body,
        sentAt: new Date(Date.UTC(2026, 11, 22, 21, index)),
      })),
    },
    { catalog: { kind: 'unrestricted' } },
  );
}

function decision(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    intent: 'PRICE',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'Cliente perguntou.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Seguir.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe('formatos de reply_parts que um modelo devolve', () => {
  it.each<[string, Record<string, unknown>]>([
    ['texto solto', { reply_parts: PRICE_REPLY }],
    ['lista de objetos com text', { reply_parts: [{ text: PRICE_REPLY }] }],
    [
      'lista de objetos com type e content',
      { reply_parts: [{ type: 'text', content: PRICE_REPLY }] },
    ],
    ['objeto único', { reply_parts: { text: PRICE_REPLY } }],
    ['objeto com a lista dentro', { reply_parts: { parts: [PRICE_REPLY] } }],
    ['lista aninhada', { reply_parts: [[PRICE_REPLY]] }],
    ['texto com lista JSON', { reply_parts: JSON.stringify([PRICE_REPLY]) }],
    ['texto com objetos JSON', { reply_parts: JSON.stringify([{ text: PRICE_REPLY }]) }],
    ['null com reply', { reply_parts: null, reply: PRICE_REPLY }],
    ['ausente com replyParts', { replyParts: [PRICE_REPLY] }],
  ])('%s: a decisão é aceita e o preço fica', async (_label, reply) => {
    const accepted = validateSalesDecision(decision(reply), await petshop(PRICE_QUESTION));

    expect(accepted.reply_parts).toEqual([PRICE_REPLY]);
    expect(accepted.proposed_action).toBe('REPLY_ONLY');
  });

  it('a fala com outro nome passa pelas mesmas travas de preço', async () => {
    const context = await petshop(PRICE_QUESTION);

    expect(() =>
      validateSalesDecision(decision({ reply: 'Banho e tosa porte grande fica R$ 140' }), context),
    ).toThrow(/unapproved price/);
  });

  it.each(['message', 'messages', 'response', 'resposta', 'note'])(
    'a chave %s na raiz pode ser nota interna e nunca chega ao cliente',
    async (key) => {
      const context = await petshop(PRICE_QUESTION);

      expect(() =>
        validateSalesDecision(decision({ [key]: 'Cliente parece indeciso, insistir' }), context),
      ).toThrow(/reply_parts:invalid_type/);
    },
  );

  it('JSON quebrado nunca chega ao cliente e o log diz o formato sem o texto', async () => {
    const context = await petshop(PRICE_QUESTION);

    expect(() =>
      validateSalesDecision(decision({ reply_parts: '["Fica R$ 160', nota: 'segredo' }), context),
    ).toThrow(/reply_parts:invalid_type/);
    const line = warn.mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
    expect(line).toContain('"replyShape":{"type":"string","unknownKeys":["nota"]}');
    expect(line).not.toContain('segredo');
  });
});

describe('fontes citadas pelo nome da seção do Context Pack', () => {
  it.each([
    ['company_configuration', PLAYBOOK_SOURCE],
    ['company_configuration.businessSummary', PLAYBOOK_SOURCE],
    ['businessSummary', PLAYBOOK_SOURCE],
    ['commercial_policy', PLAYBOOK_SOURCE],
    ['playbook', PLAYBOOK_SOURCE],
    ['simulation.draft_catalog', CATALOG_SOURCE],
    ['approved_catalog[5]', CATALOG_SOURCE],
    ['catalog:Banho e tosa porte grande', CATALOG_SOURCE],
    ['Banho e tosa porte grande', CATALOG_SOURCE],
  ])('%s vira %s', async (cited, expected) => {
    const accepted = validateSalesDecision(
      decision({ reply_parts: [PRICE_REPLY], knowledge_sources_used: [cited] }),
      await petshop(PRICE_QUESTION),
    );

    expect(accepted.knowledge_sources_used).toEqual([expected]);
  });

  it('citação não aprovada é descartada e não barra o preço', async () => {
    const accepted = validateSalesDecision(
      decision({
        reply_parts: [PRICE_REPLY],
        knowledge_sources_used: ['contact_memory', 'site:example', 'Banho de gato'],
      }),
      await petshop(PRICE_QUESTION),
    );

    expect(accepted.knowledge_sources_used).toEqual([]);
    expect(accepted.reply_parts).toEqual([PRICE_REPLY]);
  });
});

describe('preço publicado sem o nome exato do item', () => {
  it.each([
    [PRICE_QUESTION, 'Banho e tosa pra porte grande sai R$ 160'],
    [PRICE_QUESTION, 'Pra porte grande, fica R$ 160,00'],
    [PRICE_QUESTION, 'Pra porte grande fica R$ 160'],
    ['Quanto fica banho e tosa pra porte grande?', 'Fica R$ 160 por atendimento'],
    ['Vocês fazem leva e traz? Quanto custa?', 'Sim! Leva e traz em Santos fica R$ 20'],
    ['Vocês fazem leva e traz? Quanto custa?', 'Fazemos sim, são R$ 20 ida e volta'],
  ])('%s -> %s', async (question, reply) => {
    const accepted = validateSalesDecision(
      decision({ reply_parts: [reply], knowledge_sources_used: ['simulation.draft_catalog'] }),
      await petshop(question),
    );

    expect(accepted.reply_parts).toEqual([reply]);
  });

  it.each([
    [PRICE_QUESTION, 'Fica R$ 95'],
    [PRICE_QUESTION, 'Pra porte médio, fica R$ 160'],
    [PRICE_QUESTION, 'O laudo fica R$ 160'],
    [PRICE_QUESTION, 'O banho fica R$ 160'],
    [PRICE_QUESTION, 'A consulta fica R$ 160'],
    [PRICE_QUESTION, 'Fica R$ 160 por mês'],
    [PRICE_QUESTION, 'O sinal fica R$ 160'],
    ['Quanto fica banho e tosa?', 'Fica R$ 160'],
    ['Quanto fica banho e tosa pra 3 cachorros de porte grande?', 'Fica R$ 160'],
    ['Quanto é só o banho, sem tosa, pra porte grande?', 'Fica R$ 160'],
    ['Quanto é o banho e quanto é banho e tosa pra porte grande?', 'O banho fica R$ 160'],
    ['Quanto custa a ração premium?', 'Fica R$ 160'],
  ])('continua barrado: %s -> %s', async (question, reply) => {
    const context = await petshop(question);

    expect(() => validateSalesDecision(decision({ reply_parts: [reply] }), context)).toThrow(
      /unapproved price/,
    );
  });
});

describe('fatos da empresa escritos no Meu Assistente', () => {
  it('a resposta de horário que cita o resumo da empresa é enviada', async () => {
    const reply =
      'A gente funciona de segunda a sexta, das 9h às 18h, e aos sábados, das 9h às 13h';
    const context = await petshop('Qual o horário de funcionamento de vocês?');

    expect(context.company_configuration?.businessSummary).toContain('das 9h às 18h');
    const accepted = validateSalesDecision(
      decision({
        reply_parts: [reply],
        knowledge_sources_used: ['company_configuration.businessSummary'],
      }),
      context,
    );
    expect(accepted.reply_parts).toEqual([reply]);
    expect(accepted.knowledge_sources_used).toEqual([PLAYBOOK_SOURCE]);
  });

  it('com agenda, o expediente publicado passa e um horário não oferecido continua barrado', async () => {
    const context: ContextPack = {
      ...(await petshop('Vocês abrem no sábado?')),
      agenda: { services: [], pixHoldMinutes: 30, pixKey: 'chave', openReservation: null },
    };
    const validate = (reply: string) =>
      validateSalesDecision(decision({ reply_parts: [reply] }), context);

    expect(validate('Abrimos sim, aos sábados das 9h às 13h').proposed_action).toBe('REPLY_ONLY');
    expect(() => validate('Abrimos aos sábados das 9h às 15h')).toThrow(/agenda slots/);
    expect(() => validate('Posso agendar das 9h às 13h')).toThrow(/agenda slots/);
    expect(() => validate('Pode vir às 9h')).toThrow(/agenda slots/);
  });
});

describe('fallback quando o modelo não devolve fala nenhuma', () => {
  it.each([
    [
      [PRICE_QUESTION],
      'Banho e tosa porte grande custa R$ 160,00 por atendimento. Posso fechar pra você?',
    ],
    [
      ['Vocês abrem no sábado?', 'Vocês fazem leva e traz? Quanto custa?'],
      'Leva e traz custa R$ 20,00 por ida e volta. Posso fechar pra você?',
    ],
    [
      ['Qual o horário de funcionamento de vocês?'],
      'Funciona de segunda a sexta, das 9h às 18h, e aos sábados, das 9h às 13h.',
    ],
    [
      ['Vocês abrem no sábado?'],
      'Funciona de segunda a sexta, das 9h às 18h, e aos sábados, das 9h às 13h.',
    ],
    [['Quais as formas de pagamento?'], 'Aceita Pix e cartão.'],
  ])('%s responde com o dado publicado', async (questions, expected) => {
    const reply = rejectedDecisionFallback(await petshop(...questions));

    expect(reply.reply_parts).toEqual([expected]);
    expect(reply.handoff.requested).toBe(false);
  });

  it('feriado, pedido de vaga e item sem preço não recebem um dado que não responde', async () => {
    const answer = async (question: string) =>
      rejectedDecisionFallback(await petshop(question)).reply_parts.join(' ');

    expect(await answer('Vocês abrem no feriado?')).not.toContain('9h');
    expect(await answer('Tem vaga sábado? Vocês atendem que horas?')).not.toContain('9h');
    expect(await answer('Quanto custa a ração premium de 15kg?')).toBe(SALES_FALLBACK_REPLY);
  });
});
