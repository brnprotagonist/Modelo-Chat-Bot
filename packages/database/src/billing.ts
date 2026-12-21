import type { Pool, PoolClient } from 'pg';
import { createTenantTransaction, isOwner } from './tenant-transaction.js';
import type { ActorScope } from './principal.js';

export type SubscriptionState = 'pending' | 'active' | 'paused' | 'canceled';
export type SubscriptionMethod = 'pix' | 'card';

export type BillingSubscriptionSummary = {
  id: string;
  tenantId: string;
  status: SubscriptionState;
  method: SubscriptionMethod | null;
  planId: string;
  amountCents: number;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  graceEndsAt: Date | null;
  daysOfGraceLeft: number;
  banner: boolean;
  externalCustomerId: string | null;
  /** Sessão de Checkout em aberto aguardando o cliente; null depois de concluída/expirada. */
  checkoutSessionId: string | null;
};

type SubscriptionRow = {
  id: string;
  tenant_id: string;
  status: SubscriptionState;
  method: SubscriptionMethod | null;
  plan_id: string;
  amount_cents: number;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
  external_customer_id: string | null;
  checkout_session_id: string | null;
};

export const GRACE_PERIOD_MS = 5 * 24 * 60 * 60 * 1000;
export const CANCEL_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
export const TRIAL_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Fatos de cobrança de uma empresa: teste grátis e a assinatura, se houver. */
export type BillingAccess = {
  /** Empresa criada pelo cadastro público; segue dirigindo o onboarding. */
  selfService: boolean;
  /** Isenção da plataforma: teste grátis sem prazo, independente da assinatura. */
  billingExempt: boolean;
  /**
   * Direito aos 7 dias de teste. A leitura inclui as empresas do cadastro
   * público criadas antes da coluna (mesmo fato do backfill da 0076).
   */
  trialEligible: boolean;
  /** Fim da tolerância de 5 dias aberta ao remover a isenção; null fora dela. */
  billingExemptGraceEndsAt: Date | null;
  trialStartedAt: Date | null;
  status: SubscriptionState | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
};

export type BillingState =
  'exempt' | 'trial' | 'active' | 'pending' | 'paused' | 'canceled' | 'normal';

/** Estado exibível de cobrança, derivado no servidor para lista e detalhe. */
export type BillingStateSummary = {
  state: BillingState;
  /** Dias restantes; só `trial` e `pending` têm contagem. */
  daysLeft: number | null;
  /** Fim da tolerância vigente em `pending`; null nos demais estados. */
  graceEndsAt: string | null;
};

/** Fatos crus dos quais `deriveBillingState` calcula o estado exibível. */
export type BillingStateFacts = {
  billingExempt: boolean;
  trialEligible: boolean;
  trialStartedAt: Date | null;
  billingExemptGraceEndsAt: Date | null;
  status: SubscriptionState | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
};

export type BillingTrial = {
  startedAt: Date | null;
  endsAt: Date | null;
  active: boolean;
  expired: boolean;
  /** Isenção da plataforma: o teste não tem prazo. */
  exempt: boolean;
};

export function billingTrial(startedAt: Date | null, now: Date, exempt = false): BillingTrial {
  if (exempt) {
    return { startedAt, endsAt: null, active: true, expired: false, exempt: true };
  }
  if (!startedAt) {
    return { startedAt: null, endsAt: null, active: false, expired: false, exempt: false };
  }
  const endsAt = new Date(startedAt.getTime() + TRIAL_PERIOD_MS);
  const active = now.getTime() < endsAt.getTime();
  return { startedAt, endsAt, active, expired: !active, exempt: false };
}

/** Assinatura cobrada: ativa ou pendente dentro da tolerância de 5 dias. */
export function subscriptionPeriodAllowsAi(
  status: SubscriptionState | null,
  currentPeriodEnd: Date | null,
  now: Date,
): boolean {
  if (status !== 'active' && status !== 'pending') return false;
  if (!currentPeriodEnd) return false;
  return now.getTime() < currentPeriodEnd.getTime() + GRACE_PERIOD_MS;
}

/**
 * Regra única de cobrança para a IA. A empresa isenta pela plataforma responde
 * sem prazo, antes de qualquer recorte de teste ou assinatura. Logo depois de
 * removida a isenção, a tolerância pós-isenção libera a IA como a tolerância
 * da assinatura. A empresa elegível ao teste responde nele — ainda não
 * iniciado ou dentro dos 7 dias — ou com assinatura válida; quem não é
 * elegível segue a resposta legada de cada ponto.
 */
