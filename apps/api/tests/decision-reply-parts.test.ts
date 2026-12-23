import type { ClaimedSalesJob } from '@pulso/database';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { customerSlotChoice, formatAgendaPrice } from '../src/sales/agenda.js';
import type { ContextPack, SalesAgendaOpenReservation } from '../src/sales/contracts.js';
import {
  REPLY_PART_LIMIT,
  REPLY_PARTS_LIMIT,
  salesTurnDecisionSchema,
} from '../src/sales/contracts.js';
import {
  HANDOFF_CUSTOMER_MESSAGES,
  outOfScopeDeclineReplyParts,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { salesDecisionOutputSchemaForEve } from '../src/sales/openai.js';

/**
 * Produção de 09/12/2026: o modelo escolheu o horário oferecido ("Pode ser às
 * 11:30 então. Como faço para garantir?") e devolveu a decisão sem
 * `reply_parts`. O schema da Eve aceita o campo ausente, o schema estrito do
 * backend não, e o turno caía no fallback genérico em vez de reservar a vaga.
 *
 * Estes testes alimentam a mesma forma bruta do modelo pelo caminho de
 * parse/normalização do worker (`validateSalesDecision`).
 */

const tenantId = 'b1e55100-0000-4000-8000-000000009902';
const serviceId = 'svc_treinamento';
const slotStart = '2026-12-09T14:30:00.000Z';
const pixKey = '+5513991597588';
/** Formato do template, com o espaço que o Intl usa entre "R$" e o valor. */
const price = formatAgendaPrice(15000);
const reserveTemplate = `Perfeito, reservei quarta, 09/12 às 11:30! Faça o Pix de ${price} para a chave ${pixKey}. A reserva fica segura por 30 minutos.`;
const openReservation: SalesAgendaOpenReservation = {
  id: 'reservation-open',
  catalogItemId: serviceId,
  start: '2026-12-09T12:30:00.000Z',
  label: 'quarta, 09/12 às 09:30',
  status: 'AGUARDANDO_PIX',
  holdExpiresAt: '2026-12-09T13:00:00.000Z',
};
const job = {
  id: 'job-reply-parts',
  tenantId,
  conversationId: 'conversation-reply-parts',
  generation: 1,
} as unknown as ClaimedSalesJob;

function contextWithAgenda(
  overrides: Partial<NonNullable<ContextPack['agenda']>> = {},
  customerMessage = 'Pode ser às 11:30 então. Como faço para garantir?',
): ContextPack {
  return {
    tenant: { id: tenantId, name: 'Blessing Consultoria' },
    contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    motor_rules: [],
    playbook: { version: '0.4', runtime_content: '' },
    contact_memory: [],
    approved_sources: [],
    approved_catalog: [
      { kind: 'SERVICE', name: 'Treinamento', priceCents: 15000, chargedBy: 'por curso completo' },
    ],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      {
        direction: 'INBOUND',
        body: customerMessage,
        sent_at: '2026-12-09T12:12:00.000Z',
        interaction: null,
        media: null,
      },
    ],
    missing_required_fields: [],
    quote_state: null,
    payment: {
      pix: {
        label: 'Pix Blessing',
        key_type: 'PHONE',
        key: pixKey,
        recipient_name: 'Blessing Consultoria',
      },
    },
    handoff_state: 'AI_ACTIVE',
    agenda: {
      services: [
        {
          catalogItemId: serviceId,
          name: 'Treinamento',
          durationMinutes: 60,
          price: formatAgendaPrice(15000),
          offeredSlots: [
            { start: '2026-12-09T12:30:00.000Z', label: 'quarta, 09/12 às 09:30' },
            { start: '2026-12-09T13:30:00.000Z', label: 'quarta, 09/12 às 10:30' },
            { start: slotStart, label: 'quarta, 09/12 às 11:30' },
          ],
        },
      ],
      pixHoldMinutes: 30,
      pixKey,
      openReservation: null,
      ...overrides,
    },
  };
}

