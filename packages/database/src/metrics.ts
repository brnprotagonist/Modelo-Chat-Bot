import { Pool, type PoolClient } from 'pg';
import { setTenantPrincipal, type ActorScope } from './principal.js';

export type MetricPeriod = { from: Date; to: Date };

export type PilotMetrics = {
  period: { from: Date; to: Date };
  customersServed: number;
  wonCount: number;
  confirmedValueCents: number;
  quotesAwaitingApproval: number;
  quoteToWonRate: { won: number; quotesPresented: number; rate: number | null };
  quoteReadyCount: number;
  medianTimeToQuoteReadySeconds: number | null;
  pendingPayments: { count: number; amountCents: number };
  humanHandoffs: number;
  hotLeadsWithoutNextStep: number;
  lostReasons: Array<{ reason: string; count: number }>;
};

async function withPrincipal<T>(
  pool: Pool,
  authSubject: string,
  tenantId: string,
  scope: ActorScope,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setTenantPrincipal(client, authSubject, tenantId, scope);
    if (scope === 'PLATFORM_SUPPORT') {
      const platform = await client.query<{ allowed: boolean }>(
        `SELECT app_is_platform_admin() AS allowed`,
      );
      if (platform.rows[0]?.allowed !== true)
        throw new Error('Metric platform support was not authorized');
    } else {
      const membership = await client.query(
        `SELECT 1 FROM memberships WHERE tenant_id = $1 AND auth_subject = $2 AND is_active`,
        [tenantId, authSubject],
      );
      if (membership.rowCount !== 1) throw new Error('Metric tenant membership was not found');
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function number(value: string | null): number {
  return value === null ? 0 : Number(value);
}

export function createMetricsStore(pool: Pool) {
  return {
    async getPilotMetrics(
      authSubject: string,
      tenantId: string,
      period: MetricPeriod,
      scope: ActorScope = 'TENANT',
    ): Promise<PilotMetrics> {
      return withPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const summary = await client.query<{
          customers_served: string;
          won_count: string;
          confirmed_value_cents: string | null;
          quotes_awaiting_approval: string;
          quotes_presented: string;
          quote_ready_count: string;
          median_time_to_quote_ready_seconds: string | null;
          pending_payments_count: string;
          pending_payments_amount_cents: string | null;
          human_handoffs: string;
          hot_leads_without_next_step: string;
        }>(
          `WITH first_quote_ready AS (
             SELECT opportunity_id, min(created_at) AS ready_at
             FROM quote_requests
             WHERE tenant_id = $1
             GROUP BY opportunity_id
           )
           SELECT
             (
               SELECT count(DISTINCT conversations.contact_id)::text
               FROM messages
               JOIN conversations
                 ON conversations.tenant_id = messages.tenant_id
                AND conversations.id = messages.conversation_id
               WHERE messages.tenant_id = $1
                 AND messages.direction = 'INBOUND'
                 AND messages.sent_at >= $2 AND messages.sent_at < $3
             ) AS customers_served,
             (
               SELECT count(*)::text FROM opportunities
               WHERE tenant_id = $1 AND result = 'WON'
                 AND won_at >= $2 AND won_at < $3
             ) AS won_count,
             (
               SELECT COALESCE(sum(confirmed_amount_cents), 0)::text
               FROM payment_verifications
               WHERE tenant_id = $1 AND status = 'CONFIRMED'
                 AND verified_at >= $2 AND verified_at < $3
             ) AS confirmed_value_cents,
             (
               SELECT count(*)::text FROM quote_requests
               WHERE tenant_id = $1 AND status = 'PENDING'
             ) AS quotes_awaiting_approval,
             (
               SELECT count(*)::text FROM quote_versions
               WHERE tenant_id = $1 AND send_state = 'SENT'
                 AND presented_at >= $2 AND presented_at < $3
             ) AS quotes_presented,
             (
               SELECT count(*)::text
               FROM first_quote_ready
               WHERE ready_at >= $2 AND ready_at < $3
             ) AS quote_ready_count,
             (
               SELECT percentile_cont(0.5) WITHIN GROUP (
                 ORDER BY EXTRACT(EPOCH FROM (first_quote_ready.ready_at - opportunities.started_at))
               )::text
               FROM first_quote_ready
               JOIN opportunities
                 ON opportunities.tenant_id = $1
                AND opportunities.id = first_quote_ready.opportunity_id
               WHERE first_quote_ready.ready_at >= $2 AND first_quote_ready.ready_at < $3
             ) AS median_time_to_quote_ready_seconds,
             (
               SELECT count(*)::text FROM payment_verifications
               WHERE tenant_id = $1 AND status = 'PENDING_VERIFICATION'
                 AND receipt_received_at >= $2 AND receipt_received_at < $3
             ) AS pending_payments_count,
             (
               SELECT COALESCE(sum(COALESCE(payment_verifications.expected_amount_cents, quote_versions.amount_cents)), 0)::text
               FROM payment_verifications
               JOIN quote_versions
                 ON quote_versions.tenant_id = payment_verifications.tenant_id
                AND quote_versions.quote_request_id = payment_verifications.quote_request_id
                AND quote_versions.version = payment_verifications.quote_version
               WHERE payment_verifications.tenant_id = $1
                 AND payment_verifications.status = 'PENDING_VERIFICATION'
                 AND payment_verifications.receipt_received_at >= $2
                 AND payment_verifications.receipt_received_at < $3
             ) AS pending_payments_amount_cents,
             (
               SELECT count(*)::text FROM audit_events
               WHERE tenant_id = $1 AND action = 'CONVERSATION_TAKEOVER'
                 AND created_at >= $2 AND created_at < $3
             ) AS human_handoffs,
             (
               SELECT count(*)::text FROM opportunities
               WHERE tenant_id = $1
                 AND temperature = 'QUENTE'
                 AND proposed_action = 'NONE'
                 AND result IS NULL
             ) AS hot_leads_without_next_step`,
          [tenantId, period.from, period.to],
        );
        const row = summary.rows[0]!;
        const wonCount = number(row.won_count);
        const quotesPresented = number(row.quotes_presented);
        const lost = await client.query<{ reason: string; count: string }>(
          `SELECT lost_reason AS reason, count(*)::text AS count
           FROM opportunities
           WHERE tenant_id = $1 AND result = 'LOST'
             AND lost_at >= $2 AND lost_at < $3
           GROUP BY lost_reason
           ORDER BY count(*) DESC, lost_reason`,
          [tenantId, period.from, period.to],
        );

        return {
          period,
          customersServed: number(row.customers_served),
          wonCount,
          confirmedValueCents: number(row.confirmed_value_cents),
          quotesAwaitingApproval: number(row.quotes_awaiting_approval),
          quoteToWonRate: {
            won: wonCount,
            quotesPresented,
            rate: quotesPresented === 0 ? null : wonCount / quotesPresented,
          },
          quoteReadyCount: number(row.quote_ready_count),
          medianTimeToQuoteReadySeconds:
            row.median_time_to_quote_ready_seconds === null
              ? null
              : Number(row.median_time_to_quote_ready_seconds),
          pendingPayments: {
            count: number(row.pending_payments_count),
            amountCents: number(row.pending_payments_amount_cents),
          },
          humanHandoffs: number(row.human_handoffs),
          hotLeadsWithoutNextStep: number(row.hot_leads_without_next_step),
          lostReasons: lost.rows.map((item) => ({
            reason: item.reason,
            count: Number(item.count),
          })),
        };
      });
    },
  };
}