export function billingAllowsAi(
  access: BillingAccess,
  now: Date,
  legacyAllowsAi: boolean,
): boolean {
  if (access.billingExempt) return true;
  if (access.billingExemptGraceEndsAt && now.getTime() < access.billingExemptGraceEndsAt.getTime())
    return true;
  if (!access.trialEligible) {
    // A tolerância pós-isenção vencida com o fim marcado: sem assinatura
    // válida a IA pausa, como promete o modal ao remover a isenção. Quem
    // nunca teve a janela segue exatamente a resposta legada.
    if (
      access.billingExemptGraceEndsAt &&
      !subscriptionPeriodAllowsAi(access.status, access.currentPeriodEnd, now)
    ) {
      return false;
    }
    return legacyAllowsAi;
  }
  if (access.trialStartedAt === null) return true;
  if (now.getTime() < access.trialStartedAt.getTime() + TRIAL_PERIOD_MS) return true;
  return subscriptionPeriodAllowsAi(access.status, access.currentPeriodEnd, now);
}

/**
 * Deriva o estado exibível da cobrança dos fatos guardados e do relógio.
 * Usa as datas, não só o status gravado, porque o worker de tempo roda em
 * ciclo e a leitura da plataforma não pode mostrar "em dia" um período já
 * vencido. A tolerância pós-isenção conta como `pending`, com os dias que
 * faltam até o fim dela.
 */
export function deriveBillingState(facts: BillingStateFacts, now: Date): BillingStateSummary {
  if (facts.billingExempt) return { state: 'exempt', daysLeft: null, graceEndsAt: null };

  if (facts.trialEligible) {
    if (!facts.trialStartedAt) return { state: 'trial', daysLeft: 7, graceEndsAt: null };
    const trialEndsAt = facts.trialStartedAt.getTime() + TRIAL_PERIOD_MS;
    if (now.getTime() < trialEndsAt) {
      return {
        state: 'trial',
        daysLeft: Math.ceil((trialEndsAt - now.getTime()) / DAY_MS),
        graceEndsAt: null,
      };
    }
  }

  const periodEnd = facts.currentPeriodEnd;
  const subscriptionGraceEndsAt = periodEnd
    ? new Date(periodEnd.getTime() + GRACE_PERIOD_MS)
    : null;

  // Período pago ainda vale, inclusive para o cancelamento agendado que só
  // encerra no fim dele.
  if (
    periodEnd &&
    now.getTime() < periodEnd.getTime() &&
    (facts.status === 'active' ||
      facts.status === 'pending' ||
      facts.status === 'canceled' ||
      facts.cancelAtPeriodEnd)
  ) {
    return { state: 'active', daysLeft: null, graceEndsAt: null };
  }

  if (facts.billingExemptGraceEndsAt && now.getTime() < facts.billingExemptGraceEndsAt.getTime()) {
    return {
      state: 'pending',
      daysLeft: Math.ceil((facts.billingExemptGraceEndsAt.getTime() - now.getTime()) / DAY_MS),
      graceEndsAt: facts.billingExemptGraceEndsAt.toISOString(),
    };
  }

  // Vencido o período pago, o cancelamento agendado já é cancelamento, mesmo
  // antes de o worker de tempo gravar o status.
  if (facts.status === 'canceled' || facts.cancelAtPeriodEnd) {
    return { state: 'canceled', daysLeft: null, graceEndsAt: null };
  }

  if (
    (facts.status === 'active' || facts.status === 'pending') &&
    subscriptionGraceEndsAt &&
    now.getTime() < subscriptionGraceEndsAt.getTime()
  ) {
    return {
      state: 'pending',
      daysLeft: Math.ceil((subscriptionGraceEndsAt.getTime() - now.getTime()) / DAY_MS),
      graceEndsAt: subscriptionGraceEndsAt.toISOString(),
    };
  }

  if (
    facts.status === 'paused' ||
    ((facts.status === 'active' || facts.status === 'pending') &&
      subscriptionGraceEndsAt &&
      now.getTime() >= subscriptionGraceEndsAt.getTime()) ||
    // Tolerância pós-isenção vencida sem assinatura válida (as válidas já
    // saíram acima como ativa ou pendente): a IA pausa, como promete o modal.
    (facts.billingExemptGraceEndsAt !== null &&
      now.getTime() >= facts.billingExemptGraceEndsAt.getTime())
  ) {
    return { state: 'paused', daysLeft: null, graceEndsAt: null };
  }

  return { state: 'normal', daysLeft: null, graceEndsAt: null };
}