/** Decisão como o modelo a devolveu no incidente: tudo, menos `reply_parts`. */
function rawDecisionWithoutReply(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    intent: 'AGENDAMENTO',
    commercial_stage: 'AGENDAMENTO',
    contact_stage: 'Aguardando pagamento',
    temperature: 'QUENTE',
    signals: ['cliente escolheu um horário oferecido'],
    classification_reason: 'Cliente aceitou o horário oferecido pelo backend.',
    owner_summary: 'Cliente quer o treinamento às 11:30 de hoje.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.4'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Enviar preço, chave Pix e prazo da reserva.',
    proposed_action: 'REPLY_ONLY',
    chasing_pending_subject: false,
    quote_request: null,
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

describe('causa: o schema da Eve aceita a decisão sem reply_parts', () => {
  // A Eve reidrata o `outputSchema` com `z.fromJSONSchema` e descarta em
  // silêncio o `final_output` que não passa (eve/dist/src/tools/schema.js,
  // `toInputSchema`; harness/tool-loop.js, `extractFinalOutput`).
  const eveJsonSchema = salesDecisionOutputSchemaForEve(contextWithAgenda());
  const eveSchema = z.fromJSONSchema(eveJsonSchema as never) as z.ZodType;

  it('a decisão sem reply_parts chega ao backend e o schema estrito a recusa por invalid_type', () => {
    const raw = rawDecisionWithoutReply();
    expect(eveSchema.safeParse(raw).success).toBe(true);
    const strict = salesTurnDecisionSchema.safeParse(raw);
    expect(strict.success).toBe(false);
    expect(strict.error?.issues.map((issue) => [issue.path.join('.'), issue.code])).toEqual([
      ['reply_parts', 'invalid_type'],
    ]);
  });

  it('a bolha acima de 600 caracteres passa na Eve e só o backend conhece o limite', () => {
    const raw = { ...rawDecisionWithoutReply(), reply_parts: ['a '.repeat(400).trim()] };
    expect(eveSchema.safeParse(raw).success).toBe(true);
    expect(salesTurnDecisionSchema.safeParse(raw).success).toBe(false);
  });

  it('exigir reply_parts no schema da Eve faria a Eve descartar a decisão inteira', () => {
    const strictEve = z.fromJSONSchema({
      ...eveJsonSchema,
      required: [...(eveJsonSchema.required as string[]), 'reply_parts'],
    } as never) as z.ZodType;
    expect(strictEve.safeParse(rawDecisionWithoutReply()).success).toBe(false);
  });
});

describe('decisão sem reply_parts', () => {
  it('aceita a escolha de um horário oferecido e usa o template da reserva com Pix', () => {
    const decision = validateSalesDecision(
      rawDecisionWithoutReply({
        agendaAction: { type: 'reserve', catalogItemId: serviceId, slotStart },
      }),
      contextWithAgenda(),
    );

    // Texto do template existente: só o horário oferecido, o preço do catálogo e
    // a chave Pix do Context Pack. Nenhum valor novo é criado.
    expect(decision.reply_parts).toEqual([reserveTemplate]);
    expect(decision.agendaAction).toEqual({ type: 'reserve', catalogItemId: serviceId, slotStart });
    expect(decision.contact_stage).toBe('Aguardando pagamento');
  });

  it('aceita o reagendamento de uma reserva aberta sem reply_parts', () => {
    const decision = validateSalesDecision(
      rawDecisionWithoutReply({
        agendaAction: { type: 'reschedule', catalogItemId: serviceId, slotStart },
      }),
      contextWithAgenda({ openReservation }),
    );

    expect(decision.reply_parts).toEqual([
      'Troquei sua reserva de quarta, 09/12 às 09:30 para quarta, 09/12 às 11:30.',
      `Faça o Pix de ${price} para a chave ${pixKey}. A reserva fica segura por 30 minutos.`,
    ]);
  });

  it.each([
    'Pode ser às 11:30 então. Como faço para garantir?',
    'Quero reservar o horário das 11:30 de hoje para o treinamento.',
    'às 11h30',
  ])('reserva o horário oferecido que o cliente escolheu, sem agendaAction: %s', (message) => {
    const decision = validateSalesDecision(
      rawDecisionWithoutReply(),
      contextWithAgenda({}, message),
    );

    expect(decision.agendaAction).toEqual({ type: 'reserve', catalogItemId: serviceId, slotStart });
    expect(decision.reply_parts).toEqual([reserveTemplate]);
    expect(decision.proposed_action).toBe('REPLY_ONLY');
  });

  it('o REQUEST_QUOTE do modelo não vira reserva pela mensagem do cliente', () => {
    // A escolha deduzida do texto nunca passa por cima de um pedido de
    // orçamento do modelo: o turno segue o orçamento fora do catálogo.
    const decision = validateSalesDecision(
      rawDecisionWithoutReply({ proposed_action: 'REQUEST_QUOTE' }),
      contextWithAgenda(),
    );

    expect(decision.agendaAction).toBeUndefined();
    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    expect(decision.handoff.reason_code).toBe('UNCATALOGUED_QUOTE');
  });

  it.each([
    ['horário fora da oferta', 'Pode ser às 15:00?'],
    ['pergunta sem aceite', 'Tem às 11:30?'],
    ['negação', 'Não posso às 11:30'],
    ['dois horários', 'Pode ser às 10:30 ou às 11:30'],
    ['sem horário', 'Como faço para garantir?'],
    ['recusa', 'Às 11:30 fica difícil, quero outro horário'],
  ])('não reserva nada sem escolha inequívoca (%s)', (_case, message) => {
    expect(() =>
      validateSalesDecision(rawDecisionWithoutReply(), contextWithAgenda({}, message)),
    ).toThrow(RejectedDecisionError);
  });

  it.each([
    // Revisão da rodada 3: recusa, comparação, outro dia e pergunta.
    'Às 11:30 fica difícil, quero outro horário',
    'Impossível às 11:30, prefiro à tarde',
    'Prefiro depois das 11:30',
    'Quero antes das 11:30',
    'Pode ser quinta às 11:30?',
    'Às 11:30 eu tenho reunião, ok?',
    'às 11:30?',
    // Cada guarda isolada.
    'Pode ser quinta às 11:30',
    'Pode ser amanhã às 11:30',
    'Pode ser às 11:30 do dia 10/12',
    'Às 11:30 eu tenho aula',
    'Pode ser às 11:30?',
  ])('customerSlotChoice não deduz escolha de "%s"', (message) => {
    expect(customerSlotChoice(contextWithAgenda({}, message))).toBeNull();
  });

  it.each([
    'Pode ser às 11:30 então. Como faço para garantir?',
    'Quero reservar o horário das 11:30 de hoje para o treinamento.',
    'Pode ser quarta às 11:30',
    'Pode ser às 11:30 do dia 09/12',
    'Fico com 11:30',
    '11:30 está ótimo',
    'Reserva 11:30',
    'Quero às 11:30',
    'às 11h30',
  ])('customerSlotChoice aceita a escolha explícita "%s"', (message) => {
    expect(customerSlotChoice(contextWithAgenda({}, message))).toEqual({
      type: 'reserve',
      catalogItemId: serviceId,
      slotStart,
    });
  });

  it('não deduz escolha quando já existe reserva aberta', () => {
    expect(() =>
      validateSalesDecision(rawDecisionWithoutReply(), contextWithAgenda({ openReservation })),
    ).toThrow(RejectedDecisionError);
  });

  it('não repete preço nem promete horário quando a agendaAction não foi oferecida', () => {
    const context = contextWithAgenda();

    expect(() =>
      validateSalesDecision(
        rawDecisionWithoutReply({
          agendaAction: {
            type: 'reserve',
            catalogItemId: serviceId,
            slotStart: '2026-12-09T16:30:00.000Z',
          },
        }),
        context,
      ),
    ).toThrow(RejectedDecisionError);
    expect(() =>
      validateSalesDecision(
        rawDecisionWithoutReply({
          agendaAction: { type: 'reserve', catalogItemId: 'svc_inexistente', slotStart },
        }),
        context,
      ),
    ).toThrow(RejectedDecisionError);
  });

  it.each([
    ['completo', []],
    ['incompleto', ['medidas']],
  ])('REQUEST_QUOTE sem reply_parts (%s) vira o orçamento fora do catálogo', (_case, missing) => {
    // Forma do smoke de 09/12/2026: ação de orçamento, Handoff falso, sem pedido.
    const decision = validateSalesDecision(
      rawDecisionWithoutReply({
        proposed_action: 'REQUEST_QUOTE',
        missing_required_fields: missing,
      }),
      contextWithAgenda({}, 'Quanto fica um treinamento para 30 pessoas na minha empresa?'),
    );

    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.handoff).toEqual({
      requested: true,
      reason: 'Cliente pediu orçamento',
      reason_code: 'UNCATALOGUED_QUOTE',
    });
    expect(decision.agendaAction).toBeUndefined();
    // O pedido de orçamento abre a Pendência `QUOTE_REQUEST` (bateria BL-019);
    // o Handoff não abre uma segunda Pendência para o mesmo assunto.
    expect(
      handoffPendencyForDecision(decision, job, undefined, { quoteRequestOpened: true }),
    ).toBeNull();
  });

  it('recusa sem reply_parts quando a ação não tem fala determinística', () => {
    expect(() =>
      validateSalesDecision(rawDecisionWithoutReply(), contextWithAgenda({}, 'Oi, tudo bem?')),
    ).toThrow(RejectedDecisionError);
  });
});

