import { describe, expect, it } from 'vitest';
import { stepsFromProgress } from '../src/first-steps';
import {
  aiGateHint,
  aiGateText,
  readAiGate,
  trialCtaCopy,
  trialMessage,
} from '../src/subscription-panel';

/** Progresso do assistente com o teste grátis vencido e nenhuma assinatura. */
function expiredTrialFacts(overrides: Record<string, unknown> = {}) {
  return {
    facts: {
      assistantExplained: true,
      assistantPublished: true,
      questionsTested: 3,
      simulatorTested: true,
      subscriptionActive: false,
      subscriptionAllowsAi: false,
      whatsappConnected: true,
      aiEnabled: true,
      firstConversation: true,
      trial: { startedAt: '2026-11-01T12:00:00.000Z', active: false, expired: true },
      ...overrides,
    },
    selfService: true,
    step: 'subscribe_connect' as const,
    billingEnabled: false,
  };
}

describe('portão da IA no painel', () => {
  it('pausa a IA pelo teste grátis vencido', () => {
    const gate = readAiGate(expiredTrialFacts());
    expect(gate).toEqual({ paused: true, reason: 'trial_expired' });
    expect(aiGateText(gate)).toBe('IA pausada · teste grátis vencido');
    expect(aiGateText(gate)).not.toContain('IA atendendo');
  });

  it('pausa a IA pela assinatura pausada quando o teste grátis não é o motivo', () => {
    const gate = readAiGate(
      expiredTrialFacts({
        trial: { startedAt: null, active: false, expired: false },
      }),
    );
    expect(gate).toEqual({ paused: true, reason: 'subscription_paused' });
    expect(aiGateText(gate)).toBe('IA pausada · assinatura pausada');
    expect(aiGateHint(gate)).toContain('O WhatsApp continua conectado');
  });

  it('pausa a IA quando o assistente está desligado', () => {
    const gate = readAiGate(
      expiredTrialFacts({
        aiEnabled: false,
        subscriptionAllowsAi: true,
        trial: { startedAt: null, active: false, expired: false },
      }),
    );
    expect(gate).toEqual({ paused: true, reason: 'ai_disabled' });
    expect(aiGateText(gate)).toBe('IA desligada');
    expect(aiGateHint(gate)).toContain('Meu Assistente');
  });

  it('pausa a IA enquanto o Meu Assistente tem pergunta obrigatória em aberto', () => {
    const gate = readAiGate({
      ...expiredTrialFacts({
        subscriptionAllowsAi: true,
        trial: { startedAt: null, active: false, expired: false },
      }),
      missingAssistantQuestions: ['discount', 'installments', 'deposit'],
    });
    expect(gate).toEqual({ paused: true, reason: 'assistant_incomplete' });
    expect(aiGateText(gate)).toBe('IA pausada: complete o Meu Assistente');
    expect(aiGateHint(gate)).toContain('Meu Assistente');
  });

  it('não afirma pausa quando a cobrança libera a IA', () => {
    const gate = readAiGate(
      expiredTrialFacts({
        subscriptionAllowsAi: true,
        trial: { startedAt: null, active: false, expired: false },
      }),
    );
    expect(gate).toEqual({ paused: false });
    expect(aiGateText(gate)).toBeNull();
    expect(aiGateHint(gate)).toBeNull();
  });

  it('um membro sem leitura do progresso continua sem palpite sobre a IA', () => {
    expect(readAiGate(null)).toBeNull();
    expect(readAiGate({ facts: {} })).toBeNull();
    expect(aiGateText(null)).toBeNull();
  });
});

describe('assinatura com a cobrança desligada', () => {
  it('diz que o pagamento está indisponível em vez de oferecer um Assinar ativo', () => {
    expect(trialCtaCopy(false)).toEqual({
      label: 'Assinar',
      hint: 'Pagamento em breve · cobrança indisponível.',
    });
  });
});

describe('teste grátis sem prazo', () => {
  const exemptTrial = {
    startedAt: '2026-11-01T12:00:00.000Z',
    endsAt: null,
    active: true,
    expired: false,
    exempt: true,
  };

  it('usa exatamente o texto da isenção, sem contagem e sem aviso de teste acabado', () => {
    expect(trialMessage(exemptTrial, null)).toEqual({
      text: 'Teste grátis sem prazo',
      ended: false,
    });
  });

  it('mantém a contagem normal quando a empresa não é isenta', () => {
    expect(
      trialMessage({ ...exemptTrial, exempt: false, endsAt: '2026-11-08T12:00:00.000Z' }, null),
    ).toMatchObject({ ended: false });
    expect(
      trialMessage(
        {
          startedAt: '2026-11-01T12:00:00.000Z',
          endsAt: null,
          active: false,
          expired: true,
          exempt: false,
        },
        null,
      ),
    ).toEqual({ text: 'Seu teste grátis acabou. A IA está pausada.', ended: true });
  });
});

describe('Primeiros passos', () => {
  it('conta o WhatsApp conectado pelo mesmo fato do rodapé, sem exigir assinatura', () => {
    const steps = stepsFromProgress(expiredTrialFacts());
    const connect = steps.find((step) => step.key === 'connect');
    expect(connect?.done).toBe(true);
    expect(steps.filter((step) => step.done)).toHaveLength(steps.length);
  });

  it('com a cobrança ligada, o passo Assinar e conectar exige a assinatura', () => {
    const steps = stepsFromProgress({ ...expiredTrialFacts(), billingEnabled: true });
    expect(steps.find((step) => step.key === 'connect')?.done).toBe(false);
    expect(steps.find((step) => step.key === 'connect')?.label).toBe('Assinar e conectar');
  });
});
