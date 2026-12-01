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
 *   resposta imediatamente seguinte. Só entram pares em que a mensagem do
 *   cliente e a resposta estão no mesmo período — responder hoje uma mensagem
 *   de ontem não é tempo de resposta do dia. A resposta precisa ter saído com
 *   a IA no controle: trecho entre um takeover e a devolução para a IA conta
 *   como resposta humana, e resposta do dono pelo app pausa a IA por 15 min.
 * - `humanResponseSeconds`: média do tempo entre a abertura de uma Pendência de
 *   Handoff (`HUMAN_REQUEST` ou conhecimento faltando/conflitante) e a primeira
 *   mensagem que uma pessoa enviou ao cliente enquanto ela estava aberta. Sem
 *   mensagem humana não há resposta: fechar a Pendência pelo painel (assumir)
 *   não inventa um tempo. É o tempo até a pessoa responder ao cliente, não o
 *   tempo de vida de orçamento ou pagamento.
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
               messages.id AS message_id,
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
           -- Quem controlava a conversa em cada instante está em audit_events:
           -- handoff.ts é o único dono de control_state e registra a troca
           -- de mão (painel ou volta automática depois dos 15 min).
           control_events AS (
             SELECT
               audit_events.target_id AS conversation_id,
               audit_events.action,
               audit_events.created_at
             FROM audit_events
             WHERE audit_events.tenant_id = $1
               AND audit_events.target_type = 'CONVERSATION'
               AND audit_events.action IN (
                 'CONVERSATION_TAKEOVER',
                 'CONVERSATION_RETURNED_TO_AI',
                 'CONVERSATION_AUTO_RETURNED_TO_AI'
               )
           ),
           -- Mensagem que uma pessoa enviou ao cliente: o último evento de
           -- controle da conversa era o takeover (painel) ou o texto saiu do
           -- app do dono, que pausa a IA por 15 min (APP_REPLY_AI_PAUSE_MS).
           human_outbound AS (
             SELECT ordered_messages.message_id, ordered_messages.conversation_id, ordered_messages.sent_at
             FROM ordered_messages
             JOIN conversations
               ON conversations.tenant_id = $1
              AND conversations.id = ordered_messages.conversation_id
             WHERE ordered_messages.direction = 'OUTBOUND'
               AND (
                 COALESCE((
                   SELECT control_events.action
                   FROM control_events
                   WHERE control_events.conversation_id = ordered_messages.conversation_id
                     AND control_events.created_at <= ordered_messages.sent_at
                   ORDER BY control_events.created_at DESC
                   LIMIT 1
                 ), 'CONVERSATION_RETURNED_TO_AI') = 'CONVERSATION_TAKEOVER'
                 OR (
                   conversations.last_app_echo_at IS NOT NULL
                   AND ordered_messages.sent_at >= conversations.last_app_echo_at
                   AND ordered_messages.sent_at <
                     conversations.last_app_echo_at + ($4::double precision * interval '1 millisecond')
                 )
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
               -- Só a resposta da IA: resposta de pessoa não entra na média.
               AND NOT EXISTS (
                 SELECT 1 FROM human_outbound
                 WHERE human_outbound.message_id = ordered_messages.message_id
               )
           ),
           human_response_times AS (
             SELECT EXTRACT(EPOCH FROM (reply.sent_at - pendency.opened_at)) AS seconds
             FROM actionable_pendencies AS pendency
             -- A primeira mensagem que uma pessoa enviou enquanto a Pendência
             -- estava aberta. Fechar a Pendência pelo painel, sem responder ao
             -- cliente, não gera amostra: a métrica volta "Sem dado".
             JOIN LATERAL (
               SELECT human_outbound.sent_at
               FROM human_outbound
               WHERE human_outbound.conversation_id = pendency.conversation_id
                 AND human_outbound.sent_at >= pendency.opened_at
                 AND (pendency.closed_at IS NULL OR human_outbound.sent_at <= pendency.closed_at)
               ORDER BY human_outbound.sent_at
               LIMIT 1
             ) AS reply ON true
             WHERE pendency.tenant_id = $1
               -- Só a Pendência que pede resposta da pessoa ao cliente:
               -- pedido de humano e conhecimento faltando/conflitante.
               -- Orçamento e pagamento têm latência própria e ficam fora.
               AND (
                 pendency.kind = 'HUMAN_REQUEST'
                 OR (pendency.kind = 'CRITICAL_BLOCK'
                     AND pendency.reason_code IN ('KNOWLEDGE_GAP', 'KNOWLEDGE_CONFLICT'))
               )
               AND pendency.status IN ('RESOLVED', 'ASSUMED')
               -- Aberta e fechada no período: uma Pendência de ontem não
               -- despeja a idade inteira na média de hoje.
               AND pendency.opened_at >= $2
               AND pendency.closed_at >= $2 AND pendency.closed_at < $3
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
             (SELECT avg(seconds)::text FROM human_response_times) AS human_response_seconds,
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
