import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import { renderQuoteProposal } from '../src/quote-payment-routes.js';
import {
  acceptedBooking,
  bookingAcceptanceReplyParts,
  startsWithAcceptance,
} from '../src/sales/booking-acceptance.js';
import { publishedPriceReply } from '../src/sales/catalog-price-request.js';
import type { ContextPack, SalesAgendaContext } from '../src/sales/contracts.js';
import { acceptSalesDecision, HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { checkCommercialValues } from '../src/sales/price-authorization.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Conversa real de 29/12/2026: o cliente aceitou o banho e pediu o preço da ração na
 * mesma mensagem. O "sim" sumiu, o orçamento saiu com a regra interna dos 7 dias e o
 * "beleza" virou "Quer seguir ou ficou alguma dúvida?", porque a trava recusava todo
 * preço dito junto da palavra "ração", que o catálogo publica sem valor.
 */
const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

type Line = readonly ['INBOUND' | 'OUTBOUND', string];
const BATH_OFFER: Line[] = [
  ['INBOUND', 'oi, quanto custa um banho completo pro meu cachorro? ele é porte grande'],
  ['OUTBOUND', 'O banho do Thor, porte grande, fica R$ 95,00 por banho 🐾'],
  ['INBOUND', 'oi'],
  ['OUTBOUND', 'Oi, Bryan! 😊 Quer que eu já deixe o banho do Thor agendado pra quarta de manhã?'],
];
const MIXED: Line = ['INBOUND', 'pode ser sim, e o saco de ração quanto custa mesmo?'];
const QUOTE_SENT: Line[] = [
  ...BATH_OFFER,
  MIXED,
  ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.QUOTE],
  ['OUTBOUND', 'Já tenho o valor: ração Maximum fica em R$ 80,00. Posso fechar pra você?'],
];
const QUOTE = {
  amountCents: 8000,
  conditions: null,
  expiresAt: '2099-01-01T00:00:00Z',
  item: 'Ração Maximum',
  quantity: '1 saco',
};
const AGENDA: SalesAgendaContext = {
  services: ['Banho porte pequeno', 'Banho porte grande'].map((name, index) => ({
    catalogItemId: agendaCatalogItemId(name),
    name,
    durationMinutes: 30,
    price: 'R$ 95,00',
    offeredSlots: [
      { start: `2026-12-30T1${index}:00:00.000Z`, label: `quarta, 30/12 às 1${index}:00` },
    ],
  })),
  pixHoldMinutes: 30,
  pixKey: 'pix@example.test',
  openReservation: null,
};

async function contextFor(
  lines: readonly Line[],
  extra: Partial<ContextPack> = {},
): Promise<ContextPack> {
  const context = await buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: 'Bryan', relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: lines.map(([direction, body], index) => ({
        direction,
        body,
        sentAt: new Date(Date.UTC(2026, 11, 29, 20, index)),
      })),
    },
    { catalog: { kind: 'unrestricted' }, loadOpenPendencies: async () => [] },
  );
  return { ...context, ...extra };
}

