import { describe, expect, it } from 'vitest';
import {
  billingAllowsAi,
  deriveBillingState,
  type BillingAccess,
  type BillingStateFacts,
} from '../src/billing.js';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-20T12:00:00.000Z');

function facts(patch: Partial<BillingStateFacts> = {}): BillingStateFacts {
  return {
    billingExempt: false,
    trialEligible: false,
    trialStartedAt: null,
    billingExemptGraceEndsAt: null,
    status: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    ...patch,
  };
}

describe('deriveBillingState', () => {
  it('exempt vence qualquer outro fato', () => {
    expect(
      deriveBillingState(
        facts({
          billingExempt: true,
          trialEligible: true,
          trialStartedAt: new Date(now.getTime() - 30 * DAY),
          status: 'paused',
          currentPeriodEnd: new Date(now.getTime() - 30 * DAY),
        }),
        now,
      ),
    ).toEqual({ state: 'exempt', daysLeft: null, graceEndsAt: null });
  });

  it('teste ainda não iniciado conta 7 dias', () => {
    expect(deriveBillingState(facts({ trialEligible: true }), now)).toEqual({
      state: 'trial',
      daysLeft: 7,
      graceEndsAt: null,
    });
  });

  it('teste iniciado conta os dias que faltam, com teto para cima', () => {
    const startedAt = new Date(now.getTime() - 2 * DAY);
    expect(
      deriveBillingState(facts({ trialEligible: true, trialStartedAt: startedAt }), now),
    ).toEqual({ state: 'trial', daysLeft: 5, graceEndsAt: null });
    const startedHalfDayAgo = new Date(now.getTime() - 2.5 * DAY);
    expect(
      deriveBillingState(facts({ trialEligible: true, trialStartedAt: startedHalfDayAgo }), now),
    ).toEqual({ state: 'trial', daysLeft: 5, graceEndsAt: null });
  });

  it('assinatura com período vigente está ativa, inclusive cancelada-agendada', () => {
    const periodEnd = new Date(now.getTime() + 10 * DAY);
    expect(
      deriveBillingState(facts({ status: 'active', currentPeriodEnd: periodEnd }), now),
    ).toEqual({ state: 'active', daysLeft: null, graceEndsAt: null });
    expect(
      deriveBillingState(
        facts({ status: 'active', currentPeriodEnd: periodEnd, cancelAtPeriodEnd: true }),
        now,
      ),
    ).toEqual({ state: 'active', daysLeft: null, graceEndsAt: null });
  });

  it('cancelamento agendado vencido é cancelada, não pendente', () => {
    const periodEnd = new Date(now.getTime() - 2 * DAY);
    expect(
      deriveBillingState(
        facts({ status: 'active', currentPeriodEnd: periodEnd, cancelAtPeriodEnd: true }),
        now,
      ),
    ).toEqual({ state: 'canceled', daysLeft: null, graceEndsAt: null });
    expect(
      deriveBillingState(facts({ status: 'canceled', currentPeriodEnd: periodEnd }), now),
    ).toEqual({ state: 'canceled', daysLeft: null, graceEndsAt: null });
  });

  it('período vencido dentro da tolerância é pendente com o fim da tolerância', () => {
    const periodEnd = new Date(now.getTime() - 2 * DAY);
    expect(
      deriveBillingState(facts({ status: 'pending', currentPeriodEnd: periodEnd }), now),
    ).toEqual({
      state: 'pending',
      daysLeft: 3,
      graceEndsAt: new Date(periodEnd.getTime() + 5 * DAY).toISOString(),
    });
  });

  it('janela pós-isenção é pendente com os dias até o fim dela', () => {
    const graceEndsAt = new Date(now.getTime() + 3 * DAY);
    expect(
      deriveBillingState(
        facts({
          trialEligible: true,
          trialStartedAt: new Date(now.getTime() - 30 * DAY),
          billingExemptGraceEndsAt: graceEndsAt,
        }),
        now,
      ),
    ).toEqual({ state: 'pending', daysLeft: 3, graceEndsAt: graceEndsAt.toISOString() });
    // Fora da janela, sem assinatura válida, a IA pausa — como promete o modal.
    expect(
      deriveBillingState(
        facts({
          trialEligible: true,
          trialStartedAt: new Date(now.getTime() - 30 * DAY),
          billingExemptGraceEndsAt: new Date(now.getTime() - DAY),
        }),
        now,
      ),
    ).toEqual({ state: 'paused', daysLeft: null, graceEndsAt: null });
  });

  it('convite sem teste: tolerância vencida pausa, sem tolerância segue legado', () => {
    const gracePassed = {
      trialEligible: false,
      billingExemptGraceEndsAt: new Date(now.getTime() - DAY),
    };
    expect(deriveBillingState(facts(gracePassed), now)).toEqual({
      state: 'paused',
      daysLeft: null,
      graceEndsAt: null,
    });
    // Empresa legada que nunca teve janela pós-isenção não muda.
    expect(deriveBillingState(facts(), now)).toEqual({
      state: 'normal',
      daysLeft: null,
      graceEndsAt: null,
    });
    // Assinatura válida vence a tolerância vencida.
    expect(
      deriveBillingState(
        facts({
          ...gracePassed,
          status: 'active',
          currentPeriodEnd: new Date(now.getTime() + 10 * DAY),
        }),
        now,
      ),
    ).toEqual({ state: 'active', daysLeft: null, graceEndsAt: null });
  });

  it('pausada pelo status ou pela tolerância vencida', () => {
    expect(deriveBillingState(facts({ status: 'paused' }), now)).toEqual({
      state: 'paused',
      daysLeft: null,
      graceEndsAt: null,
    });
    const periodEnd = new Date(now.getTime() - 6 * DAY);
    expect(
      deriveBillingState(facts({ status: 'active', currentPeriodEnd: periodEnd }), now),
    ).toEqual({
      state: 'paused',
      daysLeft: null,
      graceEndsAt: null,
    });
  });

  it('sem assinatura e sem teste é normal; teste vencido sem assinatura também', () => {
    expect(deriveBillingState(facts(), now)).toEqual({
      state: 'normal',
      daysLeft: null,
      graceEndsAt: null,
    });
    expect(
      deriveBillingState(
        facts({ trialEligible: true, trialStartedAt: new Date(now.getTime() - 8 * DAY) }),
        now,
      ),
    ).toEqual({ state: 'normal', daysLeft: null, graceEndsAt: null });
  });
});

