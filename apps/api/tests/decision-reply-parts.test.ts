import { describe, expect, it } from 'vitest';
import { formatAgendaPrice } from '../src/sales/agenda.js';
import type { ContextPack } from '../src/sales/contracts.js';
import { REPLY_PART_LIMIT, REPLY_PARTS_LIMIT } from '../src/sales/contracts.js';
import {
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';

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

function contextWithAgenda(overrides: Partial<ContextPack['agenda']> = {}): ContextPack {
  return {
    tenant: { id: tenantId, name: 'Blessing Consultoria' },
    contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    motor_rules: [],
    playbook: { version: '0.4', runtime_content: '' },
    contact_memory: [],
    approved_sources: [],
    approved_catalog: [{ kind: 'SERVICE', name: 'Treinamento', priceCents: 15000, unit: 'COURSE' }],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      {
        direction: 'INBOUND',
        body: 'Pode ser às 11:30 então. Como faço para garantir?',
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
    expect(decision.reply_parts).toEqual([
      `Perfeito, reservei quarta, 09/12 às 11:30! Faça o Pix de ${price} para a chave ${pixKey}. A reserva fica segura por 30 minutos.`,
    ]);
    expect(decision.agendaAction).toEqual({
      type: 'reserve',
      catalogItemId: serviceId,
      slotStart,
    });
    expect(decision.contact_stage).toBe('Aguardando pagamento');
  });

  it('aceita o reagendamento de uma reserva aberta sem reply_parts', () => {
    const decision = validateSalesDecision(
      rawDecisionWithoutReply({
        agendaAction: { type: 'reschedule', catalogItemId: serviceId, slotStart },
      }),
      contextWithAgenda({
        openReservation: {
          id: 'reservation-open',
          catalogItemId: serviceId,
          start: '2026-12-09T12:30:00.000Z',
          label: 'quarta, 09/12 às 09:30',
          status: 'AGUARDANDO_PIX',
          holdExpiresAt: '2026-12-09T13:00:00.000Z',
        },
      }),
    );

    expect(decision.reply_parts).toEqual([
      'Troquei sua reserva de quarta, 09/12 às 09:30 para quarta, 09/12 às 11:30.',
      `Faça o Pix de ${price} para a chave ${pixKey}. A reserva fica segura por 30 minutos.`,
    ]);
  });

  it('aceita REQUEST_QUOTE sem reply_parts com a fala fixa do orçamento', () => {
    const decision = validateSalesDecision(
      rawDecisionWithoutReply({ proposed_action: 'REQUEST_QUOTE' }),
      contextWithAgenda(),
    );

    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
  });

  it('não repete preço nem promete horário quando o slot não foi oferecido', () => {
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

  it('recusa sem reply_parts quando a ação não tem fala determinística', () => {
    expect(() => validateSalesDecision(rawDecisionWithoutReply(), contextWithAgenda())).toThrow(
      RejectedDecisionError,
    );
  });

  it('não usa a fala fixa do orçamento quando o pedido está incompleto', () => {
    expect(() =>
      validateSalesDecision(
        rawDecisionWithoutReply({
          proposed_action: 'REQUEST_QUOTE',
          missing_required_fields: ['medidas'],
        }),
        contextWithAgenda(),
      ),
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