const decisionWith = (reply: string | null, quoteForOwner = false) => ({
  ...(reply === null ? {} : { reply_parts: [reply] }),
  intent: 'FECHAMENTO',
  commercial_stage: 'Em atendimento',
  contact_stage: 'Em atendimento',
  temperature: 'QUENTE',
  signals: [],
  classification_reason: 'Cliente aceitou.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['catalog:owner-approved'],
  knowledge_status: quoteForOwner ? 'GAP' : 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Fechar.',
  proposed_action: quoteForOwner ? 'HANDOFF' : 'REPLY_ONLY',
  handoff: quoteForOwner
    ? { requested: true, reason: 'Preço da ração', reason_code: 'UNCATALOGUED_QUOTE' }
    : { requested: false, reason: null, reason_code: null },
  quote_request: quoteForOwner
    ? {
        item: 'Ração Maximum',
        quantity: '1 saco',
        measurements: null,
        photo_received: false,
        desired_date: null,
      }
    : null,
  memory_updates: [],
  opportunity_updates: [],
});

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('a IA pode vender o que o dono orçou', () => {
  it.each([
    'Fechado! O saco de ração Maximum fica R$ 80,00. Qual horário é melhor pro banho do Thor?',
    'Boa! Então fica a ração por R$ 80,00. Quer que eu já deixe separada?',
    'Show! Ração do Thor por R$ 80,00. Posso separar?',
    'Combinado! O banho do Thor na quarta e a ração Maximum por R$ 80,00. Posso te passar o Pix?',
    'Quer levar a ração Maximum por R$ 80,00 junto com o banho do Thor?',
    'Vou deixar a ração Maximum separada, R$ 80,00. E o banho, qual horário na quarta?',
    '1 saco de ração Maximum por R$ 80,00. Fechamos?',
    'Fechado! O banho do Thor fica R$ 95,00. Qual horário?',
    'Fechado! O banho fica R$ 95,00 e a ração R$ 80,00. Posso agendar pra quarta?',
    'Banho do Thor R$ 95,00 + ração Maximum R$ 80,00. Posso te mandar o Pix?',
  ])('sai como a IA escreveu: %s', async (reply) => {
    const context = await contextFor([...QUOTE_SENT, ['INBOUND', 'beleza']], {
      approved_quote: QUOTE,
    });
    const { decision } = await acceptSalesDecision(async () => decisionWith(reply), context);
    expect(decision.reply_parts.join(' ')).toBe(reply);
  });

  it.each([
    'O banho do Thor fica R$ 80,00.',
    'O banho com ração fica R$ 80,00.',
    'A coleira fica R$ 80,00.',
    'A ração Golden fica R$ 80,00.',
    'A ração da Golden fica R$ 80,00.',
    'O petisco de ração Maximum fica R$ 80,00.',
    'A ração Maximum fica R$ 70,00.',
    'A ração Maximum fica R$ 95,00.',
    'Dois sacos de ração Maximum ficam R$ 80,00.',
    'A ração Maximum fica R$ 80,00 com desconto.',
    'O sinal da ração Maximum fica R$ 80,00.',
    'A ração Maximum fica R$ 80,00 por mês.',
    'O banho e a ração ficam R$ 175,00.',
  ])('continua recusando: %s', async (reply) => {
    const context = await contextFor([...QUOTE_SENT, ['INBOUND', 'beleza']], {
      approved_quote: QUOTE,
    });
    expect(checkCommercialValues(reply, context, false).authorized).toBe(false);
  });

  it('orçamento vencido não é repetido', async () => {
    const context = await contextFor([...QUOTE_SENT, ['INBOUND', 'beleza']], {
      approved_quote: { ...QUOTE, expiresAt: '2020-01-01T00:00:00Z' },
    });
    expect(checkCommercialValues('A ração Maximum fica R$ 80,00.', context, false).authorized).toBe(
      false,
    );
  });
});

describe('o "sim" do agendamento não some com outro assunto na mesma mensagem', () => {
  it('leva a ração ao dono e oferece os horários do banho aceito', async () => {
    const context = await contextFor([...BATH_OFFER, MIXED], { agenda: AGENDA });
    const { decision } = await acceptSalesDecision(async () => decisionWith(null, true), context);
    expect(decision.handoff.reason_code).toBe('UNCATALOGUED_QUOTE');
    expect(decision.reply_parts).toEqual([
      HANDOFF_CUSTOMER_MESSAGES.QUOTE,
      'Pro agendamento, tenho estes horários livres: quarta, 30/12 às 11:00. Qual fica melhor pra você?',
    ]);
  });

  it('sem agenda, pergunta o horário do dia que já foi combinado', async () => {
    const context = await contextFor([...BATH_OFFER, MIXED]);
    const { decision } = await acceptSalesDecision(async () => decisionWith(null, true), context);
    expect(decision.reply_parts.at(-1)).toBe(
      'E pro agendamento, qual horário fica melhor pra você?',
    );
  });

  it('não repete o passo quando a resposta já trata do horário', async () => {
    const context = await contextFor([...BATH_OFFER, ['INBOUND', 'pode ser, e tem Pix?']]);
    const reply = 'Tem sim! Qual horário na quarta fica melhor pro banho?';
    const { decision } = await acceptSalesDecision(async () => decisionWith(reply), context);
    expect(decision.reply_parts.join(' ')).toBe(reply);
  });

  it('pedido de pessoa continua só com a pessoa', async () => {
    const context = await contextFor([
      ...BATH_OFFER,
      ['INBOUND', 'pode ser, mas quero falar com o dono'],
    ]);
    const { decision } = await acceptSalesDecision(
      async () => ({
        ...decisionWith(null, true),
        quote_request: null,
        handoff: { requested: true, reason: 'Quer o dono', reason_code: 'CUSTOMER_ASKED_PERSON' },
      }),
      context,
    );
    expect(decision.reply_parts).toHaveLength(1);
  });

  it('reconhece o aceite que abre a mensagem', () => {
    for (const text of ['sim, e a ração?', 'pode ser sim, e o saco quanto custa?', 'beleza']) {
      expect(startsWithAcceptance(text)).toBe(true);
    }
    for (const text of ['quanto custa a ração?', 'pode ser, mas depois', 'sim, mas não hoje']) {
      expect(startsWithAcceptance(text)).toBe(false);
    }
  });
});

