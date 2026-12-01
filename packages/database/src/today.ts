import { APP_REPLY_AI_PAUSE_MS } from './app-reply-pause.js';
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
 *
 * - `conversations`: conversas com pelo menos uma mensagem dentro do período.
 * - `sales`: contatos que chegaram a _Comprou_ (`opportunities.result = 'WON'`)
 *   com `won_at` dentro do período.
 * - `aiResponseSeconds`: média do tempo entre uma mensagem do cliente e a
 *   resposta que a IA enviou em seguida. Só entram pares em que a mensagem do
 *   cliente e a resposta estão no mesmo período, e a resposta saiu com a IA no
 *   controle: nada depois de um takeover e nada dentro dos 15 minutos de pausa
 *   causados por uma resposta do dono pelo app.
 * - `humanResponseSeconds`: média do tempo entre a abertura e o fechamento de
 *   uma Pendência que só uma pessoa resolve (pedido de humano ou bloqueio de
 *   conhecimento), contando as que abriram e fecharam no período. É o tempo até
 *   a pessoa responder, não o tempo de vida de qualquer Pendência.
 * - `openPendencies`: Pendências abertas agora, independentes do período.
 *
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
             SELECT EXTRACT(EPOCH FROM (ordered_messages.sent_at - ordered_messages.previous_sent_at)) AS seconds
             FROM ordered_messages
             JOIN conversations
               ON conversations.tenant_id = $1
              AND conversations.id = ordered_messages.conversation_id
             WHERE ordered_messages.direction = 'OUTBOUND'
               AND ordered_messages.previous_direction = 'INBOUND'
               -- Pergunta e resposta no mesmo período: responder hoje uma
               -- mensagem de ontem não é tempo de resposta do dia.
               AND ordered_messages.previous_sent_at >= $2
               AND ordered_messages.sent_at < $3
               -- Depois de um takeover quem responde é a pessoa, não a IA.
               AND NOT EXISTS (
                 SELECT 1 FROM audit_events
                 WHERE audit_events.tenant_id = $1
                   AND audit_events.action = 'CONVERSATION_TAKEOVER'
                   AND audit_events.target_id = ordered_messages.conversation_id
                   AND audit_events.created_at <= ordered_messages.sent_at
               )
               -- O eco do app do dono pausa a IA por 15 min
               -- (APP_REPLY_AI_PAUSE_MS): resposta dentro da janela saiu do app,
               -- não da IA.
               AND NOT (
                 conversations.last_app_echo_at IS NOT NULL
                 AND ordered_messages.sent_at >= conversations.last_app_echo_at
                 AND ordered_messages.sent_at <
                   conversations.last_app_echo_at + ($4::double precision * interval '1 millisecond')
               )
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
                 AND kind IN ('HUMAN_REQUEST', 'CRITICAL_BLOCK')
                 AND status IN ('RESOLVED', 'ASSUMED')
                 AND opened_at >= $2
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
          [tenantId, period.from, period.to, APP_REPLY_AI_PAUSE_MS],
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