describe('reply_parts acima dos limites do schema estrito', () => {
  function decisionWithParts(reply_parts: unknown): Record<string, unknown> {
    return {
      ...rawDecisionWithoutReply(),
      reply_parts,
    };
  }

  it('divide uma bolha acima de 600 caracteres em vez de recusar o turno', () => {
    const longText = Array.from({ length: 140 }, (_, index) => `palavra${index}`).join(' ');
    expect(longText.length).toBeGreaterThan(REPLY_PART_LIMIT);

    const decision = validateSalesDecision(decisionWithParts([longText]), contextWithAgenda());

    expect(decision.reply_parts.length).toBeGreaterThan(1);
    expect(decision.reply_parts.every((part) => part.length <= REPLY_PART_LIMIT)).toBe(true);
    // O conteúdo inteiro continua lá, na mesma ordem (o reparo de estilo só
    // capitaliza a primeira letra de cada bolha).
    expect(decision.reply_parts.join(' ').toLowerCase()).toBe(longText.toLowerCase());
  });

  it('mantém no máximo três bolhas quando o texto excede o limite do turno', () => {
    const longText = Array.from({ length: 900 }, (_, index) => `palavra${index}`).join(' ');

    const decision = validateSalesDecision(decisionWithParts([longText]), contextWithAgenda());

    expect(decision.reply_parts).toHaveLength(REPLY_PARTS_LIMIT);
    expect(decision.reply_parts.every((part) => part.length <= REPLY_PART_LIMIT)).toBe(true);
    expect(decision.reply_parts[0]!.toLowerCase().startsWith('palavra0 palavra1')).toBe(true);
  });

  it('junta a quarta bolha do modelo na terceira com ponto, sem emendar as frases', () => {
    const decision = validateSalesDecision(
      decisionWithParts([
        'Oi Fernanda, boa noite!',
        'Sobre cartão: aceitamos sim',
        'Aceitamos Pix e cartão',
        'Me diz o nome do pet pra eu anotar no pedido',
      ]),
      contextWithAgenda(),
    );

    const joined = decision.reply_parts.join(' ');
    expect(joined).toContain('Pix e cartão. Me diz');
    expect(joined).not.toContain('cartão Me diz');
  });

  it('aceita texto solto no lugar da lista e descarta item vazio', () => {
    const decision = validateSalesDecision(
      decisionWithParts('Consigo sim, qual horário fica melhor?'),
      contextWithAgenda(),
    );

    expect(decision.reply_parts).toEqual(['Consigo sim, qual horário fica melhor?']);

    const withEmpty = validateSalesDecision(
      decisionWithParts(['  ', 'Consigo sim, qual horário fica melhor?']),
      contextWithAgenda(),
    );
    expect(withEmpty.reply_parts).toEqual(['Consigo sim, qual horário fica melhor?']);
  });
});

