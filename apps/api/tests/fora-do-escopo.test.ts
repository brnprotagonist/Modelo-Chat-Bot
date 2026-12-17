import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { ContextPack } from '../src/sales/contracts.js';
import { salesTurnDecisionSchema } from '../src/sales/contracts.js';
import {
  contactStageForDecision,
  HANDOFF_CUSTOMER_MESSAGES,
  validateSalesDecision,
} from '../src/sales/decision.js';
import {
  salesDecisionOutputSchemaForEve,
  salesDecisionSchemaForContext,
  salesInstructions,
} from '../src/sales/openai.js';

/**
 * Pedido claramente fora do ramo da empresa (caso real de 17/12/2026 na
 * Blessing Consultoria: "lavagem de carro" depois de um orçamento de EPI de
 * R$ 200) e número errado não viram Pendência nem promessa de retorno. O
 * modelo marca `out_of_scope`; o backend derruba orçamento/Handoff, mantém a
 * Etapa e troca a fala de espera pela recusa curta. Na dúvida, ou com item
 * do Playbook/catálogo, o orçamento fora do catálogo continua como hoje.
 */

function message(direction: 'INBOUND' | 'OUTBOUND', body: string, minute: number) {
  return {
    direction,
    body,
    sent_at: new Date(Date.UTC(2026, 11, 17, 13, minute)).toISOString(),
    interaction: null,
    media: null,
  };
}

/** Blessing depois do orçamento de EPI enviado: conversa já começada. */
function blessingContext(lastInbound: string): ContextPack {
  return {
    tenant: { id: 'tenant-blessing', name: 'Blessing Consultoria' },
    contact: { name: 'Cliente', relationship: 'KNOWN_CONTACT', stage: 'Orçamento enviado' },
    company_configuration: {
      businessSummary: 'Consultoria e treinamentos de segurança do trabalho.',
      pricingPolicy: 'QUOTE_REQUIRED',
      requiredCustomerData: 'Nome da empresa.',
      handoffRules: 'Orçamento com uma pessoa.',
      source: 'OWNER_PUBLISHED',
    },
    motor_rules: [],
    playbook: {
      version: '1.0',
      runtime_content:
        '# Playbook\n\n## Identidade\nConsultoria de segurança do trabalho.\n\n## Serviços\nLevantamento de EPI e treinamentos.',
    },
    contact_memory: [],
    approved_sources: [],
    approved_catalog: [
      {
        kind: 'SERVICE',
        name: 'Levantamento de EPI',
        priceCents: 20000,
        chargedBy: 'por levantamento',
      },
    ],
    opportunity_summary: 'Cliente pediu levantamento de EPI.',
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      message('INBOUND', 'Oi, preciso de um levantamento de EPI', 0),
      message('OUTBOUND', 'Consigo te ajudar com o levantamento. Quantas pessoas são?', 1),
      message('INBOUND', lastInbound, 2),
    ],
    missing_required_fields: [],
    quote_state: { status: 'SENT' },
    approved_quote: null,
    open_pendencies: [],
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
  } as unknown as ContextPack;
}

