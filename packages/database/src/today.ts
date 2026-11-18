import type { ActorScope } from './principal.js';
import { readMembershipAccess, type TenantTransaction } from './tenant-transaction.js';

export type TodayPeriod = { from: Date; to: Date };

export type TodaySummary = {
  conversations: number;
  sales: number;
  conversionRate: number | null;
  aiResponseSeconds: number | null;
  humanResponseSeconds: number | null;
  openPendencies: number;
};

function number(value: string | null): number {
  return value === null ? 0 : Number(value);
}

function optionalNumber(value: string | null): number | null {
  return value === null ? null : Number(value);
}

/**
 * Números do topo de Hoje. Cada métrica sai de uma tabela que registra o fato:
 * conversa com mensagem no período, venda confirmada em `opportunities`,
 * resposta enviada depois de uma mensagem recebida e Pendência fechada.
 * Sem fato no período a métrica volta `null` para a tela mostrar "Sem dado".
 */
export function createTodayStore(transactions: TenantTransaction) {
  return {
    async getTodaySummary(
      authSubject: string,
      tenantId: string,
      period: TodayPeriod,
      scope: ActorScope = 'TENANT',
    ): Promise<TodaySummary> {
      return transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const access = await readMembershipAccess(client, { authSubject, tenantId, scope });
        if (scope === 'PLATFORM_SUPPORT') {
          if (access?.role !== 'PLATFORM_ADMIN')
            throw new Error('Today summary platform support was not authorized');
        } else if (!access) {
          throw new Error('Today summary tenant membership was not found');
        }
        const summary = await client.query<{
          conversations: string;
          sales: string;
          ai_response_seconds: string | null;
          human_response_seconds: string | null;
          open_pendencies: string;
        }>(
          `WITH ordered_messages AS (
             SELECT
               messages.conversation_id,
               messages.direction,
               messages.sent_at,
               lag(messages.direction) OVER conversation_order AS previous_direction,
               lag(messages.sent_at) OVER conversation_order AS previous_sent_at
             FROM messages
             WHERE messages.tenant_id = $1
             WINDOW conversation_order AS (
               PARTITION BY messages.conversation_id
               ORDER BY messages.sent_at, messages.id
             )
           ),
           response_times AS (
             SELECT EXTRACT(EPOCH FROM (sent_at - previous_sent_at)) AS seconds
             FROM ordered_messages
             WHERE direction = 'OUTBOUND'
               AND previous_direction = 'INBOUND'
               AND sent_at >= $2 AND sent_at < $3
           )
           SELECT
             (
               SELECT count(DISTINCT conversation_id)::text
               FROM messages
               WHERE tenant_id = $1 AND sent_at >= $2 AND sent_at < $3
             ) AS conversations,
             (
               SELECT count(*)::text FROM opportunities
               WHERE tenant_id = $1 AND result = 'WON'
                 AND won_at >= $2 AND won_at < $3
             ) AS sales,
             (SELECT avg(seconds)::text FROM response_times) AS ai_response_seconds,
             (
               SELECT avg(EXTRACT(EPOCH FROM (closed_at - opened_at)))::text
               FROM actionable_pendencies
               WHERE tenant_id = $1
                 AND status IN ('RESOLVED', 'ASSUMED')
                 AND closed_at >= $2 AND closed_at < $3
             ) AS human_response_seconds,
             (
               (SELECT count(*) FROM quote_requests
                WHERE tenant_id = $1 AND status = 'PENDING')
               + (SELECT count(*) FROM payment_verifications
                  WHERE tenant_id = $1 AND status = 'PENDING_VERIFICATION')
               + (SELECT count(*) FROM actionable_pendencies
                  WHERE tenant_id = $1 AND status = 'OPEN'
                    AND kind IN ('HUMAN_REQUEST', 'CRITICAL_BLOCK'))
             )::text AS open_pendencies`,
          [tenantId, period.from, period.to],
        );
        const row = summary.rows[0]!;
        const conversations = number(row.conversations);
        const sales = number(row.sales);
        return {
          conversations,
          sales,
          conversionRate: conversations === 0 ? null : sales / conversations,
          aiResponseSeconds: optionalNumber(row.ai_response_seconds),
          humanResponseSeconds: optionalNumber(row.human_response_seconds),
          openPendencies: number(row.open_pendencies),
        };
      });
    },
  };
}