describe('billingAllowsAi com elegibilidade e tolerância pós-isenção', () => {
  function access(patch: Partial<BillingAccess> = {}): BillingAccess {
    return {
      selfService: false,
      billingExempt: false,
      trialEligible: false,
      billingExemptGraceEndsAt: null,
      trialStartedAt: null,
      status: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      ...patch,
    };
  }

  it('empresa de convite elegível segue a regra do teste, não o legado', () => {
    const startedAt = new Date(now.getTime() - 8 * DAY);
    expect(
      billingAllowsAi(access({ trialEligible: true, trialStartedAt: startedAt }), now, true),
    ).toBe(false);
    expect(
      billingAllowsAi(
        access({ trialEligible: true, trialStartedAt: new Date(now.getTime() - DAY) }),
        now,
        false,
      ),
    ).toBe(true);
    expect(billingAllowsAi(access({ trialEligible: true }), now, false)).toBe(true);
    // Sem elegibilidade, vale exatamente a resposta legada.
    expect(billingAllowsAi(access(), now, true)).toBe(true);
    expect(billingAllowsAi(access(), now, false)).toBe(false);
  });

  it('tolerância pós-isenção libera até o fim dela e pausa depois', () => {
    const graceEndsAt = new Date(now.getTime() + 5 * DAY);
    const withGrace = access({
      trialEligible: true,
      trialStartedAt: new Date(now.getTime() - 30 * DAY),
      billingExemptGraceEndsAt: graceEndsAt,
    });
    expect(billingAllowsAi(withGrace, new Date(graceEndsAt.getTime() - 1000), false)).toBe(true);
    expect(billingAllowsAi(withGrace, graceEndsAt, false)).toBe(false);
  });

  it('convite sem teste nem assinatura: tolerância vencida bloqueia apesar do legado', () => {
    const graceEndsAt = new Date(now.getTime() - DAY);
    const invited = access({ billingExemptGraceEndsAt: graceEndsAt });
    // O portão principal passa legado `true` para empresa sem assinatura…
    expect(billingAllowsAi(invited, now, true)).toBe(false);
    // …mas empresa que nunca teve janela pós-isenção mantém o legado exato.
    expect(billingAllowsAi(access(), now, true)).toBe(true);
    expect(billingAllowsAi(access(), now, false)).toBe(false);
    // Assinatura válida libera mesmo com a tolerância vencida.
    expect(
      billingAllowsAi(
        access({
          billingExemptGraceEndsAt: graceEndsAt,
          status: 'active',
          currentPeriodEnd: new Date(now.getTime() + DAY),
        }),
        now,
        true,
      ),
    ).toBe(true);
    // Dentro da janela continua liberada antes do fim dela.
    expect(
      billingAllowsAi(
        access({ billingExemptGraceEndsAt: new Date(now.getTime() + DAY) }),
        now,
        true,
      ),
    ).toBe(true);
  });
});