/**
 * Um evento atrasado pode trazer um fim de período mais antigo do que o já
 * confirmado: o período pago nunca anda para trás, e uma renovação legítima
 * (vencimento mais novo) continua estendendo.
 */
function greatestPeriodEnd(current: Date | null, next: Date | null, now: Date): Date {
  const candidate = next ?? current ?? now;
  return current !== null && current.getTime() > candidate.getTime() ? current : candidate;
}

const projection = `
  billing_subscriptions.id,
  billing_subscriptions.tenant_id,
  billing_subscriptions.status,
  billing_subscriptions.method,
  billing_subscriptions.plan_id,
  billing_subscriptions.amount_cents,
  billing_subscriptions.current_period_end,
  billing_subscriptions.cancel_at_period_end,
  billing_subscriptions.external_customer_id,
  billing_subscriptions.checkout_session_id`;

export function mapBillingSubscription(
  row: SubscriptionRow,
  now: Date,
): BillingSubscriptionSummary {
  const periodEnd = row.current_period_end;
  const graceEndsAt = periodEnd ? new Date(periodEnd.getTime() + GRACE_PERIOD_MS) : null;
  const daysOfGraceLeft = graceEndsAt
    ? Math.max(0, Math.ceil((graceEndsAt.getTime() - now.getTime()) / DAY_MS))
    : 0;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    status: row.status,
    method: row.method,
    planId: row.plan_id,
    amountCents: row.amount_cents,
    currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    graceEndsAt,
    daysOfGraceLeft,
    banner: periodEnd !== null && now > periodEnd && row.status !== 'canceled',
    externalCustomerId: row.external_customer_id,
    checkoutSessionId: row.checkout_session_id ?? null,
  };
}

export type CreateBillingSubscriptionInput = {
  method: SubscriptionMethod | null;
  planId: string;
  amountCents: number;
  provider?: string;
  providerIdentifier: string;
  externalSubscriptionId: string | null;
  externalCustomerId: string | null;
  /** Sessão de Checkout hospedado recém-criada; a próxima tentativa a expira antes de criar outra. */
  checkoutSessionId?: string | null;
};

export type BillingWebhookEventInput = {
  eventKey: string;
  eventType: string;
  provider?: string;
  providerSubscriptionId: string | null;
  providerCustomerId: string | null;
  providerIdentifier: string | null;
  targetStatus: SubscriptionState | null;
  periodEnd: Date | null;
  now: Date;
  /** Tenant do metadata do evento; divergência com a linha resolve o evento como ignorado. */
  expectedTenantId?: string | null;
  /** Identificadores aprendidos do evento (ex.: checkout concluído) para gravar na linha. */
  externalSubscriptionId?: string | null;
  externalCustomerId?: string | null;
  method?: SubscriptionMethod | null;
  cancelAtPeriodEnd?: boolean;
};

export type BillingWebhookResult =
  | { status: 'processed'; tenantId: string; subscriptionStatus: SubscriptionState }
  | {
      status: 'ignored';
      /**
       * O evento trouxe outra assinatura para o mesmo Customer enquanto a
       * acompanhada está ativa/pendente: o serviço cancela a extra na
       * Stripe na hora (uma empresa nunca paga duas assinaturas).
       */
      tenantId: string;
      trackedSubscriptionId: string;
      extraSubscriptionId: string;
    }
  | { status: 'duplicate' | 'ignored' | 'not_found' };

export type BillingLifecycleTransition = {
  tenantId: string;
  from: SubscriptionState;
  to: SubscriptionState;
};

