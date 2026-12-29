import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK, type ClaimedSalesJob } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  acceptSalesDecision,
  HANDOFF_CUSTOMER_MESSAGES,
  quoteRequestSummary,
} from '../src/sales/decision.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { joinBrokenSentences, wholeSentenceBubbles } from '../src/sales/reply-bubbles.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Conversa real de 29/12/2026: "Sobre a ração da Maximum, ela não está no nosso
 * catálogo, então o valor quem" / "confirma é a equipe. Quer que eu já passe seu
 * pedido pra eles com o banho junto?". A frase saiu partida, soou como "não temos" e
 * nenhuma Pendência abriu.
 */
const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

const contextFor = (customer: string, extra: Partial<ContextPack> = {}): Promise<ContextPack> =>
  buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: 'Bryan', relationship: 'KNOWN_CONTACT', stage: 'Orçamento enviado' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: (
        [
          ['INBOUND', 'oi, quero saber quanto custa um banho completo pro meu cachorro'],
          ['OUTBOUND', 'O banho do Thor, porte grande, fica R$ 95,00 por banho 🐾'],
          ['INBOUND', customer],
        ] as const
      ).map(([direction, body], index) => ({
        direction,
        body,
        sentAt: new Date(Date.UTC(2026, 11, 29, 20, index)),
      })),
    },
    { catalog: { kind: 'unrestricted' }, loadOpenPendencies: async () => [] },
  ).then((context) => ({ ...context, ...extra }));

const decisionWith = (reply_parts: string[], extra: Record<string, unknown> = {}) => ({
  reply_parts,
  intent: 'PRECO',
  commercial_stage: 'em_negociacao',
  contact_stage: 'Orçamento enviado',
  temperature: 'MORNO',
  signals: [],
  classification_reason: 'Cliente pediu preço.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['catalog:owner-approved'],
  knowledge_status: 'GAP',
  missing_required_fields: ['marca_racao_fora_do_catalogo_preco'],
  next_best_action: 'Confirmar o pedido.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null, reason_code: null },
  memory_updates: [],
  opportunity_updates: [],
  ...extra,
});

async function accept(
  customer: string,
  reply: string[],
  extra: Record<string, unknown> = {},
): Promise<SalesTurnDecision> {
  const context = await contextFor(customer);
  return (await acceptSalesDecision(async () => decisionWith(reply, extra), context)).decision;
}

