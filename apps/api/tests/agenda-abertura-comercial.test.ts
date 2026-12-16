import { describe, expect, it } from 'vitest';
import { formatAgendaPrice } from '../src/sales/agenda.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { validateSalesDecision } from '../src/sales/decision.js';

/**
 * Revisão da rodada 7c: com `agendaAction`, o texto do modelo é substituído
 * pelo template do backend, mas uma abertura curta da IA (A11) sobrevive no
 * worker. A abertura não pode carregar preço, pagamento, garantia, prazo ou
 * Pix sem fonte. Antes da trava ela era enviada junto com a reserva.
 */

const tenantId = 'b1e55100-0000-4000-8000-000000009903';
const serviceId = 'svc_treinamento';
const slotStart = '2026-12-09T14:30:00.000Z';
const pixKey = '+5513991597588';

function contextWithAgenda(): ContextPack {
  return {
    tenant: { id: tenantId, name: 'Blessing Consultoria' },
    contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    motor_rules: [],
    playbook: { version: '0.4', runtime_content: '' },
    contact_memory: [],
    approved_sources: [],
    approved_catalog: [
      { kind: 'SERVICE', name: 'Treinamento', priceCents: 15_000, chargedBy: 'por curso completo' },
    ],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      {
        direction: 'INBOUND',
        body: 'Pode ser às 11:30. Como faço para garantir?',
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
          price: formatAgendaPrice(15_000),
          offeredSlots: [{ start: slotStart, label: 'quarta, 09/12 às 11:30' }],
        },
      ],
      pixHoldMinutes: 30,
      pixKey,
      openReservation: null,
    },
  };
}

function decision(replyParts: string[]): SalesTurnDecision {
  return {
    reply_parts: replyParts,
    intent: 'AGENDAMENTO',
    commercial_stage: 'AGENDAMENTO',
    contact_stage: 'Em atendimento',
    temperature: 'QUENTE',
    signals: ['cliente escolheu um horário'],
    classification_reason: 'Cliente aceitou o horário oferecido.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.4'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Reservar o horário e aguardar o Pix.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    agendaAction: { type: 'reserve', catalogItemId: serviceId, slotStart },
    memory_updates: [],
    opportunity_updates: [],
  };
}

describe('abertura da IA junto do template da agenda (revisão 7c)', () => {
  it.each(['Custa só R$ 99,00!', 'Recebi seu dinheiro!', 'Garantia vitalícia!', 'Entrega amanhã!'])(
    'não deixa a abertura comercial "%s" sobreviver ao template',
    (opener) => {
      const accepted = validateSalesDecision(decision([opener]), contextWithAgenda());
      expect(accepted.agendaAction).toEqual({
        type: 'reserve',
        catalogItemId: serviceId,
        slotStart,
      });
      expect(accepted.reply_parts.join(' ')).not.toContain(opener);
    },
  );

  it('mantém uma abertura curta que não fala de valor, pagamento ou prazo', () => {
    const accepted = validateSalesDecision(decision(['Fechado.']), contextWithAgenda());
    expect(accepted.reply_parts).toEqual(['Fechado.']);
    expect(accepted.agendaAction).toEqual({ type: 'reserve', catalogItemId: serviceId, slotStart });
  });
});