describe('recusa fora do escopo determinística em português correto', () => {
  function declineContext(name: string, businessSummary: string): ContextPack {
    return {
      tenant: { id: tenantId, name },
      company_configuration: { businessSummary },
    } as unknown as ContextPack;
  }

  function expectCleanDecline(parts: string[]): string {
    const joined = parts.join(' ');
    expect(joined).not.toMatch(/[,;:]\./);
    expect(joined).not.toMatch(/\s(?:e|ou|de|da|do|em|com|para|na|no)\./i);
    expect(joined).not.toMatch(/[,;:]$/m);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(140);
    return joined;
  }

  it('resumo sem o nome no começo: "atua no ramo de" sai e o corte não deixa vírgula antes do ponto', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext(
        'Blessing Consultoria',
        'Atua no ramo de segurança do trabalho e oferece treinamentos, consultorias e laudos.',
      ),
    );

    const joined = expectCleanDecline(parts);
    expect(joined).not.toContain('atua');
    expect(joined).toContain('trabalha com segurança do trabalho');
  });

  it('resumo com o nome no começo: mesma saída limpa, sem "atua" depois de "trabalha com"', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext(
        'Blessing Consultoria',
        'A Blessing Consultoria atua no ramo de segurança do trabalho e oferece treinamentos, consultorias e laudos.',
      ),
    );

    const joined = expectCleanDecline(parts);
    expect(joined).not.toContain('atua');
    expect(joined).toContain('trabalha com segurança do trabalho');
  });

  it('corte dentro de uma lista termina em palavra inteira, sem pontuação pendurada', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext(
        'Blessing Consultoria',
        'Oferece treinamentos, consultorias, laudos, perícias, auditorias e programas de prevenção para empresas de todos os portes.',
      ),
    );

    const joined = expectCleanDecline(parts);
    expect(joined).toContain('trabalha com treinamentos');
  });

  it('sigla inicial do ramo continua em maiúsculas depois de tirar o verbo', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext(
        'Blessing Consultoria',
        'Oferece EPI e treinamentos de segurança do trabalho para empresas.',
      ),
    );

    expect(expectCleanDecline(parts)).toContain('trabalha com EPI');
  });

  it('nome seguido de "é uma empresa de" sai inteiro, sem repetir o nome', () => {
    // O nome do resumo é mais curto que o nome da empresa, então quem tira o
    // nome é o lookahead de verbo em `stripLeadingDeclineVerbPhrase` — onde o
    // `\b` ASCII não casava depois do "é" acentuado.
    const parts = outOfScopeDeclineReplyParts(
      declineContext('Blessing Consultoria', 'Blessing é uma empresa de treinamentos.'),
    );

    const joined = expectCleanDecline(parts);
    expect(joined).toContain('trabalha com treinamentos.');
    expect(joined).not.toContain('blessing é');
    expect(joined).not.toContain('é uma empresa');
  });

  it('empresa chamada exatamente como no resumo: "é uma empresa de" também sai', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext('Blessing', 'Blessing é uma empresa de treinamentos.'),
    );

    expect(expectCleanDecline(parts)).toContain('trabalha com treinamentos.');
  });

  it('corte de orçamento dentro do parêntese corta antes do "("', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext(
        'Volt',
        'Instalação elétrica residencial e predial (norma NR-10 certificação completa para condomínios).',
      ),
    );

    const joined = expectCleanDecline(parts);
    expect(joined).toContain('trabalha com instalação elétrica residencial e predial.');
    expect(joined).not.toContain('(');
  });

  it('parêntese final do ramo fica balanceado na recusa', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext('Elétrica Silva', 'Instalação elétrica residencial (NR-10).'),
    );

    const joined = expectCleanDecline(parts);
    expect(joined).toContain('trabalha com instalação elétrica residencial (NR-10).');
  });

  it('"E-commerce" inicial não perde o "e-" ao tirar o verbo', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext('Loja Fit', 'E-commerce de roupas femininas.'),
    );

    const joined = expectCleanDecline(parts);
    expect(joined).toContain('trabalha com e-commerce de roupas femininas.');
    expect(joined).not.toContain('trabalha com commerce');
  });

  it('ramo vazio depois da limpeza cai na recusa só com o nome', () => {
    const parts = outOfScopeDeclineReplyParts(
      declineContext('Blessing Consultoria', 'Atua no ramo de.'),
    );

    expect(parts.join(' ')).toContain('Esse serviço a Blessing Consultoria não faz.');
    expect(parts.join(' ')).not.toContain('trabalha com');
  });
});