const MIXED = 'quanto custa para dar um banho nele e também um saco de ração da marca maximum';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('item sem preço publicado', () => {
  it('responde o preço publicado, avisa que vai ver o valor e abre o pedido na hora', async () => {
    const decision = await accept(MIXED, [
      'O banho do Thor, porte grande, fica R$ 95,00 por banho 🐾 Sobre a ração da Maximum, ela não está no nosso catálogo, então o valor quem confirma é a equipe. Quer que eu já passe seu pedido pra eles com o banho junto?',
    ]);
    expect(decision.reply_parts).toEqual([
      'O banho do Thor, porte grande, fica R$ 95,00 por banho 🐾',
      'Sobre a ração da Maximum, vou ver com a equipe e já te retorno com o valor.',
    ]);
    expect(decision).toMatchObject({
      proposed_action: 'REQUEST_QUOTE',
      contact_stage: 'Aguardando orçamento',
      missing_required_fields: [],
      handoff: { requested: true, reason_code: 'UNCATALOGUED_QUOTE' },
    });
    expect(quoteRequestSummary(decision)).toBe('ração da Maximum');
    // Uma Pendência só: a do orçamento, que o worker já abriu.
    expect(
      handoffPendencyForDecision(decision, { conversationId: 'c' } as ClaimedSalesJob, undefined, {
        quoteRequestOpened: true,
        quoteRequestItem: 'ração da maximum',
      }),
    ).toBeNull();
  });

  it('trata a outra fala real do mesmo dia', async () => {
    const decision = await accept('e quanto é a escovação junto?', [
      'Bryan, o banho do Thor (porte grande) fica R$ 95,00 por banho 🐾 A escovação não tem valor fechado no nosso catálogo, então quem confirma esse valor é a equipe. Quer que eu já passe seu pedido pra eles com o banho junto?',
    ]);
    const reply = decision.reply_parts.join(' ');
    expect(reply).toContain('R$ 95,00');
    expect(reply).toContain('Sobre a escovação, vou ver com a equipe');
    expect(reply).not.toMatch(/catálogo|Quer que eu/);
    expect(quoteRequestSummary(decision)).toBe('escovação');
  });

  it('mantém a pergunta que segue a venda', async () => {
    const decision = await accept(MIXED, [
      'O banho porte grande fica R$ 95,00.',
      'O valor da ração quem confirma é a equipe. Quer que eu já agende o banho?',
    ]);
    const reply = decision.reply_parts.join(' ');
    expect(reply).toContain('Sobre a ração, vou ver com a equipe');
    expect(reply.endsWith('Quer que eu já agende o banho?')).toBe(true);
  });

  it('não perde o preço publicado quando o modelo já pediu o orçamento', async () => {
    const decision = await accept(
      MIXED,
      ['O banho porte grande fica R$ 95,00 por banho.', 'Vou ver o valor da ração com a equipe.'],
      {
        proposed_action: 'HANDOFF',
        handoff: { requested: true, reason: 'Ração', reason_code: 'UNCATALOGUED_QUOTE' },
        missing_required_fields: [],
        knowledge_status: 'SUFFICIENT',
      },
    );
    expect(decision.reply_parts).toEqual([
      'O banho porte grande fica R$ 95,00 por banho.',
      HANDOFF_CUSTOMER_MESSAGES.QUOTE,
    ]);
    expect(decision.handoff.reason_code).toBe('UNCATALOGUED_QUOTE');
  });

  it.each([
    'O banho porte grande fica R$ 95,00 por banho. Quer agendar?',
    'Não temos desconto no Pix, o valor é o mesmo.',
    'Quer que eu te conte como funciona o banho?',
  ])('não abre pedido sem necessidade — %s', async (reply) => {
    const decision = await accept('quanto é o banho?', [reply], {
      knowledge_status: 'SUFFICIENT',
      missing_required_fields: [],
    });
    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.quote_request ?? null).toBeNull();
  });
});

describe('Etapa do card', () => {
  it('um preço do catálogo não deixa o contato em Orçamento enviado', async () => {
    const decision = await accept('quanto é o banho?', ['O banho porte grande fica R$ 95,00.'], {
      knowledge_status: 'SUFFICIENT',
      missing_required_fields: [],
    });
    expect(decision.contact_stage).toBe('Em atendimento');
  });
});

describe('bolhas com a frase inteira', () => {
  it('nunca corta no meio da frase', () => {
    const long =
      'A gente faz o banho com secagem, corte de unha e limpeza de ouvido, tudo no mesmo dia e com o mesmo profissional que já conhece o seu cachorro';
    expect(wholeSentenceBubbles([long], 140)).toEqual([long]);
    expect(wholeSentenceBubbles([`${long}. Quer agendar?`], 140)).toEqual([
      `${long}.`,
      'Quer agendar?',
    ]);
  });

  it('usa o emoji como fim de frase', () => {
    const first = 'O banho do Thor fica R$ 95,00 por banho 🐾';
    const second = `Sobre a ração, ${'vou ver direitinho '.repeat(5)}com a equipe.`;
    expect(wholeSentenceBubbles([`${first} ${second}`], 140)).toEqual([first, second]);
  });

  it('junta a frase que o modelo partiu em duas bolhas', () => {
    expect(joinBrokenSentences(['então o valor quem', 'confirma é a equipe.'])).toEqual([
      'então o valor quem confirma é a equipe.',
    ]);
    expect(joinBrokenSentences(['Que legal', 'Qual o porte dele?'])).toEqual([
      'Que legal',
      'Qual o porte dele?',
    ]);
  });
});
