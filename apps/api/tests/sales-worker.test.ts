import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import {
  createDatabase,
  configureWhatsAppIntegration,
  migrate,
  publishPlaybookVersion,
  type PlaybookEntryFlow,
} from '@pulso/database';
import { buildApp } from './test-app.js';
import { buildContextPack } from '../src/sales/context.js';
import {
  acceptSalesDecision,
  customerRecentlyRequestedPix,
  validateSalesDecision,
} from '../src/sales/decision.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { MetaSendError } from '../src/sales/meta.js';
import { rejectedDecisionFallback } from '../src/sales/worker.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '11111111-1111-4111-8111-111111111111';
const appSecret = 'meta-app-secret-ticket-49';
const verifyToken = 'verify-token-ticket-49';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const phoneNumberId = 'phone-robinson-sales';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';
const catalogPath = 'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md';

const validDecision: SalesTurnDecision = {
  reply_parts: [
    'Oi! Claro. Para a gente entender direitinho a reforma do sofá, pode me mandar uma foto dele?',
  ],
  intent: 'REFORMA_SOFA',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente declarou interesse em reforma de sofá'],
  classification_reason: 'Existe necessidade concreta, mas ainda faltam dados para avançar.',
  objection: null,
  facts_learned: [{ key: 'item', value: 'sofá' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: ['fotos'],
  next_best_action: 'Pedir foto do sofá.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [{ key: 'item', value: 'sofá' }],
  opportunity_updates: [{ key: 'stage', value: 'DISCOVERY' }],
};

const guardrailContext = buildContextPack({
  tenant: { id: 'tenant-test', name: 'Empresa Teste' },
  contact: { name: 'Cliente' },
  playbookVersion: '1.0',
  playbookMarkdown:
    '# Playbook\n\n## Identidade\nAssistente virtual.\n\n## Limites absolutos\nNunca inventar condição comercial.',
  approvedSources: ['PLAYBOOK.md'],
  opportunitySummary: null,
  recentMessages: [{ direction: 'INBOUND', body: 'Oi', sentAt: new Date(0) }],
});

describe('sales decision guardrails', () => {
  it('keeps visit location as a separate opt-in step before the customer accepts', () => {
    const context = buildContextPack({
      tenant: { id: 'tenant-test', name: 'Tapeçaria Teste' },
      contact: { name: 'Cliente' },
      playbookVersion: '1.0',
      playbookMarkdown:
        '# Playbook\n\nA visita é sem custo e sem compromisso. O tapeceiro faz a avaliação presencial.',
      approvedSources: [],
      opportunitySummary: null,
      recentMessages: [
        {
          direction: 'OUTBOUND',
          body: 'A visita depois é sem custo e ajuda a avaliar a peça.',
          sentAt: new Date(0),
        },
        {
          direction: 'INBOUND',
          body: 'É mais a mancha mesmo, ainda está confortável pra usar',
          sentAt: new Date(1),
        },
      ],
    });

    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Pra prévia do valor, me manda uma foto do assento de outro ângulo e a medida aproximada dele. E onde você tá?',
        ],
      },
      context,
    );

    expect(decision.reply_parts.join(' ')).not.toMatch(/onde (?:você|vc) (?:tá|ta|está)/i);
    expect(decision.reply_parts.join(' ')).toMatch(/teria interesse/i);
  });

  it('records accepted visit and routes a complete quote request to the upholsterer without confirming attendance', () => {
    const context = buildContextPack({
      tenant: { id: 'tenant-test', name: 'Tapeçaria Teste' },
      contact: { name: 'Cliente' },
      playbookVersion: '1.0',
      playbookMarkdown:
        '# Playbook\n\nA visita é sem custo e sem compromisso. O tapeceiro faz a avaliação presencial.',
      approvedSources: [],
      opportunitySummary: 'Cliente quer orçamento para reformar uma cadeira.',
      recentMessages: [
        {
          direction: 'INBOUND',
          body: 'Quero um orçamento para reformar essa cadeira',
          sentAt: new Date(0),
        },
        {
          direction: 'OUTBOUND',
          body: 'Também podemos marcar uma visita pessoalmente para avaliar a peça. Teria interesse?',
          sentAt: new Date(1),
        },
        {
          direction: 'INBOUND',
          body: 'Sim, tenho interesse',
          sentAt: new Date(2),
        },
      ],
    });

    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: ['Fechado, a visita está confirmada. Me passa seu endereço?'],
        missing_required_fields: [],
        proposed_action: 'REPLY_ONLY',
      },
      context,
    );

    expect(decision.reply_parts).toEqual([
      'Perfeito 😊 vou passar seu pedido ao tapeceiro para combinar a visita com você.',
    ]);
    expect(decision.reply_parts.join(' ')).not.toMatch(/confirmad|agendad|endere[cç]o/i);
    expect(decision.facts_learned).toContainEqual({
      key: 'interesse_visita',
      value: 'Aceitou visita',
    });
    expect(decision.opportunity_updates).toContainEqual({
      key: 'interesse_visita',
      value: 'Aceitou visita',
    });
    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.commercial_stage).toBe('QUOTE_READY');
  });

  it('does not mistake a quote request for accepting a previously mentioned visit', () => {
    const context = buildContextPack({
      tenant: { id: 'tenant-test', name: 'Tapeçaria Teste' },
      contact: { name: 'Cliente' },
      playbookVersion: '1.0',
      playbookMarkdown: '# Playbook\n\nA visita é sem custo e sem compromisso.',
      approvedSources: [],
      opportunitySummary: null,
      recentMessages: [
        {
          direction: 'OUTBOUND',
          body: 'A visita é sem custo e ajuda a conferir a peça.',
          sentAt: new Date(0),
        },
        {
          direction: 'INBOUND',
          body: 'Quero o orçamento primeiro',
          sentAt: new Date(1),
        },
      ],
    });

    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: ['Beleza, vou preparar a solicitação de orçamento com o que você já passou'],
        missing_required_fields: [],
        proposed_action: 'REQUEST_QUOTE',
      },
      context,
    );

    expect(decision.reply_parts).toEqual([
      'Beleza, vou preparar a solicitação de orçamento com o que você já passou',
    ]);
    expect(decision.facts_learned).not.toContainEqual({
      key: 'interesse_visita',
      value: 'Aceitou visita',
    });
  });

  it('drops sensitive or stale commercial values from persistent memory', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        memory_updates: [
          { key: 'preferred_material', value: 'courino cinza' },
          { key: 'cpf', value: '123.456.789-00' },
          { key: 'last_quote', value: 'R$ 850' },
        ],
      },
      guardrailContext,
    );

    expect(decision.memory_updates).toEqual([
      { key: 'preferred_material', value: 'courino cinza' },
    ]);
  });

  it('bounds persistent memory so it stays concise', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        memory_updates: Array.from({ length: 15 }, (_, index) => ({
          key: ` preference_${index} `,
          value: ` ${'x'.repeat(700)} `,
        })),
      },
      guardrailContext,
    );

    expect(decision.memory_updates).toHaveLength(12);
    expect(decision.memory_updates[0]?.key).toBe('preference_0');
    expect(decision.memory_updates[0]?.value).toHaveLength(500);
  });

  it('rebalances the real overlong WhatsApp complaint without dropping its explanation', () => {
    const originalParts = [
      'A Pulso pode assumir o primeiro atendimento enquanto você está ocupado, entender o que cada pessoa precisa e manter o contexto pra você entrar quando fizer sentido.',
      'Como você já atende pelo WhatsApp, esse é um caso bem direto. Se quiser avançar, a equipe pode montar a proposta a partir dessa necessidade.',
    ];
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: originalParts,
      },
      guardrailContext,
    );

    expect(decision.reply_parts).toHaveLength(2);
    expect(decision.reply_parts.join(' ')).toContain('A Pulso pode assumir o primeiro atendimento');
    expect(decision.reply_parts.join(' ')).toContain('Como você já atende pelo WhatsApp');
    expect(decision.reply_parts.join(' ')).toContain('equipe pode montar a proposta com base nisso');
  });

  it('rebalances one safe overlong bubble instead of dropping the customer turn', () => {
    const reply =
      'Na sua oficina, a Pulso pode responder clientes, organizar pedidos e separar o que precisa de atenção enquanto você trabalha. Assim você entra só quando realmente precisa.';

    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [reply],
      },
      guardrailContext,
    );

    expect(decision.reply_parts).toHaveLength(2);
    expect(decision.reply_parts.every((part) => part.length <= 160)).toBe(true);
    expect(decision.reply_parts.join(' ')).toBe(reply);
  });

  it('still blocks a truly oversized bubble instead of sending a broken fragment', () => {
    expect(() =>
      validateSalesDecision(
        {
          ...validDecision,
          knowledge_sources_used: ['playbook:1.0'],
          reply_parts: ['x'.repeat(181), 'Mensagem curta'],
        },
        guardrailContext,
      ),
    ).toThrow(/style guardrails.*long_bubble/i);
  });

  it('repairs internal jargon while rebalancing without another model call', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Posso organizar o atendimento e deixar tudo registrado para você acompanhar sem se perder no dia a dia da oficina. Depois o context pack segue com o restante do atendimento de forma organizada.',
        ],
      },
      guardrailContext,
    );

    expect(decision.reply_parts.join(' ')).not.toMatch(/context pack/i);
    expect(decision.reply_parts.every((part) => part.length <= 140)).toBe(true);
  });

  it('softens cold technical wording from the real WhatsApp complaint before send', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Não, fica tranquilo',
          'Mesmo sem sinal de risco, a Pulso orienta o próximo passo e encaminha o atendimento com o contexto do cliente, sem inventar diagnóstico',
        ],
      },
      guardrailContext,
    );

    expect(decision.reply_parts).toEqual([
      'Não, fica tranquilo',
      'Mesmo sem sinal de risco, a Pulso continua a conversa e leva o cliente adiante com o que ele já contou, sem chutar o que é',
    ]);
  });

  it('blocks dash punctuation and dense full stops before WhatsApp send', () => {
    expect(() =>
      validateSalesDecision(
        {
          ...validDecision,
          knowledge_sources_used: ['playbook:1.0'],
          reply_parts: [
            'Poxa — entendo a chateação. A gente olha isso com calma. Me manda uma foto?',
          ],
        },
        guardrailContext,
      ),
    ).toThrow(/style guardrails.*(?:dash_punctuation|period_heavy_bubble)/i);
  });

  it('keeps three short useful bubbles instead of compacting them into two', () => {
    const replyParts = [
      'Pelas fotos já dá pra fazer uma prévia e entender melhor como está a peça',
      'Se fizer sentido, também dá pra fazer uma visita para conferir medidas e estrutura com mais segurança',
      'Aí a gente consegue seguir com uma avaliação mais completa sem você decidir tudo de cara',
    ];
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: replyParts,
      },
      guardrailContext,
    );

    expect(replyParts.join(' ').length).toBeGreaterThan(240);
    expect(decision.reply_parts).toEqual(replyParts);
  });

  it('rebalances an overlong multi-part reply without deleting the middle of the answer', () => {
    const originalParts = [
      'Entendi o que você explicou no áudio e já dá para seguir com o atendimento por aqui sem você precisar repetir tudo.',
      'Para a reforma do sofá, vou considerar o que você contou sobre o estado atual e o resultado que você está buscando.',
      'Me confirma só uma coisa: você quer manter o mesmo tecido ou pensa em trocar por outro material?',
    ];
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: originalParts,
      },
      guardrailContext,
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.reply_parts.length).toBeLessThanOrEqual(3);
    expect(decision.reply_parts.every((part) => part.length <= 140)).toBe(true);
    expect(decision.reply_parts.join(' ')).toContain('Entendi o que você explicou no áudio');
    expect(decision.reply_parts.join(' ')).toContain('Para a reforma do sofá');
    expect(decision.reply_parts.join(' ')).toContain('Me confirma só uma coisa');
  });

  it('replaces a handoff product pitch with one safe short handoff message', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Fechado. A Pulso pode assumir o primeiro atendimento enquanto você estiver ocupado.',
        ],
        proposed_action: 'HANDOFF',
        handoff: { requested: true, reason: 'Cliente aceitou avançar.' },
      },
      guardrailContext,
    );

    expect(decision.reply_parts).toEqual([
      'Vou chamar o responsável pra continuar com você por aqui.',
    ]);
  });

  it('repairs common style jargon deterministically without a second model call', async () => {
    let calls = 0;
    const result = await acceptSalesDecision(async () => {
      calls += 1;
      return {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Esse context pack mantém o atendimento organizado e ajuda a equipe comercial a avançar no atendimento.',
        ],
      };
    }, guardrailContext);

    expect(calls).toBe(1);
    expect(result.styleWarnings).toBeNull();
    expect(result.decision.reply_parts).toEqual([
      'Isso mantém o atendimento organizado e ajuda a equipe a continuar por aqui.',
    ]);
  });

  it('does not spend a second model call repairing an invalid schema', async () => {
    let calls = 0;
    await expect(
      acceptSalesDecision(async () => {
        calls += 1;
        return {
          ...validDecision,
          knowledge_sources_used: ['playbook:1.0'],
          handoff_reason: 'campo extra não permitido',
        };
      }, guardrailContext),
    ).rejects.toThrow(/schema validation/i);

    expect(calls).toBe(1);
  });

  it.each([
    'onde está o pix?',
    'cadê o pix?',
    'qual o pix?',
    'não tem nenhum pix pra me passar?',
    'manda a chave pra eu pagar',
  ])('recognizes natural Pix request: %s', (body) => {
    const context = {
      ...guardrailContext,
      recent_messages: [
        {
          direction: 'INBOUND' as const,
          body,
          sent_at: new Date(0).toISOString(),
          interaction: null,
          media: null,
        },
      ],
    };
    expect(customerRecentlyRequestedPix(context)).toBe(true);
  });

  it('keeps Pix intent across a short follow-up', () => {
    const context = {
      ...guardrailContext,
      recent_messages: [
        {
          direction: 'INBOUND' as const,
          body: 'onde está o pix?',
          sent_at: new Date(0).toISOString(),
          interaction: null,
          media: null,
        },
        {
          direction: 'OUTBOUND' as const,
          body: 'Já vejo pra você.',
          sent_at: new Date(1).toISOString(),
          interaction: null,
          media: null,
        },
        {
          direction: 'INBOUND' as const,
          body: 'em',
          sent_at: new Date(2).toISOString(),
          interaction: null,
          media: null,
        },
      ],
    };
    expect(customerRecentlyRequestedPix(context)).toBe(true);
    const fallback = rejectedDecisionFallback({
      ...context,
      payment: {
        pix: {
          label: 'Pix principal',
          key_type: 'EMAIL',
          key: 'financeiro@example.com',
          recipient_name: 'Empresa Teste',
        },
      },
    });
    expect(fallback.reply_parts).toEqual([
      'Claro! A chave Pix é financeiro@example.com, em nome de Empresa Teste. Quando fizer o sinal, me manda o comprovante por aqui',
    ]);
  });

  it('builds Pix fallback from approved tenant data without another model call', () => {
    const fallback = rejectedDecisionFallback({
      ...guardrailContext,
      payment: {
        pix: {
          label: 'Pix principal',
          key_type: 'EMAIL',
          key: 'financeiro@example.com',
          recipient_name: 'Empresa Teste',
        },
      },
      recent_messages: [
        {
          direction: 'INBOUND',
          body: 'me passa o pix por favor',
          sent_at: new Date(0).toISOString(),
          interaction: null,
          media: null,
        },
      ],
    });

    expect(fallback.reply_parts).toEqual([
      'Claro! A chave Pix é financeiro@example.com, em nome de Empresa Teste. Quando fizer o sinal, me manda o comprovante por aqui',
    ]);
    expect(fallback.proposed_action).toBe('REPLY_ONLY');
  });

  it('rejects inconsistent handoff state', () => {
    expect(() =>
      validateSalesDecision(
        {
          ...validDecision,
          knowledge_sources_used: ['playbook:1.0'],
          proposed_action: 'REPLY_ONLY',
          handoff: { requested: true, reason: 'Cliente pediu humano.' },
        },
        guardrailContext,
      ),
    ).toThrow(/handoff/i);
  });
});