describe('"beleza" depois do preço fecha a venda mesmo quando a trava recusa', () => {
  const refused = async (lines: readonly Line[], extra: Partial<ContextPack>) =>
    rejectedDecisionFallback(await contextFor(lines, extra)).reply_parts;

  it('junta o produto aceito com o horário do banho', async () => {
    expect(
      await refused([...QUOTE_SENT, ['INBOUND', 'beleza']], {
        approved_quote: QUOTE,
        agenda: AGENDA,
      }),
    ).toEqual([
      'Fechado! Ração Maximum já entra no seu pedido.',
      'Pro agendamento, tenho estes horários livres: quarta, 30/12 às 11:00. Qual fica melhor pra você?',
    ]);
  });

  it('sem agendamento em aberto, oferece o Pix', async () => {
    const lines: Line[] = [
      ['INBOUND', 'quanto custa a ração Maximum?'],
      ['OUTBOUND', 'Já tenho o valor: ração Maximum fica em R$ 80,00. Posso fechar pra você?'],
      ['INBOUND', 'beleza'],
    ];
    const pix = {
      label: 'Pix',
      key_type: 'PHONE' as const,
      key: '+5513999990000',
      recipient_name: 'Patinhas',
    };
    expect(await refused(lines, { approved_quote: QUOTE, payment: { pix } })).toEqual([
      'Fechado! Posso te mandar a chave Pix pra garantir seu pedido?',
    ]);
    expect(await refused(lines, { approved_quote: QUOTE, payment: { pix: null } })).toEqual([
      'Fechado! Posso confirmar seu pedido?',
    ]);
  });
});

describe('a mensagem do orçamento convida para comprar', () => {
  it('não conta a validade nem o escopo', () => {
    const text = renderQuoteProposal({
      valueType: 'FINAL',
      amountCents: 8000,
      conditions: null,
      requestSummary: 'Ração Maximum · quantidade 1 saco',
    });
    expect(text).toMatch(
      /^Já tenho o valor: ração Maximum fica em R\$\s80,00\. Posso fechar pra você\?$/,
    );
  });

  it('mantém a condição do dono e a ressalva da estimativa', () => {
    const text = renderQuoteProposal({
      valueType: 'ESTIMATE',
      amountCents: 120000,
      conditions: 'Entrada de 50% no Pix.',
      requestSummary: null,
    });
    expect(text).toContain('Entrada de 50% no Pix.');
    expect(text).toContain('depende da visita e das medidas finais');
    expect(text.endsWith('?')).toBe(true);
    expect(text).not.toMatch(/7 dias|escopo/);
  });
});

describe('preço publicado com próximo passo', () => {
  const ASKED: Line[] = [['INBOUND', 'quanto custa o banho porte grande?']];

  it('leva o serviço com agenda ao agendamento e o "sim" recebe os horários', async () => {
    const reply = publishedPriceReply(await contextFor(ASKED, { agenda: AGENDA }));
    expect(reply).toMatch(/^Banho porte grande custa R\$\s95,00.*\. Posso agendar pra você\?$/);
    const accepted = await contextFor([...ASKED, ['OUTBOUND', reply!], ['INBOUND', 'sim']], {
      agenda: AGENDA,
    });
    expect(acceptedBooking(accepted)).toBe(true);
    expect(bookingAcceptanceReplyParts(accepted).join('\n')).toContain('quarta, 30/12 às 11:00');
  });

  it('sem agenda, convida a fechar', async () => {
    expect(publishedPriceReply(await contextFor(ASKED))).toMatch(/Posso fechar pra você\?$/);
  });
});