export function createBillingStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  async function readBillingAccess(
    client: PoolClient,
    tenantId: string,
  ): Promise<BillingAccess | null> {
    const result = await client.query<{
      self_service: boolean;
      billing_exempt: boolean;
      trial_eligible: boolean;
      billing_exempt_grace_ends_at: Date | null;
      trial_started_at: Date | null;
      status: SubscriptionState | null;
      current_period_end: Date | null;
      cancel_at_period_end: boolean | null;
    }>(
      `SELECT t.created_by_auth_subject IS NOT NULL AS self_service,
              t.billing_exempt,
              (t.trial_eligible OR t.created_by_auth_subject IS NOT NULL) AS trial_eligible,
              t.billing_exempt_grace_ends_at,
              t.trial_started_at,
              b.status,
              b.current_period_end,
              b.cancel_at_period_end
       FROM tenants t
       LEFT JOIN billing_subscriptions b ON b.tenant_id = t.id
       WHERE t.id = $1`,
      [tenantId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      selfService: row.self_service,
      billingExempt: row.billing_exempt,
      trialEligible: row.trial_eligible,
      billingExemptGraceEndsAt: row.billing_exempt_grace_ends_at,
      trialStartedAt: row.trial_started_at,
      status: row.status,
      currentPeriodEnd: row.current_period_end,
      cancelAtPeriodEnd: row.cancel_at_period_end ?? false,
    };
  }

  function actor(authSubject: string, tenantId: string, scope: ActorScope) {
    return { authSubject, tenantId, scope };
  }

  return {
    async createBillingSubscription(
      authSubject: string,
      tenantId: string,
      input: CreateBillingSubscriptionInput,
      scope: ActorScope = 'TENANT',
    ): Promise<
      | { status: 'ok'; subscription: BillingSubscriptionSummary }
      | { status: 'forbidden' | 'conflict' }
    > {
      const currentActor = actor(authSubject, tenantId, scope);
      return transactions.asTenantActor(currentActor, async (client) => {
        if (!(await isOwner(client, currentActor))) return { status: 'forbidden' as const };
        await client.query(`SELECT set_config('app.worker', 'billing', true)`);
        const existing = await client.query<{ status: SubscriptionState }>(
          `SELECT status FROM billing_subscriptions WHERE tenant_id = $1 FOR UPDATE`,
          [tenantId],
        );
        if (existing.rows[0] && existing.rows[0].status !== 'canceled') {
          return { status: 'conflict' as const };
        }
        if (existing.rows[0]) {
          await client.query(
            `UPDATE billing_subscriptions
             SET provider = $8, method = $2, status = 'pending', plan_id = $3, amount_cents = $4,
                 provider_identifier = $5, external_subscription_id = $6,
                 external_customer_id = $7, current_period_end = NULL,
                 cancel_at_period_end = false, cancel_alert_sent_at = NULL,
                 kapso_released_at = NULL, checkout_session_id = $9, updated_at = now()
             WHERE tenant_id = $1`,
            [
              tenantId,
              input.method,
              input.planId,
              input.amountCents,
              input.providerIdentifier,
              input.externalSubscriptionId,
              input.externalCustomerId,
              input.provider ?? 'stripe',
              input.checkoutSessionId ?? null,
            ],
          );
        } else {
          await client.query(
            `INSERT INTO billing_subscriptions (
               tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier,
               external_subscription_id, external_customer_id, checkout_session_id
             ) VALUES ($1, $8, $2, 'pending', $3, $4, $5, $6, $7, $9)`,
            [
              tenantId,
              input.method,
              input.planId,
              input.amountCents,
              input.providerIdentifier,
              input.externalSubscriptionId,
              input.externalCustomerId,
              input.provider ?? 'stripe',
              input.checkoutSessionId ?? null,
            ],
          );
        }
        const row = await client.query<SubscriptionRow>(
          `SELECT ${projection} FROM billing_subscriptions WHERE tenant_id = $1`,
          [tenantId],
        );
        return {
          status: 'ok' as const,
          subscription: mapBillingSubscription(row.rows[0]!, new Date()),
        };
      });
    },

    async getBillingSubscription(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
      now: Date = new Date(),
    ): Promise<
      { status: 'ok'; subscription: BillingSubscriptionSummary | null } | { status: 'forbidden' }
    > {
      const currentActor = actor(authSubject, tenantId, scope);
      return transactions.asTenantActor(currentActor, async (client) => {
        if (!(await isOwner(client, currentActor))) return { status: 'forbidden' as const };
        const row = await client.query<SubscriptionRow>(
          `SELECT ${projection} FROM billing_subscriptions WHERE tenant_id = $1`,
          [tenantId],
        );
        return {
          status: 'ok' as const,
          subscription: row.rows[0] ? mapBillingSubscription(row.rows[0], now) : null,
        };
      });
    },

    /**
     * Portão único da IA. A empresa do cadastro responde durante o teste grátis
     * e depois só com assinatura válida. Empresa sem assinatura fora do
     * cadastro continua liberada; pendente só responde dentro dos 5 dias de
     * tolerância; pausada e cancelada bloqueiam.
     */
    async subscriptionAllowsAi(tenantId: string, now: Date = new Date()): Promise<boolean> {
      return transactions.asWorker('billing', tenantId, async (client) => {
        const access = await readBillingAccess(client, tenantId);
        if (!access) return false;
        return billingAllowsAi(
          access,
          now,
          access.status === null ||
            subscriptionPeriodAllowsAi(access.status, access.currentPeriodEnd, now),
        );
      });
    },

    /** Leitura autorizada do portão de cobrança usada pela conexão do WhatsApp. */
    async getBillingAccess(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
      now: Date = new Date(),
    ): Promise<{ status: 'ok'; trial: BillingTrial; allowsAi: boolean } | { status: 'forbidden' }> {
      const currentActor = actor(authSubject, tenantId, scope);
      return transactions.asTenantActor(currentActor, async (client) => {
        if (!(await isOwner(client, currentActor))) return { status: 'forbidden' as const };
        const access = await readBillingAccess(client, tenantId);
        if (!access) return { status: 'forbidden' as const };
        return {
          status: 'ok' as const,
          trial: billingTrial(access.trialStartedAt, now, access.billingExempt),
          allowsAi: billingAllowsAi(access, now, access.status === 'active'),
        };
      });
    },

    /** Cancelamento: fica valendo até o fim do período pago. */
    async requestBillingCancellation(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
      now: Date = new Date(),
    ): Promise<
      | {
          status: 'ok';
          subscription: BillingSubscriptionSummary;
          alertPending: boolean;
          provider: string;
          externalSubscriptionId: string | null;
        }
      | { status: 'forbidden' }
      | { status: 'not_found' }
    > {
      const currentActor = actor(authSubject, tenantId, scope);
      return transactions.asTenantActor(currentActor, async (client) => {
        if (!(await isOwner(client, currentActor))) return { status: 'forbidden' as const };
        await client.query(`SELECT set_config('app.worker', 'billing', true)`);
        const existing = await client.query<
          SubscriptionRow & {
            cancel_alert_sent_at: Date | null;
            provider: string;
            external_subscription_id: string | null;
          }
        >(
          `SELECT ${projection}, billing_subscriptions.cancel_alert_sent_at,
                  billing_subscriptions.provider, billing_subscriptions.external_subscription_id
           FROM billing_subscriptions WHERE tenant_id = $1 FOR UPDATE`,
          [tenantId],
        );
        const row = existing.rows[0];
        if (!row) return { status: 'not_found' as const };
        await client.query(
          `UPDATE billing_subscriptions
           SET cancel_at_period_end = true, updated_at = now()
           WHERE tenant_id = $1`,
          [tenantId],
        );
        return {
          status: 'ok' as const,
          subscription: mapBillingSubscription({ ...row, cancel_at_period_end: true }, now),
          alertPending: row.cancel_alert_sent_at === null && row.status !== 'canceled',
          provider: row.provider,
          externalSubscriptionId: row.external_subscription_id,
        };
      });
    },

    /** Reserva o envio do alerta: uma única chamada vence a corrida. */
    async claimBillingCancelAlert(tenantId: string, now: Date = new Date()): Promise<boolean> {
      return transactions.asWorker('billing', tenantId, async (client) => {
        const claimed = await client.query(
          `UPDATE billing_subscriptions
           SET cancel_alert_sent_at = $2, updated_at = now()
           WHERE tenant_id = $1 AND cancel_alert_sent_at IS NULL
           RETURNING id`,
          [tenantId, now],
        );
        return claimed.rowCount === 1;
      });
    },

    async clearBillingCancelAlert(tenantId: string): Promise<void> {
      await transactions.asWorker('billing', tenantId, async (client) => {
        await client.query(
          `UPDATE billing_subscriptions SET cancel_alert_sent_at = NULL WHERE tenant_id = $1`,
          [tenantId],
        );
      });
    },

    async applyBillingWebhookEvent(input: BillingWebhookEventInput): Promise<BillingWebhookResult> {
      return transactions.asWorker('billing', null, async (client) => {
        const claimed = await client.query(
          `INSERT INTO billing_webhook_events (
             provider, event_key, event_type, external_subscription_id, processed_at
           ) VALUES ($5, $1, $2, $3, $4)
           ON CONFLICT (provider, event_key) DO NOTHING
           RETURNING id`,
          [
            input.eventKey,
            input.eventType,
            input.providerSubscriptionId,
            input.now,
            input.provider ?? 'stripe',
          ],
        );
        if (claimed.rowCount === 0) return { status: 'duplicate' as const };
        if (input.targetStatus === null) return { status: 'ignored' as const };
        const targetStatus = input.targetStatus;

        // A empresa só é resolvida pelos identificadores guardados no
        // cadastro; nada do payload escolhe o tenant. O tenant do metadata
        // do evento só confere: divergência ignora o evento.
        const found = await client.query<
          SubscriptionRow & { provider_identifier: string; external_subscription_id: string | null }
        >(
          `SELECT ${projection}, billing_subscriptions.provider_identifier,
                  billing_subscriptions.external_subscription_id
           FROM billing_subscriptions
           WHERE ($1::text IS NOT NULL AND external_subscription_id = $1)
              OR ($2::text IS NOT NULL AND external_customer_id = $2)
              OR ($3::text IS NOT NULL AND provider_identifier = $3)
           LIMIT 1
           FOR UPDATE`,
          [input.providerSubscriptionId, input.providerCustomerId, input.providerIdentifier],
        );
        const row = found.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (input.expectedTenantId && row.tenant_id !== input.expectedTenantId) {
          return { status: 'ignored' as const };
        }
        const eventCustomerId = input.externalCustomerId ?? input.providerCustomerId;
        if (
          eventCustomerId &&
          row.external_customer_id &&
          row.external_customer_id !== eventCustomerId
        ) {
          return { status: 'ignored' as const };
        }
        if (
          input.externalSubscriptionId &&
          row.external_subscription_id &&
          row.external_subscription_id !== input.externalSubscriptionId
        ) {
          // Outra assinatura do mesmo Customer (ex.: duas sessões de
          // Checkout concluídas): a acompanhada continua valendo e o
          // serviço cancela a extra na Stripe — nunca duas cobranças.
          if (row.status === 'active' || row.status === 'pending') {
            return {
              status: 'ignored' as const,
              tenantId: row.tenant_id,
              trackedSubscriptionId: row.external_subscription_id,
              extraSubscriptionId: input.externalSubscriptionId,
            };
          }
          return { status: 'ignored' as const };
        }
        // Cancelada não volta: um evento atrasado do provedor não reativa a
        // assinatura encerrada. Só um novo cadastro cria outra.
        if (row.status === 'canceled' && targetStatus !== 'canceled') {
          return { status: 'ignored' as const };
        }

        const periodEnd =
          targetStatus === 'active'
            ? greatestPeriodEnd(row.current_period_end, input.periodEnd, input.now)
            : row.current_period_end;
        // O cancelamento pedido pelo dono vale ate o fim do mes pago: antes
        // disso a assinatura continua ativa e o worker de tempo encerra no
        // vencimento. Sem periodo pago, encerra na hora.
        const defersCancellation =
          targetStatus === 'canceled' &&
          periodEnd !== null &&
          periodEnd.getTime() > input.now.getTime();
        const status = defersCancellation ? row.status : targetStatus;
        await client.query(
          `UPDATE billing_subscriptions
           SET status = $2,
               current_period_end = $3,
               cancel_at_period_end = CASE WHEN $5::boolean THEN true
                 WHEN $2 = 'canceled' THEN false
                 WHEN $9::boolean IS NOT NULL THEN $9::boolean
                 ELSE cancel_at_period_end END,
               external_subscription_id = COALESCE($6, external_subscription_id),
               external_customer_id = COALESCE($7, external_customer_id),
               checkout_session_id = CASE WHEN $10::boolean THEN NULL
                 ELSE checkout_session_id END,
               method = COALESCE($8, method),
               kapso_released_at = CASE WHEN $2 = 'canceled' AND NOT $5::boolean THEN NULL
                 ELSE kapso_released_at END,
               updated_at = $4
           WHERE tenant_id = $1`,
          [
            row.tenant_id,
            status,
            periodEnd,
            input.now,
            defersCancellation,
            input.externalSubscriptionId ?? null,
            input.externalCustomerId ?? null,
            input.method ?? null,
            input.cancelAtPeriodEnd ?? null,
            // Sessão concluída ou assinatura encerrada: nada fica em aberto
            // para expirar numa próxima tentativa.
            input.eventType === 'checkout.session.completed' || targetStatus === 'canceled',
          ],
        );
        return {
          status: 'processed' as const,
          tenantId: row.tenant_id,
          subscriptionStatus: status,
        };
      });
    },

    /**
     * Regras de tempo com relógio injetado: tolerância de 5 dias vira pausa,
     * 30 dias ou o fim do período cancelam, e o cancelamento agendado vence
     * no fim do mês pago.
     */
    async runBillingLifecycle(now: Date = new Date()): Promise<BillingLifecycleTransition[]> {
      return transactions.asWorker('billing', null, async (client) => {
        const rows = await client.query<{
          tenant_id: string;
          status: SubscriptionState;
          current_period_end: Date | null;
          cancel_at_period_end: boolean;
        }>(
          `SELECT tenant_id, status, current_period_end, cancel_at_period_end
           FROM billing_subscriptions
           WHERE status IN ('active', 'pending', 'paused')
           FOR UPDATE`,
        );
        const transitions: BillingLifecycleTransition[] = [];
        for (const row of rows.rows) {
          const periodEnd = row.current_period_end?.getTime() ?? null;
          let next: SubscriptionState = row.status;
          if (row.cancel_at_period_end && periodEnd !== null && now.getTime() >= periodEnd) {
            next = 'canceled';
          } else if (periodEnd !== null && now.getTime() >= periodEnd + CANCEL_AFTER_MS) {
            next = 'canceled';
          } else if (
            (row.status === 'active' || row.status === 'pending') &&
            periodEnd !== null &&
            now.getTime() >= periodEnd + GRACE_PERIOD_MS
          ) {
            next = 'paused';
          }
          if (next === row.status) continue;
          await client.query(
            `UPDATE billing_subscriptions
             SET status = $2,
                 kapso_released_at = CASE WHEN $2 = 'canceled' THEN NULL
                   ELSE kapso_released_at END,
                 updated_at = $3
             WHERE tenant_id = $1`,
            [row.tenant_id, next, now],
          );
          transitions.push({ tenantId: row.tenant_id, from: row.status, to: next });
        }
        return transitions;
      });
    },

    async listBillingSubscriptionsPendingKapsoRelease(limit = 100): Promise<string[]> {
      return transactions.asWorker('billing', null, async (client) => {
        const result = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM billing_subscriptions
           WHERE status = 'canceled' AND kapso_released_at IS NULL
           ORDER BY updated_at, tenant_id
           LIMIT $1`,
          [limit],
        );
        return result.rows.map((row) => row.tenant_id);
      });
    },

    async markBillingKapsoReleased(tenantId: string, now: Date = new Date()): Promise<void> {
      await transactions.asWorker('billing', tenantId, async (client) => {
        await client.query(
          `UPDATE billing_subscriptions
           SET kapso_released_at = $2, updated_at = now()
           WHERE tenant_id = $1`,
          [tenantId, now],
        );
      });
    },

    /** OWNER usado para chamar a mesma liberação de conta do painel. */
    async getBillingTenantOwner(tenantId: string): Promise<string | null> {
      return transactions.asWorker('billing', tenantId, async (client) => {
        const result = await client.query<{ auth_subject: string }>(
          `SELECT auth_subject FROM memberships
           WHERE tenant_id = $1 AND role = 'OWNER' AND is_active
           ORDER BY created_at LIMIT 1`,
          [tenantId],
        );
        return result.rows[0]?.auth_subject ?? null;
      });
    },
  };
}

export type BillingStore = ReturnType<typeof createBillingStore>;

/** Exposto para os testes e para o worker não duplicarem a regra de 5 dias. */
export function daysBetween(from: Date, to: Date): number {
  return Math.ceil((to.getTime() - from.getTime()) / DAY_MS);
}

export type BillingSubscriptionRow = SubscriptionRow;
export type BillingPoolClient = PoolClient;