function decision(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    reply_parts: ['Um momento, vou avaliar com a equipe e já te retorno com o valor.'],
    intent: 'ORCAMENTO',
    commercial_stage: 'Orçamento enviado',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: ['cliente pediu orçamento de lavagem de carro'],
    classification_reason: 'Teste fora do escopo.',
    owner_summary: 'Cliente pediu lavagem de carro depois do orçamento de EPI.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Seguir a conversa.',
    proposed_action: 'REQUEST_QUOTE',
    chasing_pending_subject: false,
    quote_request: {
      item: 'Lavagem de carro',
      quantity: '1',
      measurements: null,
      photo_received: false,
      desired_date: null,
    },
    handoff: {
      requested: true,
      reason: 'Orçamento fora do catálogo',
      reason_code: 'UNCATALOGUED_QUOTE',
    },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

const CAR_WASH = 'tá bom, e o orçamento de uma lavagem de carro? quanto custa?';

describe('out_of_scope derruba orçamento, Handoff e promessa de retorno', () => {
  it('REQUEST_QUOTE fora do ramo vira só resposta, sem pendência, sem mudar a Etapa', () => {
    const accepted = validateSalesDecision(
      decision({ out_of_scope: true }),
      blessingContext(CAR_WASH),
    );

    expect(accepted.proposed_action).toBe('REPLY_ONLY');
    expect(accepted.handoff).toEqual({ requested: false, reason: null, reason_code: null });
    expect(accepted.quote_request ?? null).toBeNull();
    expect(accepted.agendaAction ?? null).toBeNull();
    const reply = accepted.reply_parts.join(' ');
    expect(reply).not.toContain('vou avaliar com a equipe');
    expect(reply).not.toContain('já te retorno');
    expect(reply).toContain('não faz por aqui');
    expect(reply).toContain('Blessing Consultoria');
    expect(reply).toContain('segurança do trabalho');
    expect(reply).toContain('Posso te ajudar');
    for (const part of accepted.reply_parts) expect(part.length).toBeLessThanOrEqual(140);
    // A Etapa fica onde estava (Orçamento enviado), nem volta nem vira Sem interesse.
    expect(accepted.contact_stage).toBe('Orçamento enviado');
    expect(contactStageForDecision(accepted)).toBeNull();
  });

  it('HANDOFF fora do ramo também vira só resposta', () => {
    const accepted = validateSalesDecision(
      decision({
        out_of_scope: true,
        proposed_action: 'HANDOFF',
        reply_parts: ['Já deixei seu pedido com o responsável, ele te responde por aqui em breve.'],
        handoff: {
          requested: true,
          reason: 'Orçamento fora do catálogo',
          reason_code: 'UNCATALOGUED_QUOTE',
        },
        quote_request: null,
      }),
      blessingContext(CAR_WASH),
    );

    expect(accepted.proposed_action).toBe('REPLY_ONLY');
    expect(accepted.handoff.requested).toBe(false);
    expect(accepted.reply_parts.join(' ')).toContain('não faz por aqui');
    expect(accepted.reply_parts.join(' ')).not.toContain('responsável');
  });

  it('resposta só com saudação fora do ramo recebe a recusa, não a continuação', () => {
    const accepted = validateSalesDecision(
      decision({ out_of_scope: true, reply_parts: ['Oi! Tudo bem?'] }),
      blessingContext(CAR_WASH),
    );

    const reply = accepted.reply_parts.join(' ');
    expect(reply).toContain('não faz por aqui');
    expect(reply).not.toContain('Pode continuar');
    expect(reply).not.toMatch(/\boi\b|tudo bem/i);
  });

  it('resposta vazia fora do ramo recebe a recusa curta do backend', () => {
    const accepted = validateSalesDecision(
      decision({ out_of_scope: true, reply_parts: [] }),
      blessingContext(CAR_WASH),
    );

    expect(accepted.proposed_action).toBe('REPLY_ONLY');
    expect(accepted.quote_request ?? null).toBeNull();
    expect(accepted.reply_parts.join(' ')).toContain('não faz por aqui');
    expect(accepted.reply_parts.join(' ')).not.toContain('vou avaliar');
  });

  it('recusa boa do modelo é mantida como está', () => {
    const good =
      'Esse serviço a gente não faz por aqui. A Blessing trabalha com segurança do trabalho e EPI. Posso te ajudar com algo nessa área?';
    const accepted = validateSalesDecision(
      decision({
        out_of_scope: true,
        proposed_action: 'REPLY_ONLY',
        reply_parts: [good],
        quote_request: null,
        handoff: { requested: false, reason: null, reason_code: null },
      }),
      blessingContext(CAR_WASH),
    );

    expect(accepted.reply_parts).toEqual([good]);
    expect(accepted.proposed_action).toBe('REPLY_ONLY');
  });

  it('número errado: recusa breve do modelo fica, sem pendência nem Sem interesse', () => {
    const wrongNumber = 'acho que errei o número, desculpa';
    const accepted = validateSalesDecision(
      decision({
        out_of_scope: true,
        proposed_action: 'REPLY_ONLY',
        reply_parts: [
          'Tranquilo, sem problema! Acho que você chamou outra empresa. Se precisar de segurança do trabalho, posso ajudar por aqui.',
        ],
        contact_stage: 'Sem interesse',
        quote_request: null,
        handoff: { requested: false, reason: null, reason_code: null },
      }),
      blessingContext(wrongNumber),
    );

    expect(accepted.proposed_action).toBe('REPLY_ONLY');
    expect(accepted.handoff.requested).toBe(false);
    expect(accepted.contact_stage).toBe('Orçamento enviado');
    expect(contactStageForDecision(accepted)).toBeNull();
    expect(accepted.reply_parts.join(' ')).toContain('outra empresa');
  });

  it('sem resumo do ramo, a recusa usa só o nome da empresa', () => {
    const context = blessingContext(CAR_WASH);
    delete (context as { company_configuration?: unknown }).company_configuration;
    const accepted = validateSalesDecision(decision({ out_of_scope: true }), context);

    const reply = accepted.reply_parts.join(' ');
    expect(reply).toContain('Blessing Consultoria');
    expect(reply).toContain('não faz');
    expect(reply).not.toContain('vou avaliar com a equipe');
  });
});

/** Contexto com o orçamento de EPI já aprovado/enviado nesta conversa. */
function withSentEpiQuote(context: ContextPack): ContextPack {
  return {
    ...context,
    quote_state: { status: 'SENT' },
    approved_quote: {
      amountCents: 20000,
      conditions: null,
      expiresAt: new Date(Date.UTC(2027, 0, 1)).toISOString(),
      item: 'Levantamento de EPI',
      quantity: null,
    },
  } as unknown as ContextPack;
}

describe('out_of_scope errado não suprime pedido legítimo', () => {
  it('item do catálogo marcado out_of_scope mantém REQUEST_QUOTE', () => {
    const accepted = validateSalesDecision(
      decision({
        out_of_scope: true,
        reply_parts: ['Um momento, vou avaliar com a equipe e já te retorno com o valor.'],
        quote_request: {
          item: 'Levantamento de EPI',
          quantity: '10 pessoas',
          measurements: null,
          photo_received: false,
          desired_date: null,
        },
      }),
      blessingContext('E quanto fica o levantamento de EPI para 10 pessoas?'),
    );

    expect(accepted.out_of_scope).toBe(false);
    expect(accepted.proposed_action).toBe('REQUEST_QUOTE');
    expect(accepted.handoff).toEqual(
      expect.objectContaining({ requested: true, reason_code: 'UNCATALOGUED_QUOTE' }),
    );
    expect(accepted.quote_request?.item).toBe('Levantamento de EPI');
    expect(accepted.reply_parts.join(' ')).not.toContain('não faz por aqui');
  });

  it('CUSTOMER_ASKED_PERSON marcado out_of_scope mantém o Handoff', () => {
    const accepted = validateSalesDecision(
      decision({
        out_of_scope: true,
        proposed_action: 'HANDOFF',
        reply_parts: ['Já deixei seu pedido com o responsável, ele te responde por aqui em breve.'],
        handoff: {
          requested: true,
          reason: 'Cliente pediu uma pessoa',
          reason_code: 'CUSTOMER_ASKED_PERSON',
        },
        quote_request: null,
      }),
      blessingContext('posso falar com uma pessoa sobre o levantamento de EPI?'),
    );

    expect(accepted.out_of_scope).toBe(false);
    expect(accepted.proposed_action).toBe('HANDOFF');
    expect(accepted.handoff).toEqual(
      expect.objectContaining({ requested: true, reason_code: 'CUSTOMER_ASKED_PERSON' }),
    );
    expect(accepted.reply_parts.join(' ')).toContain('responsável');
    expect(accepted.reply_parts.join(' ')).not.toContain('não faz por aqui');
  });

  it('pedido do mesmo escopo do orçamento enviado repete o valor, sem recusa', () => {
    const accepted = validateSalesDecision(
      decision({
        out_of_scope: true,
        quote_request: {
          item: 'Levantamento de EPI',
          quantity: null,
          measurements: null,
          photo_received: false,
          desired_date: null,
        },
      }),
      withSentEpiQuote(blessingContext('e o orçamento do levantamento de EPI, quanto fica?')),
    );

    const reply = accepted.reply_parts.join(' ');
    expect(reply).toMatch(/R\$\s*200,00/);
    expect(reply).not.toContain('não faz por aqui');
    expect(accepted.quote_request ?? null).toBeNull();
    expect(accepted.handoff.requested).toBe(false);
  });

  it('pedido sem relação com o orçamento enviado continua recusado, sem repetir o valor', () => {
    const accepted = validateSalesDecision(
      decision({ out_of_scope: true }),
      withSentEpiQuote(blessingContext(CAR_WASH)),
    );

    const reply = accepted.reply_parts.join(' ');
    expect(reply).toContain('não faz por aqui');
    expect(reply).not.toMatch(/R\$\s*200,00/);
    expect(reply).not.toContain('200');
    expect(accepted.proposed_action).toBe('REPLY_ONLY');
  });
});

describe('sem out_of_scope, o comportamento atual não muda', () => {
  it('ausente: orçamento do ramo sem preço continua REQUEST_QUOTE com a fala fixa', () => {
    const accepted = validateSalesDecision(
      decision({
        reply_parts: ['Um momento, vou avaliar com a equipe e já te retorno com o valor.'],
        quote_request: {
          item: 'Laudo de insalubridade',
          quantity: '20 funcionários',
          measurements: null,
          photo_received: false,
          desired_date: null,
        },
      }),
      blessingContext('E o orçamento de um laudo de insalubridade para 20 funcionários?'),
    );

    expect(accepted.proposed_action).toBe('REQUEST_QUOTE');
    expect(accepted.handoff).toEqual(
      expect.objectContaining({ requested: true, reason_code: 'UNCATALOGUED_QUOTE' }),
    );
    expect(accepted.quote_request?.item).toBe('Laudo de insalubridade');
    expect(accepted.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
  });

  it('false: HANDOFF UNCATALOGUED_QUOTE continua HANDOFF', () => {
    const accepted = validateSalesDecision(
      decision({
        out_of_scope: false,
        proposed_action: 'HANDOFF',
        reply_parts: ['Um momento, vou avaliar com a equipe e já te retorno com o valor.'],
        quote_request: null,
      }),
      blessingContext('Quanto fica um laudo de insalubridade?'),
    );

    expect(accepted.proposed_action).toBe('HANDOFF');
    expect(accepted.handoff).toEqual(
      expect.objectContaining({ requested: true, reason_code: 'UNCATALOGUED_QUOTE' }),
    );
  });
});

describe('contrato, schemas do modelo e prompts ensinam out_of_scope', () => {
  it('o schema estrito aceita out_of_scope presente e ausente (decisões antigas)', () => {
    const base = decision({
      quote_request: null,
      handoff: { requested: false, reason: null, reason_code: null },
    });
    expect(salesTurnDecisionSchema.safeParse(base).success).toBe(true);
    expect(salesTurnDecisionSchema.safeParse({ ...base, out_of_scope: true }).success).toBe(true);
    expect(salesTurnDecisionSchema.safeParse({ ...base, out_of_scope: 'sim' }).success).toBe(false);
  });

  it('os schemas enviados ao modelo incluem out_of_scope booleano', () => {
    const modelSchema = salesDecisionSchemaForContext({
      playbook: { version: '1.0' },
      approved_sources: [],
    });
    expect(modelSchema.shape).toHaveProperty('out_of_scope');

    const eveSchema = salesDecisionOutputSchemaForEve({
      playbook: { version: '1.0' },
      approved_sources: [],
    }) as { properties: Record<string, { type?: string }>; required: string[] };
    expect(eveSchema.properties.out_of_scope).toEqual(expect.objectContaining({ type: 'boolean' }));
    // Ausente significa false: a Eve não descarta a decisão inteira por omitir o campo.
    expect(eveSchema.required).not.toContain('out_of_scope');
  });

  it('instrução estática e instrução OpenAI descrevem o caso com os dois exemplos', async () => {
    const instructions = await readFile(
      new URL('../../eve-agent/agent/instructions.md', import.meta.url),
      'utf8',
    );
    for (const text of [instructions, salesInstructions]) {
      expect(text).toContain('out_of_scope');
      expect(text).toContain('lavagem de carro');
      expect(text).toContain('errei o número');
    }
  });

  it('o bloco de regras do Context Pack documenta onde a regra mora', async () => {
    // Como UNCATALOGUED_QUOTE (#478), a regra vive na instrução estática e não
    // em motor_rules: repetir estourava o orçamento do turno. O bloco em
    // context.ts aponta para lá com os dois exemplos.
    const contextSource = await readFile(
      new URL('../src/sales/context.ts', import.meta.url),
      'utf8',
    );
    expect(contextSource).toContain('out_of_scope');
    expect(contextSource).toContain('lavagem de carro');
    expect(contextSource).toContain('errei o número');
  });
});
