import { describe, expect, it } from 'vitest';
import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
import { HUMAN_CONTROL_SKIP_REASON, processSalesJob } from '../src/sales/worker.js';
import { WHATSAPP_WINDOW_CLOSED_REASON } from '../src/sales/meta.js';

type Database = ReturnType<typeof createDatabase>;

const job = {
  id: 'job-latencia',
  tenantId: '11111111-1111-4111-8111-111111111111',
  conversationId: '22222222-2222-4222-8222-222222222222',
  phoneNumberId: 'phone-latencia',
  latestExternalMessageId: 'wamid.latencia',
  generation: '1',
  decisionGeneration: null,
  decision: null,
  sendState: 'NONE',
  sentReplyParts: 0,
  claimToken: 'claim-latencia',
} as unknown as ClaimedSalesJob;

const gateReads = [
  'tenantAiEnabled',
  'subscriptionAllowsAi',
  'conversationHasMessageSinceAiEnabled',
  'messageLimitReached',
  'conversationAppReplyPaused',
  'conversationSilence',
  'listPendingMediaForSalesJob',
  'getConversationLastInbound',
  'loadSalesContextData',
] as const;

/** Banco de teste em que cada leitura do portão fica pendente até o teste soltar. */
function pendingGateDatabase() {
  const started: string[] = [];
  const settle = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (e: unknown) => void }
  >();
  const settled: unknown[] = [];
  const database: Record<string, unknown> = {
    settleSalesJob: async (_job: unknown, outcome: unknown) => {
      settled.push(outcome);
    },
  };
  for (const name of gateReads) {
    database[name] = () => {
      started.push(name);
      return new Promise((resolve, reject) => settle.set(name, { resolve, reject }));
    };
  }
  return { database: database as unknown as Database, started, settle, settled };
}

describe('latência do turno de vendas', () => {
  it('começa as leituras dos portões juntas, sem esperar uma pela outra', async () => {
    const { database, started, settle, settled } = pendingGateDatabase();
    let decideCalls = 0;
    const turn = processSalesJob({
      database,
      job,
      adapters: {
        decide: async () => {
          decideCalls += 1;
          throw new Error('o modelo não pode ser chamado');
        },
        sendWhatsAppText: async () => ({ messageId: 'nunca' }),
      },
    });
    await Promise.resolve();

    // Em produção cada leitura custa centenas de milissegundos: as nove saem
    // antes de qualquer uma responder.
    expect([...started].sort()).toEqual([...gateReads].sort());

    // O primeiro portão fecha o turno. As leituras que ninguém vai usar falham
    // depois, e a falha não pode virar rejeição sem dono.
    settle.get('tenantAiEnabled')!.resolve(false);
    const outcome = await turn;
    for (const name of gateReads.slice(1)) settle.get(name)!.reject(new Error(`${name} falhou`));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(outcome).toEqual({ outcome: 'without_send', reason: 'AI is disabled for this tenant' });
    expect(settled).toEqual([
      { outcome: 'without_send', reason: 'AI is disabled for this tenant' },
    ]);
    expect(decideCalls).toBe(0);
  });

  it('mantém a ordem dos portões: a falha de leitura do controle ainda vira retry', async () => {
    const { database, settle } = pendingGateDatabase();
    const turn = processSalesJob({
      database,
      job,
      adapters: {
        decide: async () => {
          throw new Error('o modelo não pode ser chamado');
        },
        sendWhatsAppText: async () => ({ messageId: 'nunca' }),
      },
    });
    await Promise.resolve();
    settle.get('conversationSilence')!.reject(new Error('controle indisponível'));
    settle.get('loadSalesContextData')!.reject(new Error('dados indisponíveis'));
    settle.get('listPendingMediaForSalesJob')!.resolve([]);
    settle.get('tenantAiEnabled')!.resolve(true);
    settle.get('subscriptionAllowsAi')!.resolve(true);
    settle.get('conversationHasMessageSinceAiEnabled')!.resolve(true);
    settle.get('messageLimitReached')!.resolve(false);
    settle.get('conversationAppReplyPaused')!.resolve(false);

    expect(await turn).toEqual({ outcome: 'retry', reason: 'controle indisponível' });
  });

  it('segue os portões sem esperar o espelho do alerta de cobrança, que termina antes da liquidação', async () => {
    const { database, settle, settled } = pendingGateDatabase();
    let releaseAlert!: () => void;
    Object.assign(database, {
      syncAiPausedAlert: () =>
        new Promise<void>((resolve) => {
          releaseAlert = resolve;
        }),
      ensurePaymentVerificationForIncoming: async () => null,
    });
    const events: string[] = [];
    const turn = processSalesJob({
      database,
      job,
      logger: {
        info: (bindings) => events.push(String(bindings.event)),
        warn: () => undefined,
        error: () => undefined,
      },
      adapters: {
        decide: async () => {
          throw new Error('o modelo não pode ser chamado');
        },
        sendWhatsAppText: async () => ({ messageId: 'nunca' }),
      },
    });
    settle.get('tenantAiEnabled')!.resolve(true);
    settle.get('subscriptionAllowsAi')!.resolve(true);
    settle.get('conversationHasMessageSinceAiEnabled')!.resolve(true);
    settle.get('messageLimitReached')!.resolve(false);
    settle.get('conversationAppReplyPaused')!.resolve(false);
    settle.get('conversationSilence')!.resolve({ silent: true, reason: 'HUMAN_ACTIVE' });
    settle.get('listPendingMediaForSalesJob')!.resolve([]);
    settle.get('loadSalesContextData')!.resolve(null);

    for (let tick = 0; tick < 50 && !events.includes('sales_turn_silenced_by_human'); tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(events).toContain('sales_turn_silenced_by_human');
    expect(settled).toEqual([]);

    releaseAlert();
    expect(await turn).toEqual({ outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON });
    expect(settled).toEqual([{ outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON }]);
  });

  it('fora da janela de 24 horas não espera o contexto da rodada', async () => {
    const { database, settle, settled } = pendingGateDatabase();
    Object.assign(database, { ensurePaymentVerificationForIncoming: async () => null });
    let decideCalls = 0;
    const turn = processSalesJob({
      database,
      job,
      adapters: {
        decide: async () => {
          decideCalls += 1;
          throw new Error('o modelo não pode ser chamado');
        },
        sendWhatsAppText: async () => ({ messageId: 'nunca' }),
      },
    });
    settle.get('tenantAiEnabled')!.resolve(true);
    settle.get('subscriptionAllowsAi')!.resolve(true);
    settle.get('conversationHasMessageSinceAiEnabled')!.resolve(true);
    settle.get('messageLimitReached')!.resolve(false);
    settle.get('conversationAppReplyPaused')!.resolve(false);
    settle.get('conversationSilence')!.resolve({ silent: false });
    settle.get('listPendingMediaForSalesJob')!.resolve([]);
    settle.get('getConversationLastInbound')!.resolve({
      externalMessageId: 'wamid.latencia',
      receivedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    // `loadSalesContextData` fica pendente de propósito: se o turno a esperasse,
    // o teste inteiro estouraria o prazo em vez de terminar sem envio.

    expect(await turn).toEqual({
      outcome: 'without_send',
      reason: WHATSAPP_WINDOW_CLOSED_REASON,
    });
    expect(settled).toEqual([{ outcome: 'without_send', reason: WHATSAPP_WINDOW_CLOSED_REASON }]);
    expect(decideCalls).toBe(0);
  });
});
