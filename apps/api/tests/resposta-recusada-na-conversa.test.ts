import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderQuoteProposal } from '../src/quote-payment-routes.js';
import type { ContextPack } from '../src/sales/contracts.js';
import { acceptSalesDecision, RejectedDecisionError } from '../src/sales/decision.js';
import {
  ONGOING_SALE_FALLBACK_REPLY,
  rejectedDecisionFallback,
  SALES_FALLBACK_REPLY,
} from '../src/sales/fallback.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Produção de 29/12/2026: a trava recusou uma frase e o cliente, que tinha acabado de
 * responder "sim", leu "Me conta um pouco mais do que você precisa". Nenhuma recusa
 * no meio da conversa pode ignorar o que o cliente respondeu.
 */
const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

const contextFor = (companyReply: string, customer: string): Promise<ContextPack> =>
  buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: (
        [
          ['INBOUND', 'quanto custa o banho completo pro meu cachorro?'],
          ['OUTBOUND', companyReply],
          ['INBOUND', customer],
        ] as const
      ).map(([direction, body], index) => ({
        direction,
        body,
        sentAt: new Date(Date.UTC(2026, 11, 29, 20, index)),
      })),
    },
    { catalog: { kind: 'unrestricted' }, loadOpenPendencies: async () => [] },
  );

async function replyAfterRejection(context: ContextPack, modelReply: string): Promise<string> {
  const rejection: unknown = await acceptSalesDecision(
    async () => ({
      reply_parts: [modelReply],
      intent: 'AGENDAMENTO',
      commercial_stage: 'Em atendimento',
      contact_stage: 'Em atendimento',
      temperature: 'MORNO',
      signals: [],
      classification_reason: 'Cliente respondeu.',
      objection: null,
      facts_learned: [],
      media_observations: [],
      knowledge_sources_used: ['catalog:owner-approved'],
      knowledge_status: 'SUFFICIENT',
      missing_required_fields: [],
      next_best_action: 'Seguir a venda.',
      proposed_action: 'REPLY_ONLY',
      handoff: { requested: false, reason: null, reason_code: null },
      memory_updates: [],
      opportunity_updates: [],
    }),
    context,
  ).then(
    () => null,
    (error: unknown) => error,
  );
  expect(rejection).toBeInstanceOf(RejectedDecisionError);
  return rejectedDecisionFallback(context, rejection).reply_parts.join(' ');
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('resposta recusada no meio da conversa', () => {
  it.each([
    [
      'Qual o porte do seu cachorro?',
      'grande',
      'Perfeito! O banho dele fica R$ 83,00. Qual dia fica melhor pra você?',
      'Perfeito! Qual dia fica melhor pra você?',
    ],
    [
      'Como é o nome dele?',
      'Thor',
      'Que nome lindo! O banho do Thor fica R$ 73,00. Ele tem alguma alergia?',
      'Que nome lindo! Ele tem alguma alergia?',
    ],
    [
      'Quer que eu te explique como funciona?',
      'sim',
      'Claro! O banho inclui shampoo e secagem. Garantimos entrega em 1 hora. Quer agendar um horário pro Thor?',
      'Claro! O banho inclui shampoo e secagem. Quer agendar um horário pro Thor?',
    ],
  ])('retira só a frase sem fonte depois de "%s"', async (companyReply, customer, model, sent) => {
    const context = await contextFor(companyReply, customer);
    expect(await replyAfterRejection(context, model)).toBe(sent);
  });

  it.each(['Fechado! Sai por R$ 83,00. Pode ser?', 'Só o banho fica R$ 53,00.'])(
    'não manda o resto que depende da frase recusada: %s',
    async (model) => {
      const context = await contextFor('Prefere no Pix ou no cartão?', 'ok');
      expect(await replyAfterRejection(context, model)).toBe(ONGOING_SALE_FALLBACK_REPLY);
    },
  );

  const questions = [
    'Quer que eu já deixe o banho agendado pra ele?',
    'Qual o porte do seu cachorro?',
    'Qual dia fica melhor pra você?',
    'Como é o nome dele?',
    'Prefere no Pix ou no cartão?',
    'Você prefere só o banho ou banho e tosa?',
    'Quer que eu te explique como funciona?',
    'O banho do Thor fica R$ 95,00 por banho 🐾',
  ];
  const answers = [
    'sim',
    'pode ser',
    'quero',
    'é um labrador',
    'grande',
    'Thor',
    'amanhã de manhã',
    'não',
    'só o banho',
    'ok',
    'tá caro',
    'não entendi',
    'vocês buscam em casa?',
    'e a tosa?',
  ];
  it.each(questions)('nunca recomeça a conversa depois de "%s"', async (question) => {
    for (const answer of answers) {
      const context = await contextFor(question, answer);
      expect(rejectedDecisionFallback(context).reply_parts, answer).not.toContain(
        SALES_FALLBACK_REPLY,
      );
    }
  });
});

describe('mensagem do valor enviado pelo dono', () => {
  const quote = { valueType: 'FINAL' as const, amountCents: 15_000, conditions: null };

  it('diz de qual item é o valor', () => {
    expect(
      renderQuoteProposal({ ...quote, requestSummary: 'Ração Maximum 15 kg · quantidade 1' }),
    ).toMatch(
      /^Já tenho o valor: ração Maximum 15 kg fica em R\$\s150,00\. Posso fechar pra você\?$/,
    );
  });

  it.each([null, '', 'quanto fica a ração do Thor?', 'quero ver a ração', 'x'.repeat(61)])(
    'mantém a fala sem item quando o resumo não é um nome: %s',
    (requestSummary) => {
      expect(renderQuoteProposal({ ...quote, requestSummary })).toMatch(
        /^Já tenho o valor pra você: fica em R\$\s150,00\. Posso fechar pra você\?$/,
      );
    },
  );
});