function payload(from: string, messages: Array<{ id: string; body: string; timestamp?: string }>) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket49',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Teste' }, wa_id: from }],
              messages: messages.map((message, index) => ({
                from,
                id: message.id,
                timestamp: message.timestamp ?? String(1_725_000_300 + index),
                type: 'text',
                text: { body: message.body },
              })),
            },
          },
        ],
      },
    ],
  });
}

function signature(body: string) {
  return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
}

async function postWebhook(app: Awaited<ReturnType<typeof buildApp>>, body: string) {
  return app.inject({
    method: 'POST',
    url: '/webhooks/meta/whatsapp',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
    payload: body,
  });
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error('condition was not reached before timeout');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describeWithDatabase('sales worker tracer', () => {
  let playbookMarkdown = '';
  let playbookId = '';

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    playbookMarkdown = await readFile(
      new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
      'utf8',
    );
    playbookId = await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: playbookMarkdown,
      sourceRefs: [playbookPath, catalogPath],
      publishedBy: 'test-operator',
    });
  });

  it('keeps the published Playbook version immutable', async () => {
    await expect(
      publishPlaybookVersion(databaseUrl!, {
        tenantId,
        version: '0.4',
        contentMarkdown: playbookMarkdown,
        sourceRefs: [playbookPath, catalogPath],
        publishedBy: 'test-operator',
      }),
    ).resolves.toBe(playbookId);

    await expect(
      publishPlaybookVersion(databaseUrl!, {
        tenantId,
        version: '0.4',
        contentMarkdown: `${playbookMarkdown}\nALTERAÇÃO SILENCIOSA`,
        sourceRefs: [playbookPath, catalogPath],
        publishedBy: 'test-operator',
      }),
    ).rejects.toThrow('already published and immutable');
  });

  it('coalesces a text burst and sends short reply parts as separate WhatsApp messages', async () => {
    const contexts: ContextPack[] = [];
    const splitDecision: SalesTurnDecision = {
      ...validDecision,
      reply_parts: [
        'Pode mandar a foto sim',
        'Se tiver uma de frente e outra da lateral já ajuda bastante',
      ],
    };
    const sends: Array<{ phoneNumberId: string; to: string; body: string }> = [];
    const salesAdapters = {
      decide: async (context: ContextPack) => {
        contexts.push(context);
        return splitDecision;
      },
      sendWhatsAppText: async (input: { phoneNumberId: string; to: string; body: string }) => {
        sends.push(input);
        return { messageId: `wamid.outbound.ticket49.${sends.length}` };
      },
    };
    const app1 = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters,
    });
    const app2 = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters,
    });

    const body = payload('5513991111111', [
      { id: 'wamid.ticket49.1', body: 'Oi, quero reformar meu sofá' },
      { id: 'wamid.ticket49.2', body: 'Posso mandar uma foto?' },
    ]);
    expect((await postWebhook(app1, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 2);

    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toEqual(
      expect.objectContaining({
        tenant: expect.objectContaining({ id: tenantId, name: 'Robinson & Robinson Tapeçaria' }),
        playbook: expect.objectContaining({ version: '0.4' }),
        recent_messages: [
          expect.objectContaining({ direction: 'INBOUND', body: 'Oi, quero reformar meu sofá' }),
          expect.objectContaining({ direction: 'INBOUND', body: 'Posso mandar uma foto?' }),
        ],
      }),
    );
    expect(contexts[0]!.playbook.runtime_content).toContain('O bot não calcula preços');
    expect(contexts[0]!.approved_sources).toEqual([playbookPath]);
    expect(sends).toEqual(
      splitDecision.reply_parts.map((body) => ({
        phoneNumberId,
        to: '5513991111111',
        body,
      })),
    );

    const pool = new Pool({ connectionString: databaseUrl! });
    let outbound: Array<{ direction: string; text_body: string }> = [];
    await waitFor(async () => {
      const result = await pool.query<{ direction: string; text_body: string }>(
        `SELECT direction, text_body
         FROM messages
         WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])
         ORDER BY sent_at, external_message_id`,
        [tenantId, ['wamid.outbound.ticket49.1', 'wamid.outbound.ticket49.2']],
      );
      outbound = result.rows;
      return outbound.length === 2;
    });
    await pool.end();
    expect(outbound).toEqual(
      splitDecision.reply_parts.map((text_body) => ({ direction: 'OUTBOUND', text_body })),
    );

    expect((await postWebhook(app1, body)).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(sends).toHaveLength(2);
    await Promise.all([app1.close(), app2.close()]);
  });

  it('stops automatically retrying a failing generation after three retry records', async () => {
    const from = '5513993434343';
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          throw new Error('temporary model outage');
        },
        sendWhatsAppText: async () => ({ messageId: 'should-not-send' }),
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.ticket134.retry-limit', body: 'Quero reformar meu sofá' }]),
        )
      ).statusCode,
    ).toBe(200);

    const pool = new Pool({ connectionString: databaseUrl! });
    for (let expected = 1; expected <= 3; expected += 1) {
      await waitFor(() => decideCalls === expected);
      await waitFor(async () => {
        const result = await pool.query<{ retry_count: number }>(
          `SELECT retry_count FROM conversation_jobs
           WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket134.retry-limit'`,
          [tenantId],
        );
        return result.rows[0]?.retry_count === expected;
      });
      if (expected < 3) {
        await pool.query(
          `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
           WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket134.retry-limit'`,
          [tenantId],
        );
      }
    }

    const stopped = await pool.query<{
      generation: string;
      processed_generation: string;
      retry_count: number;
      last_error: string | null;
    }>(
      `SELECT generation, processed_generation, retry_count, last_error
       FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket134.retry-limit'`,
      [tenantId],
    );
    expect(stopped.rows[0]).toMatchObject({
      retry_count: 3,
      last_error: expect.stringMatching(/^Retry limit reached:/),
    });
    expect(stopped.rows[0]!.processed_generation).toBe(stopped.rows[0]!.generation);

    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket134.retry-limit'`,
      [tenantId],
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(decideCalls).toBe(3);
    await pool.end();
    await app.close();
  });

  it('resumes from the next reply part after a retryable Meta failure', async () => {
    const from = '5513991212121';
    const decision: SalesTurnDecision = {
      ...validDecision,
      reply_parts: ['Primeira bolha', 'Segunda bolha'],
    };
    const attempts: string[] = [];
    let failedSecondPart = false;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => decision,
        sendWhatsAppText: async ({ body }) => {
          attempts.push(body);
          if (body === 'Segunda bolha' && !failedSecondPart) {
            failedSecondPart = true;
            throw new MetaSendError('temporary Meta failure', 'retryable');
          }
          return {
            messageId: `wamid.outbound.ticket49.resume.${body === 'Primeira bolha' ? '1' : '2'}`,
          };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.ticket49.resume', body: 'Quero saber como funciona' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => attempts.length === 2);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{ sent_reply_parts: number; last_error: string | null }>(
        `SELECT sent_reply_parts, last_error
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.resume'`,
        [tenantId],
      );
      return result.rows[0]?.sent_reply_parts === 1 && Boolean(result.rows[0]?.last_error);
    });
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.resume'`,
      [tenantId],
    );

    await waitFor(() => attempts.length === 3);
    await waitFor(async () => {
      const result = await pool.query<{
        sent_reply_parts: number;
        generation: string;
        processed_generation: string;
        send_state: string;
      }>(
        `SELECT sent_reply_parts, generation, processed_generation, send_state
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.resume'`,
        [tenantId],
      );
      const row = result.rows[0];
      return (
        row?.sent_reply_parts === 2 &&
        row.generation === row.processed_generation &&
        row.send_state === 'SENT'
      );
    });
    expect(attempts).toEqual(['Primeira bolha', 'Segunda bolha', 'Segunda bolha']);

    const outbound = await pool.query<{ text_body: string }>(
      `SELECT text_body
       FROM messages
       WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])
       ORDER BY external_message_id`,
      [tenantId, ['wamid.outbound.ticket49.resume.1', 'wamid.outbound.ticket49.resume.2']],
    );
    expect(outbound.rows.map((row) => row.text_body)).toEqual(['Primeira bolha', 'Segunda bolha']);
    await pool.end();
    await app.close();
  });

  it('stops after an uncertain second reply part instead of risking a duplicate resend', async () => {
    const from = '5513991313131';
    const decision: SalesTurnDecision = {
      ...validDecision,
      reply_parts: ['Primeira parte confirmada', 'Segunda parte com resultado incerto'],
    };
    const attempts: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => decision,
        sendWhatsAppText: async ({ body }) => {
          attempts.push(body);
          if (body === 'Segunda parte com resultado incerto') {
            throw new MetaSendError('Meta send outcome is uncertain', 'uncertain');
          }
          return { messageId: 'wamid.outbound.ticket49.uncertain.1' };
        },
      },
    });

    const inbound = payload(from, [
      { id: 'wamid.ticket49.uncertain', body: 'Quero entender melhor' },
    ]);
    expect((await postWebhook(app, inbound)).statusCode).toBe(200);
    await waitFor(() => attempts.length === 2);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{
        send_state: string;
        sent_reply_parts: number;
        generation: string;
        processed_generation: string;
      }>(
        `SELECT send_state, sent_reply_parts, generation, processed_generation
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.uncertain'`,
        [tenantId],
      );
      const row = result.rows[0];
      return (
        row?.send_state === 'UNCERTAIN' &&
        row.sent_reply_parts === 1 &&
        row.generation === row.processed_generation
      );
    });

    expect((await postWebhook(app, inbound)).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(attempts).toEqual(['Primeira parte confirmada', 'Segunda parte com resultado incerto']);

    const outbound = await pool.query<{ text_body: string }>(
      `SELECT text_body FROM messages
       WHERE tenant_id = $1 AND external_message_id = 'wamid.outbound.ticket49.uncertain.1'`,
      [tenantId],
    );
    expect(outbound.rows).toEqual([{ text_body: 'Primeira parte confirmada' }]);
    await pool.end();
    await app.close();
  });

  it('does not call the model for a contact outside the controlled test allowlist', async () => {
    let decideCalls = 0;
    let sendCalls = 0;
    const allowed = '5513991010101';
    const blocked = '5513992020202';
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAllowedWhatsappUserIds: new Set([allowed]),
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return validDecision;
        },
        sendWhatsAppText: async () => {
          sendCalls += 1;
          return { messageId: 'should-not-send-outside-allowlist' };
        },
      },
    });

    expect(
      (await postWebhook(app, payload(blocked, [{ id: 'wamid.ticket49.blocked', body: 'Oi' }])))
        .statusCode,
    ).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1_800));
    expect(decideCalls).toBe(0);
    expect(sendCalls).toBe(0);

    const pool = new Pool({ connectionString: databaseUrl! });
    const result = await pool.query<{
      generation: string;
      processed_generation: string;
      last_error: string | null;
    }>(
      `SELECT generation, processed_generation, last_error
       FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.blocked'`,
      [tenantId],
    );
    await pool.end();
    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        generation: result.rows[0]!.processed_generation,
        last_error: 'Contact is outside the controlled test allowlist',
      }),
    );
    await app.close();
  });

  it('recovers a persisted pending job after the process restarts', async () => {
    const body = payload('5513992222222', [
      { id: 'wamid.ticket49.restart', body: 'Vocês reformam poltrona?' },
    ]);
    const ingestOnly = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    expect((await postWebhook(ingestOnly, body)).statusCode).toBe(200);
    await ingestOnly.close();

    const recoveredSends: string[] = [];
    const recovered = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({
          ...validDecision,
          reply_parts: ['Sim, a gente reforma poltrona existente'],
        }),
        sendWhatsAppText: async ({ body: reply }) => {
          recoveredSends.push(reply);
          return { messageId: 'wamid.outbound.ticket49.restart' };
        },
      },
    });
    await waitFor(() => recoveredSends.length === 1);
    expect(recoveredSends).toEqual(['Sim, a gente reforma poltrona existente']);
    await recovered.close();
  });

  it('persists inbound messages but does not enqueue or claim sales work while suspended', async () => {
    const pool = new Pool({ connectionString: databaseUrl! });
    await pool.query(`UPDATE tenants SET operational_status = 'SUSPENDED' WHERE id = $1`, [
      tenantId,
    ]);

    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const suspendedBody = payload('5513997777777', [
      { id: 'wamid.ticket49.suspended', body: 'Oi, queria um orçamento.' },
    ]);
    expect((await postWebhook(app, suspendedBody)).statusCode).toBe(200);

    const persisted = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM messages
       WHERE tenant_id = $1 AND external_message_id = 'wamid.ticket49.suspended'`,
      [tenantId],
    );
    expect(Number(persisted.rows[0]!.count)).toBe(1);
    const suspendedJob = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.suspended'`,
      [tenantId],
    );
    expect(Number(suspendedJob.rows[0]!.count)).toBe(0);
    await app.close();

    await pool.query(`UPDATE tenants SET operational_status = 'ACTIVE' WHERE id = $1`, [tenantId]);
    const activeBody = payload('5513998888888', [
      { id: 'wamid.ticket49.suspend-before-claim', body: 'Quero reformar uma cadeira.' },
    ]);
    const activeIngest = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    expect((await postWebhook(activeIngest, activeBody)).statusCode).toBe(200);
    await activeIngest.close();
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.suspend-before-claim'`,
      [tenantId],
    );
    await pool.query(`UPDATE tenants SET operational_status = 'SUSPENDED' WHERE id = $1`, [
      tenantId,
    ]);

    const database = createDatabase(databaseUrl!);
    expect(await database.claimSalesJob()).toBeNull();
    await database.close();
    await pool.query(`UPDATE tenants SET operational_status = 'ACTIVE' WHERE id = $1`, [tenantId]);
    await pool.end();
  });

  it('does not send when the model provider errors', async () => {
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          throw new Error('provider unavailable');
        },
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'should-not-send-provider-error' };
        },
      },
    });
    const body = payload('5513994444444', [
      { id: 'wamid.ticket49.provider-error', body: 'Oi, vocês reformam sofá?' },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(sends).toHaveLength(0);
    await app.close();
  });

  it('uses one model call then sends a deterministic handoff when commercial validation rejects the reply', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return { ...validDecision, reply_parts: ['Fica R$ 500,00.'] };
        },
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'wamid.outbound.guardrail-fallback' };
        },
      },
    });
    const body = payload('5513993333333', [{ id: 'wamid.ticket49.invalid', body: 'Quanto fica?' }]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 1);
    expect(decideCalls).toBe(1);
    expect(sends).toEqual(['Vou chamar o responsável pra continuar com você por aqui.']);
    await app.close();
  });

  it('sends deterministic style cleanup without regenerating it', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return {
            ...validDecision,
            reply_parts: [
              'Esse context pack mantém o atendimento organizado e ajuda a equipe comercial a avançar no atendimento.',
            ],
          };
        },
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'wamid.outbound.style-cleanup' };
        },
      },
    });
    const body = payload('5513996262001', [
      { id: 'wamid.ticket62.style-cleanup', body: 'sim por favor' },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 1);
    expect(decideCalls).toBe(1);
    expect(sends).toEqual([
      'Isso mantém o atendimento organizado e ajuda a equipe a continuar por aqui.',
    ]);
    await app.close();
  });

  it('rebalances one long model reply without regenerating it', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const reply =
      'Na sua oficina, a Pulso pode responder clientes, organizar pedidos e separar o que precisa de atenção enquanto você trabalha. Assim você entra só quando realmente precisa.';
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return { ...validDecision, reply_parts: [reply] };
        },
        sendWhatsAppText: async ({ body: replyPart }) => {
          sends.push(replyPart);
          return { messageId: `wamid.outbound.style-rebalance.${sends.length}` };
        },
      },
    });

    const body = payload('5513996262002', [
      {
        id: 'wamid.ticket62.style-rebalance',
        body: 'gostaria de entender como a pulso funciona para otimizar meu atendimento na minha oficina mecanica',
      },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 2);

    expect(decideCalls).toBe(1);
    expect(sends.every((part) => part.length <= 140)).toBe(true);
    expect(sends.join(' ')).toBe(reply);
    await app.close();
  });

  it('turns a knowledge gap into one critical human pendency', async () => {
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({
          ...validDecision,
          reply_parts: [
            'Essa informação eu preciso confirmar com o responsável antes de te orientar.',
          ],
          knowledge_status: 'GAP',
          next_best_action: 'Responsável humano deve confirmar a informação ausente.',
          proposed_action: 'HANDOFF',
          handoff: { requested: true, reason: 'Lacuna de conhecimento específica da empresa.' },
        }),
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'wamid.outbound.ticket61.knowledge-gap' };
        },
      },
    });
    const from = '5513996161001';
    const body = payload(from, [
      {
        id: 'wamid.ticket61.knowledge-gap',
        body: 'Vocês fazem uma proteção específica que não aparece no material aprovado?',
      },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 1);

    const pool = new Pool({ connectionString: databaseUrl! });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.worker', 'sales', true)`);
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await client.query<{
        kind: string;
        reason_code: string;
        required_permission: string;
      }>(
        `SELECT actionable_pendencies.kind, actionable_pendencies.reason_code,
                actionable_pendencies.required_permission
         FROM actionable_pendencies
         JOIN conversations
           ON conversations.tenant_id = actionable_pendencies.tenant_id
          AND conversations.id = actionable_pendencies.conversation_id
         JOIN contacts
           ON contacts.tenant_id = conversations.tenant_id
          AND contacts.id = conversations.contact_id
         WHERE actionable_pendencies.tenant_id = $1
           AND actionable_pendencies.status = 'OPEN'
           AND contacts.whatsapp_user_id = $2
           AND actionable_pendencies.reason_code = 'KNOWLEDGE_GAP'`,
        [tenantId, from],
      );
      expect(result.rows).toEqual([
        {
          kind: 'CRITICAL_BLOCK',
          reason_code: 'KNOWLEDGE_GAP',
          required_permission: 'ASSUMIR_CHAT',
        },
      ]);
      await client.query('ROLLBACK');
    } finally {
      client.release();
      await pool.end();
      await app.close();
    }
  });

  it('hands off a rejected model payment confirmation without confirming payment', async () => {
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({
          ...validDecision,
          reply_parts: ['Pagamento confirmado. Pode ficar tranquilo.'],
        }),
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'should-not-confirm-payment' };
        },
      },
    });
    const body = payload('5513995555555', [
      { id: 'wamid.ticket53.invalid-confirmation', body: 'O pagamento já caiu?' },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 1);
    expect(sends).toEqual(['Vou chamar o responsável pra continuar com você por aqui.']);
    expect(sends.join(' ')).not.toMatch(/pagamento confirmado/i);
    const pool = new Pool({ connectionString: databaseUrl! });
    try {
      const result = await pool.query(
        `SELECT opportunities.result FROM opportunities
         JOIN contacts ON contacts.tenant_id = opportunities.tenant_id
           AND contacts.id = opportunities.contact_id
         WHERE opportunities.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
        [tenantId, '5513995555555'],
      );
      expect(result.rows.every((row) => row.result !== 'WON')).toBe(true);
    } finally {
      await pool.end();
    }
    await app.close();
  });

  it('treats 30 minutes as a technical session boundary and lets the Sales Brain answer the return', async () => {
    const from = '5513996060606';
    const contexts: ContextPack[] = [];
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          return {
            ...validDecision,
            reply_parts:
              contexts.length === 1
                ? ['Me fala o que você quer resolver no seu atendimento.']
                : ['Dá sim, me conta o que você quer fazer nas cadeiras que a gente segue por aí'],
          };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.outbound.reentry.${sends.length}` };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.reentry.first', body: 'Quero entender a Pulso' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 1);
    expect(contexts).toHaveLength(1);

    const pool = new Pool({ connectionString: databaseUrl! });
    await pool.query(
      `UPDATE messages
       SET received_at = CASE
             WHEN external_message_id = 'wamid.reentry.first' THEN now() - interval '32 minutes'
             ELSE now() - interval '31 minutes'
           END,
           sent_at = CASE
             WHEN external_message_id = 'wamid.reentry.first' THEN now() - interval '32 minutes'
             ELSE now() - interval '31 minutes'
           END
       WHERE tenant_id = $1
         AND external_message_id = ANY($2::text[])`,
      [tenantId, ['wamid.reentry.first', 'wamid.outbound.reentry.1']],
    );

    await pool.query(
      `UPDATE opportunities
       SET started_at = now() - interval '40 minutes'
       WHERE tenant_id = $1
         AND conversation_id = (
           SELECT conversation_id
           FROM messages
           WHERE tenant_id = $1 AND external_message_id = 'wamid.reentry.first'
         )
         AND result IS NULL`,
      [tenantId],
    );
    await pool.query(
      `UPDATE active_playbooks
       SET activated_at = now() - interval '5 minutes'
       WHERE tenant_id = $1`,
      [tenantId],
    );

    expect(
      (
        await postWebhook(
          app,
          payload(from, [
            { id: 'wamid.reentry.after-idle', body: 'Quero reformar agora as cadeiras da sala' },
          ]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 2);

    expect(contexts).toHaveLength(2);
    expect(contexts[1]?.session.reentry_after_idle).toBe(true);
    expect(contexts[1]?.session.playbook_changed_since_opportunity_started).toBe(true);
    expect(contexts[1]?.contact.relationship).toBe('KNOWN_CONTACT');
    expect(sends[1]).toBe(
      'Dá sim, me conta o que você quer fazer nas cadeiras que a gente segue por aí',
    );
    expect(sends[1]).not.toContain('continuar de onde');
    await pool.end();
    await app.close();
  });

  it('marks a returning contact with a prior WON opportunity as a client', async () => {
    const from = '5513996060607';
    const contexts: ContextPack[] = [];
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          return {
            ...validDecision,
            reply_parts:
              contexts.length === 1
                ? ['Pode deixar, vou organizar isso com você por aqui']
                : ['Oi! Tudo bem? É sobre o último serviço ou tem algo novo que você quer ver?'],
          };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.outbound.client-reentry.${sends.length}` };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.client-reentry.first', body: 'Quero reformar meu sofá' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 1);

    const pool = new Pool({ connectionString: databaseUrl! });
    const won = await pool.query(
      `UPDATE opportunities
       SET result = 'WON', commercial_stage = 'WON', updated_at = now() - interval '31 minutes'
       WHERE tenant_id = $1
         AND conversation_id = (
           SELECT conversation_id
           FROM messages
           WHERE tenant_id = $1 AND external_message_id = 'wamid.client-reentry.first'
         )
         AND result IS NULL`,
      [tenantId],
    );
    expect(won.rowCount).toBe(1);
    await pool.query(
      `UPDATE messages
       SET received_at = CASE
             WHEN external_message_id = 'wamid.client-reentry.first' THEN now() - interval '32 minutes'
             ELSE now() - interval '31 minutes'
           END,
           sent_at = CASE
             WHEN external_message_id = 'wamid.client-reentry.first' THEN now() - interval '32 minutes'
             ELSE now() - interval '31 minutes'
           END
       WHERE tenant_id = $1
         AND external_message_id = ANY($2::text[])`,
      [tenantId, ['wamid.client-reentry.first', 'wamid.outbound.client-reentry.1']],
    );

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.client-reentry.after-idle', body: 'Oi' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 2);

    expect(contexts).toHaveLength(2);
    expect(contexts[1]?.session.reentry_after_idle).toBe(true);
    expect(contexts[1]?.contact.relationship).toBe('CLIENT');
    expect(sends[1]).toBe(
      'Oi! Tudo bem? É sobre o último serviço ou tem algo novo que você quer ver?',
    );
    await pool.end();
    await app.close();
  });

  it('blocks internal SalesTurnDecision field names from leaking to the customer', async () => {
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({
          ...validDecision,
          reply_parts: ['intent: nope'],
        }),
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: 'should-not-leak-internal-fields' };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload('5513996161616', [
            { id: 'wamid.internal-field-leak', body: 'A Pulso consegue responder isso?' },
          ]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 1);
    expect(sends[0]).not.toContain('intent:');
    expect(sends[0]).toBe('Vou chamar o responsável pra continuar com você por aqui.');
    await app.close();
  });
});

describeWithDatabase('guided first contact entry flow', () => {
  const entryFlow: PlaybookEntryFlow = {
    messages: [
      {
        type: 'text',
        body: 'Oi, tudo bem? Bem-vindo à Pulso 👋\n\nA Pulso prepara um vendedor inteligente para o WhatsApp da sua empresa, treinado com as informações, regras e forma de atendimento do seu negócio de ponta a ponta.',
      },
      {
        type: 'text',
        body: 'A ideia é ajudar sua empresa a atender melhor, organizar cada conversa e não deixar oportunidades importantes se perderem.',
      },
      {
        type: 'reply_buttons',
        body: 'Quer ver como isso funcionaria no seu negócio? Escolha uma opção abaixo.\n\nSe preferir, pode mandar um áudio por aqui também. A Pulso entende e responde normalmente.\n\nVenha conhecer melhor a Pulso:\nhttps://pulso-ewb.pages.dev/',
        buttons: [
          { id: 'HIRE', title: 'Quero contratar' },
          { id: 'HOW_IT_WORKS', title: 'Ver como funciona' },
          { id: 'QUESTIONS', title: 'Tirar dúvidas' },
        ],
      },
    ],
  };

  beforeAll(async () => {
    if (!databaseUrl) return;
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: 'entry-test-1',
      contentMarkdown: '# Playbook entry test\n\n## Identidade\nAtendimento de teste.',
      sourceRefs: ['PLAYBOOK.md', 'ENTRY-FLOW.json'],
      publishedBy: 'test-operator',
      entryFlow,
    });
  });

  it('sends the configured three-part entry flow without calling the model', async () => {
    let decideCalls = 0;
    const sends: Array<{
      type: 'text' | 'reply_buttons';
      body: string;
      buttons?: Array<{ id: string; title: string }>;
    }> = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return {
            ...validDecision,
            reply_parts: ['Me conta o que você quer entender primeiro'],
            knowledge_sources_used: ['playbook:entry-test-1'],
          };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push({ type: 'text', body });
          return { messageId: `wamid.entry.out.${sends.length}` };
        },
        sendWhatsAppReplyButtons: async ({ body, buttons }) => {
          sends.push({ type: 'reply_buttons', body, buttons });
          return { messageId: `wamid.entry.out.${sends.length}` };
        },
      },
    });

    expect(
      (await postWebhook(app, payload('5513997070701', [{ id: 'wamid.entry.in.1', body: 'Oi' }])))
        .statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 3);

    expect(decideCalls).toBe(0);
    expect(sends).toEqual([
      { type: 'text', body: entryFlow.messages[0]!.body },
      { type: 'text', body: entryFlow.messages[1]!.body },
      {
        type: 'reply_buttons',
        body: entryFlow.messages[2]!.body,
        buttons:
          entryFlow.messages[2]!.type === 'reply_buttons' ? entryFlow.messages[2]!.buttons : [],
      },
    ]);

    const pool = new Pool({ connectionString: databaseUrl! });
    const outbound = await pool.query<{ message_type: string; text_body: string }>(
      `SELECT message_type, text_body
       FROM messages
       WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])
       ORDER BY external_message_id`,
      [tenantId, ['wamid.entry.out.1', 'wamid.entry.out.2', 'wamid.entry.out.3']],
    );
    expect(outbound.rows).toEqual([
      { message_type: 'text', text_body: entryFlow.messages[0]!.body },
      { message_type: 'text', text_body: entryFlow.messages[1]!.body },
      { message_type: 'interactive', text_body: entryFlow.messages[2]!.body },
    ]);
    const delivery = await pool.query<{ sent: boolean }>(
      `SELECT entry_flow_sent_at IS NOT NULL AS sent
       FROM conversations
       JOIN contacts ON contacts.tenant_id = conversations.tenant_id
                    AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
      [tenantId, '5513997070701'],
    );
    expect(delivery.rows[0]?.sent).toBe(true);

    expect(
      (
        await postWebhook(
          app,
          payload('5513997070701', [
            { id: 'wamid.entry.in.2', body: 'Quero entender melhor como funciona' },
          ]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => decideCalls === 1 && sends.length === 4);
    expect(sends[3]).toEqual({
      type: 'text',
      body: 'Me conta o que você quer entender primeiro',
    });
    expect(sends.filter((send) => send.type === 'reply_buttons')).toHaveLength(1);

    await pool.end();
    await app.close();
  });

  it('resumes an entry flow without duplicating a confirmed first part', async () => {
    const attempts: string[] = [];
    let failSecondOnce = true;
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return validDecision;
        },
        sendWhatsAppText: async ({ body }) => {
          attempts.push(body);
          if (body === entryFlow.messages[1]!.body && failSecondOnce) {
            failSecondOnce = false;
            throw new MetaSendError('temporary entry failure', 'retryable');
          }
          const suffix = body === entryFlow.messages[0]!.body ? '1' : '2';
          return { messageId: `wamid.entry.retry.out.${suffix}` };
        },
        sendWhatsAppReplyButtons: async ({ body }) => {
          attempts.push(body);
          return { messageId: 'wamid.entry.retry.out.3' };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload('5513997070702', [{ id: 'wamid.entry.retry.in', body: 'Olá' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => attempts.length === 2);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{ sent_reply_parts: number; last_error: string | null }>(
        `SELECT sent_reply_parts, last_error
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.entry.retry.in'`,
        [tenantId],
      );
      return result.rows[0]?.sent_reply_parts === 1 && Boolean(result.rows[0]?.last_error);
    });
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.entry.retry.in'`,
      [tenantId],
    );

    await waitFor(() => attempts.length === 4);
    expect(decideCalls).toBe(0);
    expect(attempts).toEqual([
      entryFlow.messages[0]!.body,
      entryFlow.messages[1]!.body,
      entryFlow.messages[1]!.body,
      entryFlow.messages[2]!.body,
    ]);

    const outbound = await pool.query<{ text_body: string }>(
      `SELECT text_body
       FROM messages
       WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])
       ORDER BY external_message_id`,
      [tenantId, ['wamid.entry.retry.out.1', 'wamid.entry.retry.out.2', 'wamid.entry.retry.out.3']],
    );
    expect(outbound.rows.map((row) => row.text_body)).toEqual([
      entryFlow.messages[0]!.body,
      entryFlow.messages[1]!.body,
      entryFlow.messages[2]!.body,
    ]);
    await pool.end();
    await app.close();
  });
});
