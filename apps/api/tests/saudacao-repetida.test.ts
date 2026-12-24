import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { ContextPack } from '../src/sales/contracts.js';
import { buildContextPack, MOTOR_RULES } from '../src/sales/context.js';
import {
  HANDOFF_CUSTOMER_MESSAGES,
  PENDING_SUBJECT_WAITING_MESSAGES,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { RESERVATION_RECEIPT_REPLY } from '../src/sales/post-reservation.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { isGreetingTurn } from '../src/sales/greeting-turn.js';
import { salesInstructions } from '../src/sales/openai.js';
import { buildSalesRoundContext, type SalesRoundSource } from '../src/sales/round.js';

/**
 * Saudação repetida no meio da conversa (observação do dono em conversas
 * reais): a IA cumprimentava de novo depois de vários turnos, de uma pausa,
 * de uma pendência em espera ou de uma resposta do dono pelo app.
 *
 * Causas reproduzidas aqui:
 * - a instrução mandava responder saudação com saudação em qualquer turno;
 * - o Context Pack guardava só as últimas 8 mensagens, sem dizer ao modelo
 *   que a conversa já tinha começado;
 * - o fallback determinístico de saudação isolada sempre abria com
 *   "Oi! Tudo bem?", também no meio da conversa.
 */

const PLAYBOOK =
  '# Playbook\n\n## Identidade\nAssistente virtual da empresa.\n\n## Serviços\nReforma de sofás.\n\n## Limites\nNunca inventar preço.';

function message(direction: 'INBOUND' | 'OUTBOUND', body: string, minute: number) {
  return {
    direction,
    body,
    sent_at: new Date(Date.UTC(2026, 11, 1, 12, minute)).toISOString(),
    interaction: null,
    media: null,
  };
}

/** Conversa já começada: a empresa já respondeu antes da última mensagem. */
function startedContext(lastInbound: string): ContextPack {
  return {
    tenant: { id: 'tenant-saudacao', name: 'Empresa Teste' },
    contact: { name: 'Cliente', relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: '' },
    contact_memory: [],
    approved_sources: [],
    approved_catalog: [],
    opportunity_summary: null,
    session: { reentry_after_idle: true, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      message('INBOUND', 'Oi, tudo bem?', 0),
      message('OUTBOUND', 'Oi! Tudo bem? Me conta, o que você tá procurando?', 1),
      message('INBOUND', 'Quero reformar um sofá de três lugares', 2),
      message(
        'OUTBOUND',
        'Boa, um sofá de três lugares dá pra reformar. O tecido ainda tá bom?',
        3,
      ),
      message('INBOUND', lastInbound, 4),
    ],
    missing_required_fields: [],
    quote_state: null,
    approved_quote: null,
    open_pendencies: [],
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
  } as unknown as ContextPack;
}

function firstReplyContext(): ContextPack {
  return {
    ...startedContext('Oi, tudo bem?'),
    contact: { name: null, relationship: 'FIRST_CONTACT', stage: 'Novo' },
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    recent_messages: [message('INBOUND', 'Oi, tudo bem?', 0)],
  } as unknown as ContextPack;
}

function decision(replyParts: string[]): Record<string, unknown> {
  return {
    reply_parts: replyParts,
    intent: 'ATENDIMENTO',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: ['turno no meio da conversa'],
    classification_reason: 'Teste de saudação repetida.',
    owner_summary: 'Cliente segue a conversa sobre o sofá.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Seguir a conversa.',
    proposed_action: 'REPLY_ONLY',
    chasing_pending_subject: false,
    quote_request: null,
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

describe('decisão no meio da conversa', () => {
  it('remove a saudação inicial quando a empresa já respondeu nesta conversa', () => {
    const accepted = validateSalesDecision(
      decision(['Oi! Tudo bem? Sobre o sofá, a espuma dá pra trocar.', 'Quer seguir?']),
      startedContext('E a espuma, dá pra trocar?'),
    );
    expect(accepted.reply_parts).toEqual(['Sobre o sofá, a espuma dá pra trocar.', 'Quer seguir?']);
  });

  it('descarta a bolha que é só saudação e mantém o resto da resposta', () => {
    const accepted = validateSalesDecision(
      decision(['Oi! Tudo bem?', 'Sobre o sofá, a espuma dá pra trocar.']),
      startedContext('E a espuma?'),
    );
    expect(accepted.reply_parts).toEqual(['Sobre o sofá, a espuma dá pra trocar.']);
  });

  it('remove "Seja bem-vindo" e a reapresentação do assistente', () => {
    const welcomed = validateSalesDecision(
      decision(['Seja bem-vindo! Sobre o sofá, a espuma dá pra trocar.']),
      startedContext('E a espuma?'),
    );
    expect(welcomed.reply_parts).toEqual(['Sobre o sofá, a espuma dá pra trocar.']);

    const welcomedAgain = validateSalesDecision(
      decision(['Seja bem-vindo de novo! Sobre o treinamento, a gente faz junto.']),
      startedContext('E o treinamento?'),
    );
    expect(welcomedAgain.reply_parts).toEqual(['Sobre o treinamento, a gente faz junto.']);

    const introduced = validateSalesDecision(
      decision(['Olá! Sou o assistente virtual da empresa. Sobre o sofá, a espuma dá pra trocar.']),
      startedContext('E a espuma?'),
    );
    expect(introduced.reply_parts).toEqual(['Sobre o sofá, a espuma dá pra trocar.']);
  });

  it.each(['oi', 'Oii!', 'Oi, tudo bem?', 'bom dia 🐾', 'Opa, boa tarde', 'oi\nboa noite'])(
    'cliente que volta só com "%s" recebe o cumprimento de volta',
    (greeting) => {
      const reply = ['Oi, Cliente! Que bom falar com você de novo', 'Vamos seguir com o sofá?'];
      const accepted = validateSalesDecision(decision(reply), startedContext(greeting));
      expect(accepted.reply_parts).toEqual(reply);
    },
  );

  it.each(['oi, e a espuma?', 'tudo bem', 'oi quero o orçamento', 'boa', 'beleza'])(
    'cliente que diz "%s" não é só cumprimento: a saudação repetida continua saindo',
    (text) => {
      const accepted = validateSalesDecision(
        decision(['Oi! Tudo bem? Sobre o sofá, a espuma dá pra trocar.']),
        startedContext(text),
      );
      expect(accepted.reply_parts).toEqual(['Sobre o sofá, a espuma dá pra trocar.']);
    },
  );

  it('"boa noite" logo depois da resposta é despedida, não reabordagem', () => {
    expect(isGreetingTurn('Boa noite!', false)).toBe(false);
    expect(isGreetingTurn('Boa noite!', true)).toBe(true);
    expect(isGreetingTurn('Oi', false)).toBe(true);
  });

  it('uma resposta que é só saudação no meio da conversa vira continuação sem cumprimentar', () => {
    const accepted = validateSalesDecision(
      decision(['Oi! Tudo bem?']),
      startedContext('E a espuma?'),
    );
    expect(accepted.reply_parts.join(' ')).not.toMatch(/\boi\b|olá|tudo bem/i);
    expect(accepted.reply_parts.join(' ').trim()).not.toBe('');
  });

  it('mantém a autoapresentação quando o cliente pergunta quem fala ou se é robô', () => {
    const whoSpeaks = validateSalesDecision(
      decision(['Sou a assistente virtual da Blessing, posso seguir com seu orçamento?']),
      startedContext('quem fala?'),
    );
    expect(whoSpeaks.reply_parts).toEqual([
      'Sou a assistente virtual da Blessing, posso seguir com seu orçamento?',
    ]);

    const isBot = validateSalesDecision(
      decision(['Sou a assistente virtual da Blessing.']),
      startedContext('é robô?'),
    );
    expect(isBot.reply_parts).toEqual(['Sou a assistente virtual da Blessing.']);

    const companyName = validateSalesDecision(
      decision(['Sou a assistente virtual da Blessing.']),
      startedContext('Qual é o nome da empresa?'),
    );
    expect(companyName.reply_parts).toEqual(['Sou a assistente virtual da Blessing.']);
  });

  it('não apaga o preço depois de "Seja bem-vinda de volta,"', () => {
    const context = {
      ...startedContext('E o orçamento?'),
      approved_quote: {
        amountCents: 35_000,
        conditions: null,
        expiresAt: new Date(Date.UTC(2027, 0, 1)).toISOString(),
      },
    } as unknown as ContextPack;
    const accepted = validateSalesDecision(
      decision(['Seja bem-vinda de volta, o orçamento de R$ 350,00 continua valendo']),
      context,
    );
    expect(accepted.reply_parts.join(' ')).toContain('R$ 350,00');
    expect(accepted.reply_parts).toEqual(['O orçamento de R$ 350,00 continua valendo']);
  });

  it('mantém "Tudo bem se ..." intacto, sem mudar o sentido', () => {
    const accepted = validateSalesDecision(
      decision(['Tudo bem se eu te mandar o Pix agora?']),
      startedContext('E aí, seguimos?'),
    );
    expect(accepted.reply_parts).toEqual(['Tudo bem se eu te mandar o Pix agora?']);
  });

  it('remove a bolha que é só "Olá! Tudo bem?" no meio da conversa', () => {
    const accepted = validateSalesDecision(
      decision(['Olá! Tudo bem?', 'Sobre o sofá, a espuma dá pra trocar.']),
      startedContext('E a espuma, dá pra trocar?'),
    );
    expect(accepted.reply_parts).toEqual(['Sobre o sofá, a espuma dá pra trocar.']);
  });

  it('mantém a saudação na primeira resposta da conversa', () => {
    const accepted = validateSalesDecision(
      decision(['Oi! Tudo bem? Me conta, o que você tá procurando?']),
      firstReplyContext(),
    );
    expect(accepted.reply_parts).toEqual(['Oi! Tudo bem? Me conta, o que você tá procurando?']);
  });
});

describe('fallback determinístico de saudação isolada', () => {
  it('cumprimenta de volta e convida quando o cliente volta só com um cumprimento', () => {
    const fallback = rejectedDecisionFallback(startedContext('Oi, tudo bem?'));
    expect(fallback.reply_parts.join(' ')).toBe('Oi! Tudo bem? No que posso te ajudar hoje?');
  });

  it('cumprimenta apenas no primeiro contato', () => {
    const fallback = rejectedDecisionFallback(firstReplyContext());
    expect(fallback.reply_parts.join(' ')).toContain('Oi! Tudo bem?');
  });
});

describe('falas fixas usadas depois da primeira resposta', () => {
  it('handoff, espera de pendência e recibo de reserva não cumprimentam', () => {
    const fixed = [
      ...Object.values(HANDOFF_CUSTOMER_MESSAGES),
      ...Object.values(PENDING_SUBJECT_WAITING_MESSAGES),
      RESERVATION_RECEIPT_REPLY,
    ];
    for (const text of fixed) {
      expect(text).not.toMatch(/^\s*(oi+|olá|bom dia|boa tarde|boa noite|seja bem-vindo)\b/i);
      expect(text).not.toContain('Tudo bem?');
    }
  });
});

describe('Context Pack de conversa longa, com pausa, pendência e resposta do dono', () => {
  const exchanges = [
    ['INBOUND', 'Oi, tudo bem?'],
    ['OUTBOUND', 'Oi! Tudo bem? Me conta, o que você tá procurando?'],
    ['INBOUND', 'Quero reformar um sofá de três lugares'],
    ['OUTBOUND', 'Boa, um sofá de três lugares. O tecido ainda tá bom?'],
    ['INBOUND', 'O tecido tá gasto nas pontas'],
    ['OUTBOUND', 'Entendi, tecido gasto dá pra trocar na reforma.'],
    ['INBOUND', 'A espuma também afundou'],
    ['OUTBOUND', 'Espuma afundada a gente troca também.'],
    ['INBOUND', 'Boa, e quanto tempo leva?'],
    ['OUTBOUND', 'Depende do tecido, mas a reforma costuma ser rápida.'],
    ['INBOUND', 'E consigo ver o tecido antes?'],
    ['OUTBOUND', 'Consegue, a gente mostra as opções de tecido.'],
    ['INBOUND', 'Perfeito, quero reformar o sofá de três lugares'],
    ['OUTBOUND', 'Combinado, seguimos com o sofá de três lugares.'],
    ['INBOUND', 'Oi de novo, seguimos com o tecido gasto nas pontas?'],
  ] as const;

  it('guarda as últimas 12 mensagens com os turnos anteriores de que o modelo precisa', () => {
    const recentMessages = exchanges.map(([direction, body], index) => ({
      direction,
      body,
      sentAt: new Date(Date.UTC(2026, 11, 1, 12, index * 30)),
    }));
    const context = buildContextPack({
      tenant: { id: 'tenant-saudacao', name: 'Empresa Teste' },
      contact: { name: 'Cliente', relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbookVersion: '1.0',
      playbookMarkdown: PLAYBOOK,
      approvedSources: ['PLAYBOOK.md'],
      opportunitySummary: 'Cliente quer reformar sofá de três lugares.',
      reentryAfterIdle: true,
      recentMessages,
    });

    expect(context.recent_messages).toHaveLength(12);
    expect(context.recent_messages.map((entry) => entry.body)).toContain(
      'O tecido tá gasto nas pontas',
    );
    expect(context.motor_rules.join(' ')).toContain('não cumprimente');
    expect(context.motor_rules.join(' ')).toContain('não repita o que já foi dito');
  });

  it('cliente que volta só com "oi" troca a regra de não cumprimentar pela de reabordagem', () => {
    const rulesFor = (body: string) =>
      buildContextPack({
        tenant: { id: 'tenant-saudacao', name: 'Empresa Teste' },
        contact: { name: 'Cliente', relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
        playbookVersion: '1.0',
        playbookMarkdown: PLAYBOOK,
        approvedSources: ['PLAYBOOK.md'],
        opportunitySummary: 'Cliente quer reformar sofá de três lugares.',
        reentryAfterIdle: true,
        recentMessages: [
          { direction: 'OUTBOUND', body: 'Combinado.', sentAt: new Date(Date.UTC(2026, 11, 1)) },
          { direction: 'INBOUND', body, sentAt: new Date(Date.UTC(2026, 11, 2)) },
        ],
      }).motor_rules;

    expect(rulesFor('oi')).toContain(MOTOR_RULES.greetingTurn);
    expect(rulesFor('oi')).not.toContain(MOTOR_RULES.conversationContinued);
    expect(rulesFor('oi')).not.toContain(MOTOR_RULES.reentry);
    expect(rulesFor('oi, e o sofá?')).not.toContain(MOTOR_RULES.greetingTurn);
    expect(rulesFor('oi, e o sofá?')).toContain(MOTOR_RULES.conversationContinued);
    expect(rulesFor('oi, e o sofá?')).toContain(MOTOR_RULES.reentry);
  });

  it('após pausa longa e com pendência aberta, o modelo recebe a resposta do dono e a regra de não repetir', async () => {
    const source: SalesRoundSource = {
      tenant: { id: 'tenant-saudacao', name: 'Empresa Teste' },
      contact: { name: 'Cliente', relationship: 'KNOWN_CONTACT', stage: 'Aguardando orçamento' },
      playbook: { version: '1.0', contentMarkdown: PLAYBOOK, sourceRefs: ['PLAYBOOK.md'] },
      opportunitySummary: 'Cliente quer reformar sofá de três lugares.',
      reentryAfterIdle: true,
      recentMessages: [
        {
          direction: 'INBOUND',
          body: 'Oi, tudo bem?',
          sentAt: new Date(Date.UTC(2026, 10, 30, 12)),
        },
        {
          direction: 'OUTBOUND',
          body: 'Oi! Tudo bem? Me conta, o que você tá procurando?',
          sentAt: new Date(Date.UTC(2026, 10, 30, 12, 1)),
        },
        {
          direction: 'INBOUND',
          body: 'Quero reformar um sofá de três lugares',
          sentAt: new Date(Date.UTC(2026, 10, 30, 12, 2)),
        },
        {
          direction: 'OUTBOUND',
          body: 'Fica sim, a gente troca a espuma também.',
          sentAt: new Date(Date.UTC(2026, 10, 30, 13)),
        },
        {
          direction: 'INBOUND',
          body: 'Oi de novo, e o orçamento?',
          sentAt: new Date(Date.UTC(2026, 11, 1, 12)),
        },
      ],
    };
    const context = await buildSalesRoundContext(source, {
      catalog: { kind: 'none' },
      loadOpenPendencies: async () => [
        { subject: 'orçamento', since: new Date(Date.UTC(2026, 10, 30, 13)) },
      ],
    });

    expect(context.open_pendencies).toEqual([
      { subject: 'orçamento', since: '2026-11-30T13:00:00.000Z' },
    ]);
    expect(context.recent_messages.map((entry) => entry.body)).toContain(
      'Fica sim, a gente troca a espuma também.',
    );
    expect(context.motor_rules.join(' ')).toContain('não cumprimente');
    expect(context.motor_rules.join(' ')).toContain('chasing_pending_subject');
  });
});

describe('instruções do Sales Brain', () => {
  it('a saudação acontece só na primeira resposta e o conteúdo não se repete', async () => {
    const instructions = await readFile(
      new URL('../../eve-agent/agent/instructions.md', import.meta.url),
      'utf8',
    );
    for (const text of [instructions, salesInstructions]) {
      expect(text).toContain('somente na primeira resposta');
      expect(text).toContain('não cumprimente de novo');
      expect(text).toContain('não repita o que já');
    }
  });
});
