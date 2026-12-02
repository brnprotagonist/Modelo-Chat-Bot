import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { ActorScope } from './principal.js';
import { PUSH_ATTEND_PERMISSION } from './push-subscriptions.js';
import { hasPermission, type TenantTransaction } from './tenant-transaction.js';

/** Texto fixo do botão Aceitar da condição fora da política (#463). */
export const CONDITION_ACCEPTED_MESSAGE =
  'Consegui aprovar essa condição para você! Podemos seguir?';

/** Texto fixo do botão Recusar da condição fora da política (#463). */
export const CONDITION_REFUSED_MESSAGE =
  'Dessa vez não consigo essa condição, mas sigo com as condições normais. Podemos seguir?';

export type WaitingCustomerKind =
  | 'QUOTE_REQUEST'
  | 'PAYMENT_VERIFICATION'
  | 'POLICY_EXCEPTION'
  | 'UNANSWERED_QUESTION'
  | 'HUMAN_REQUEST';

export type WaitingCustomerItem = {
  /** Chave estável na lista: a Pendência quando existe, senão o alvo. */
  id: string;
  kind: WaitingCustomerKind;
  pendencyId: string | null;
  conversationId: string;
  contact: { name: string | null; whatsappUserId: string };
  openedAt: Date;
  reasonCode: string | null;
  quote: { requestId: string; summary: string | null } | null;
  payment: {
    verificationId: string;
    amountCents: number;
    notIdentifiedMessage: string;
  } | null;
  /** Última mensagem do cliente: base de "pediu…" e "perguntou…". */
  requestText: string | null;
  /** Limite da política comercial, só quando a pergunta casa com desconto/parcela/sinal. */
  policyLimit: string | null;
};

export type WaitingCustomersList = {
  canAnswer: boolean;
  items: WaitingCustomerItem[];
};

export type WaitingCustomerSendTarget = {
  conversationId: string;
  phoneNumberId: string;
  to: string;
  idempotencyKey: string;
};

export type WaitingCustomerAnswerKind = 'CONDITION' | 'ANSWER';

type WaitingAnswerAction = {
  authSubject: string;
  tenantId: string;
  pendencyId: string;
  kind: WaitingCustomerAnswerKind;
  message: string;
  saveToAssistant?: boolean | undefined;
  correlationId?: string | null | undefined;
  scope?: ActorScope | undefined;
};

type WaitingCustomerActionFailure = 'forbidden' | 'not_found' | 'conflict' | 'busy' | 'invalid';

export type WaitingCustomerReserveResult =
  { status: 'ok'; target: WaitingCustomerSendTarget } | { status: WaitingCustomerActionFailure };

export type WaitingCustomerCompleteResult =
  | { status: 'ok'; idempotent: boolean; savedToAssistant: boolean }
  | { status: WaitingCustomerActionFailure };

const MAX_REQUEST_TEXT = 140;
const policyKeywords = [
  { pattern: /desconto/i, key: 'discount' },
  { pattern: /parcela|parcelad/i, key: 'installments' },
  { pattern: /sinal|entrada/i, key: 'deposit' },
] as const;

function compactText(value: string | null): string | null {
  if (!value) return null;
  const compact = value.replace(/\s+/g, ' ').trim();
  if (!compact) return null;
  return compact.length > MAX_REQUEST_TEXT ? `${compact.slice(0, MAX_REQUEST_TEXT - 1)}…` : compact;
}

function quoteSummary(scope: unknown): string | null {
  const facts = (scope as { facts?: Array<{ key?: unknown; value?: unknown }> } | null)?.facts;
  if (!Array.isArray(facts)) return null;
  const preferred = ['item', 'servico', 'serviço', 'service', 'produto', 'product', 'interesse'];
  const match =
    facts.find((fact) =>
      preferred.includes(
        String(fact.key ?? '')
          .trim()
          .toLowerCase(),
      ),
    ) ?? facts.find((fact) => typeof fact.value === 'string' && fact.value.trim());
  const value = typeof match?.value === 'string' ? compactText(match.value) : null;
  return value;
}

function policyLimitFor(requestText: string | null, configuration: unknown): string | null {
  if (!requestText) return null;
  const key = policyKeywords.find((item) => item.pattern.test(requestText))?.key;
  if (!key) return null;
  const policy = (configuration as { commercialPolicy?: Record<string, unknown> } | null)
    ?.commercialPolicy;
  if (!policy) return null;
  if (key === 'discount') {
    const discount = policy.discount as { offered?: boolean; maxPercentPix?: number | null } | null;
    if (!discount) return null;
    return discount.offered && discount.maxPercentPix
      ? `${discount.maxPercentPix}% de desconto`
      : 'sem desconto';
  }
  if (key === 'installments') {
    const installments = policy.installments as {
      offered?: boolean;
      maxInstallments?: number | null;
    } | null;
    if (!installments) return null;
    return installments.offered && installments.maxInstallments
      ? `${installments.maxInstallments}x`
      : 'sem parcelamento';
  }
  const deposit = policy.deposit as { required?: boolean; percent?: number | null } | null;
  if (!deposit) return null;
  return deposit.required && deposit.percent ? `sinal de ${deposit.percent}%` : 'sem sinal';
}

function isPolicyException(reasonCode: string | null): boolean {
  if (!reasonCode) return false;
  return (
    reasonCode === 'COMMERCIAL_POLICY_EXCEPTION' ||
    reasonCode.toLocaleLowerCase('pt-BR').includes('condição fora')
  );
}

function isKnowledgeReason(reasonCode: string | null): boolean {
  return reasonCode === 'KNOWLEDGE_GAP' || reasonCode === 'KNOWLEDGE_CONFLICT';
}

/** Chave idempotente do envio: o clique duplo na mesma Pendência manda uma vez. */
export function waitingAnswerIdempotencyKey(pendencyId: string): string {
  const hex = createHash('sha256').update(`pulso:waiting-customer:${pendencyId}`).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

async function assertAttend(client: PoolClient, authSubject: string, tenantId: string) {
  const allowed = await hasPermission(
    client,
    { authSubject, tenantId, scope: 'TENANT' },
    PUSH_ATTEND_PERMISSION,
  );
  if (!allowed) return false;
  return true;
}

type LockedPendency = {
  id: string;
  kind: string;
  reason_code: string | null;
  conversation_id: string | null;
  phone_number_id: string | null;
  whatsapp_user_id: string | null;
};

/**
 * Lista única do pop-up "Clientes esperando você" (#463).
 *
 * Reúne o que ainda não foi decidido por uma pessoa: orçamento aguardando
 * valor, comprovante aguardando conferência, condição fora da política,
 * pergunta sem resposta e pedido de atendimento. A ação de cada item continua
 * nas rotas próprias, que refazem a autorização no backend.
 */
export function createWaitingCustomersStore(transactions: TenantTransaction) {
  return {
    async listWaitingCustomers(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<WaitingCustomersList | { status: 'forbidden' }> {
      return transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (!(await assertAttend(client, authSubject, tenantId))) {
          return { status: 'forbidden' as const };
        }
        const readDefaultText = await client.query<{ not_identified_message: string }>(
          `SELECT not_identified_message FROM tenant_payment_settings WHERE tenant_id = $1`,
          [tenantId],
        );
        const defaultPaymentText =
          readDefaultText.rows[0]?.not_identified_message ??
          'Ainda não identificamos seu pagamento. Pode conferir o comprovante?';

        const profile = await client.query<{ company_configuration: unknown }>(
          `SELECT profile.company_configuration
           FROM assistant_profile_active active
           JOIN assistant_profile_versions profile
             ON profile.tenant_id = active.tenant_id AND profile.version = active.version
           WHERE active.tenant_id = $1`,
          [tenantId],
        );
        const configuration = profile.rows[0]?.company_configuration ?? null;

        const quotes = await client.query<{
          id: string;
          conversation_id: string;
          scope_snapshot: unknown;
          created_at: Date;
          display_name: string | null;
          whatsapp_user_id: string;
          pendency_id: string | null;
          last_inbound: string | null;
        }>(
          `SELECT quote_requests.id, quote_requests.conversation_id,
                  quote_requests.scope_snapshot, quote_requests.created_at,
                  contacts.display_name, contacts.whatsapp_user_id,
                  pendency.id AS pendency_id, last_inbound.text_body AS last_inbound
           FROM quote_requests
           JOIN contacts
             ON contacts.tenant_id = quote_requests.tenant_id
            AND contacts.id = quote_requests.contact_id
           LEFT JOIN LATERAL (
             SELECT actionable_pendencies.id
             FROM actionable_pendencies
             WHERE actionable_pendencies.tenant_id = quote_requests.tenant_id
               AND actionable_pendencies.kind = 'QUOTE_REQUEST'
               AND actionable_pendencies.target_id = quote_requests.id
               AND actionable_pendencies.status = 'OPEN'
             ORDER BY actionable_pendencies.opened_at
             LIMIT 1
           ) pendency ON true
           LEFT JOIN LATERAL (
             SELECT messages.text_body
             FROM messages
             WHERE messages.tenant_id = quote_requests.tenant_id
               AND messages.conversation_id = quote_requests.conversation_id
               AND messages.direction = 'INBOUND'
               AND messages.text_body IS NOT NULL
             ORDER BY messages.sent_at DESC
             LIMIT 1
           ) last_inbound ON true
           WHERE quote_requests.tenant_id = $1 AND quote_requests.status = 'PENDING'
           ORDER BY quote_requests.created_at`,
          [tenantId],
        );

        const payments = await client.query<{
          id: string;
          conversation_id: string;
          receipt_received_at: Date;
          expected_amount_cents: string | null;
          quote_amount_cents: string | null;
          display_name: string | null;
          whatsapp_user_id: string;
          pendency_id: string | null;
        }>(
          `SELECT payment_verifications.id, payment_verifications.conversation_id,
                  payment_verifications.receipt_received_at,
                  payment_verifications.expected_amount_cents::text AS expected_amount_cents,
                  latest_version.amount_cents::text AS quote_amount_cents,
                  contacts.display_name, contacts.whatsapp_user_id,
                  pendency.id AS pendency_id
           FROM payment_verifications
           JOIN contacts
             ON contacts.tenant_id = payment_verifications.tenant_id
            AND contacts.id = payment_verifications.contact_id
           LEFT JOIN LATERAL (
             SELECT quote_versions.amount_cents
             FROM quote_versions
             WHERE quote_versions.tenant_id = payment_verifications.tenant_id
               AND quote_versions.quote_request_id = payment_verifications.quote_request_id
               AND quote_versions.version = payment_verifications.quote_version
             LIMIT 1
           ) latest_version ON true
           LEFT JOIN LATERAL (
             SELECT actionable_pendencies.id
             FROM actionable_pendencies
             WHERE actionable_pendencies.tenant_id = payment_verifications.tenant_id
               AND actionable_pendencies.kind = 'PAYMENT_VERIFICATION'
               AND actionable_pendencies.target_id = payment_verifications.id
               AND actionable_pendencies.status = 'OPEN'
             ORDER BY actionable_pendencies.opened_at
             LIMIT 1
           ) pendency ON true
           WHERE payment_verifications.tenant_id = $1
             AND payment_verifications.status = 'PENDING_VERIFICATION'
           ORDER BY payment_verifications.receipt_received_at`,
          [tenantId],
        );

        const pendencies = await client.query<{
          id: string;
          kind: 'HUMAN_REQUEST' | 'UNANSWERED_QUESTION' | 'CRITICAL_BLOCK';
          reason_code: string | null;
          opened_at: Date;
          conversation_id: string;
          display_name: string | null;
          whatsapp_user_id: string;
          last_inbound: string | null;
        }>(
          `SELECT actionable_pendencies.id, actionable_pendencies.kind,
                  actionable_pendencies.reason_code, actionable_pendencies.opened_at,
                  actionable_pendencies.conversation_id,
                  contacts.display_name, contacts.whatsapp_user_id,
                  last_inbound.text_body AS last_inbound
           FROM actionable_pendencies
           JOIN conversations
             ON conversations.tenant_id = actionable_pendencies.tenant_id
            AND conversations.id = actionable_pendencies.conversation_id
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           LEFT JOIN LATERAL (
             SELECT messages.text_body
             FROM messages
             WHERE messages.tenant_id = conversations.tenant_id
               AND messages.conversation_id = conversations.id
               AND messages.direction = 'INBOUND'
               AND messages.text_body IS NOT NULL
             ORDER BY messages.sent_at DESC
             LIMIT 1
           ) last_inbound ON true
           WHERE actionable_pendencies.tenant_id = $1
             AND actionable_pendencies.status = 'OPEN'
             AND actionable_pendencies.conversation_id IS NOT NULL
             AND (
               actionable_pendencies.kind IN ('HUMAN_REQUEST', 'UNANSWERED_QUESTION')
               OR (
                 actionable_pendencies.kind = 'CRITICAL_BLOCK'
                 AND actionable_pendencies.reason_code IN ('KNOWLEDGE_GAP', 'KNOWLEDGE_CONFLICT')
               )
             )
           ORDER BY actionable_pendencies.opened_at`,
          [tenantId],
        );

        const items: WaitingCustomerItem[] = [];
        for (const row of quotes.rows) {
          items.push({
            id: row.pendency_id ?? row.id,
            kind: 'QUOTE_REQUEST',
            pendencyId: row.pendency_id,
            conversationId: row.conversation_id,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            openedAt: row.created_at,
            reasonCode: null,
            quote: { requestId: row.id, summary: quoteSummary(row.scope_snapshot) },
            payment: null,
            requestText: compactText(row.last_inbound),
            policyLimit: null,
          });
        }
        for (const row of payments.rows) {
          items.push({
            id: row.pendency_id ?? row.id,
            kind: 'PAYMENT_VERIFICATION',
            pendencyId: row.pendency_id,
            conversationId: row.conversation_id,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            openedAt: row.receipt_received_at,
            reasonCode: null,
            quote: null,
            payment: {
              verificationId: row.id,
              amountCents: Number(row.quote_amount_cents ?? row.expected_amount_cents ?? 0),
              notIdentifiedMessage: defaultPaymentText,
            },
            requestText: null,
            policyLimit: null,
          });
        }
        for (const row of pendencies.rows) {
          const requestText = compactText(row.last_inbound);
          const policyException = isPolicyException(row.reason_code);
          items.push({
            id: row.id,
            kind: policyException
              ? 'POLICY_EXCEPTION'
              : row.kind === 'HUMAN_REQUEST'
                ? 'HUMAN_REQUEST'
                : 'UNANSWERED_QUESTION',
            pendencyId: row.id,
            conversationId: row.conversation_id,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            openedAt: row.opened_at,
            reasonCode: row.reason_code,
            quote: null,
            payment: null,
            requestText,
            policyLimit: policyException ? policyLimitFor(requestText, configuration) : null,
          });
        }
        items.sort((left, right) => left.openedAt.getTime() - right.openedAt.getTime());
        return { canAnswer: true, items };
      });
    },

    /**
     * Reserva o envio de uma resposta do pop-up. A Pendência continua aberta
     * até a mensagem sair; o registro em `human_message_attempts` garante que
     * um clique duplo não envie duas vezes. Nenhuma ação daqui inicia o
     * silêncio de 15 minutos: o dono está respondendo o assunto em espera e a
     * IA continua a venda (#463).
     */
    async reserveWaitingCustomerAnswer(
      input: WaitingAnswerAction,
    ): Promise<WaitingCustomerReserveResult> {
      const scope = input.scope ?? 'TENANT';
      return transactions.asTenantActor(
        { authSubject: input.authSubject, tenantId: input.tenantId, scope },
        async (client) => {
          if (!(await assertAttend(client, input.authSubject, input.tenantId))) {
            return { status: 'forbidden' as const };
          }
          const locked = await client.query<LockedPendency>(
            `SELECT actionable_pendencies.id, actionable_pendencies.kind,
                    actionable_pendencies.reason_code,
                    actionable_pendencies.conversation_id,
                    conversations.phone_number_id, contacts.whatsapp_user_id
             FROM actionable_pendencies
             JOIN conversations
               ON conversations.tenant_id = actionable_pendencies.tenant_id
              AND conversations.id = actionable_pendencies.conversation_id
             JOIN contacts
               ON contacts.tenant_id = conversations.tenant_id
              AND contacts.id = conversations.contact_id
             WHERE actionable_pendencies.tenant_id = $1
               AND actionable_pendencies.id = $2
               AND actionable_pendencies.status = 'OPEN'
             FOR UPDATE OF actionable_pendencies, conversations`,
            [input.tenantId, input.pendencyId],
          );
          const row = locked.rows[0];
          if (!row) return { status: 'not_found' as const };
          if (!row.conversation_id || !row.phone_number_id || !row.whatsapp_user_id) {
            return { status: 'conflict' as const };
          }
          if (input.kind === 'CONDITION') {
            if (row.kind !== 'HUMAN_REQUEST' || !isPolicyException(row.reason_code)) {
              return { status: 'not_found' as const };
            }
          } else if (
            row.kind !== 'UNANSWERED_QUESTION' &&
            !(row.kind === 'CRITICAL_BLOCK' && isKnowledgeReason(row.reason_code))
          ) {
            return { status: 'not_found' as const };
          }

          const idempotencyKey = waitingAnswerIdempotencyKey(input.pendencyId);
          const existing = await client.query<{
            actor_auth_subject: string;
            body_sha256: string;
            status: 'SENDING' | 'SENT' | 'UNCERTAIN' | 'FAILED';
          }>(
            `SELECT actor_auth_subject, body_sha256, status
             FROM human_message_attempts
             WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
             FOR UPDATE`,
            [input.tenantId, row.conversation_id, idempotencyKey],
          );
          const bodySha256 = createHash('sha256').update(input.message).digest('hex');
          const attempt = existing.rows[0];
          if (attempt && attempt.status === 'SENT') return { status: 'conflict' as const };
          if (attempt && (attempt.status === 'SENDING' || attempt.status === 'UNCERTAIN')) {
            return { status: 'busy' as const };
          }

          const busy = await client.query(
            `SELECT 1 FROM conversation_jobs
             WHERE tenant_id = $1 AND conversation_id = $2 AND send_state = 'SENDING'
             UNION ALL
             SELECT 1
             FROM quote_versions
             JOIN quote_requests
               ON quote_requests.tenant_id = quote_versions.tenant_id
              AND quote_requests.id = quote_versions.quote_request_id
             WHERE quote_versions.tenant_id = $1
               AND quote_requests.conversation_id = $2
               AND quote_versions.send_state = 'SENDING'
             UNION ALL
             SELECT 1 FROM human_message_attempts
             WHERE tenant_id = $1 AND conversation_id = $2
               AND status IN ('SENDING', 'UNCERTAIN')
               AND idempotency_key <> $3
             LIMIT 1`,
            [input.tenantId, row.conversation_id, idempotencyKey],
          );
          if (busy.rowCount) return { status: 'busy' as const };

          if (attempt) {
            await client.query(
              `UPDATE human_message_attempts
               SET status = 'SENDING', error = NULL, updated_at = now()
               WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
                 AND actor_auth_subject = $4`,
              [input.tenantId, row.conversation_id, idempotencyKey, input.authSubject],
            );
          } else {
            await client.query(
              `INSERT INTO human_message_attempts (
                 tenant_id, conversation_id, idempotency_key, actor_auth_subject, body_sha256
               ) VALUES ($1, $2, $3, $4, $5)`,
              [input.tenantId, row.conversation_id, idempotencyKey, input.authSubject, bodySha256],
            );
          }
          return {
            status: 'ok' as const,
            target: {
              conversationId: row.conversation_id,
              phoneNumberId: row.phone_number_id,
              to: row.whatsapp_user_id,
              idempotencyKey,
            },
          };
        },
      );
    },

    /** Grava a mensagem que saiu, resolve a Pendência e não inicia o silêncio. */
    async completeWaitingCustomerAnswer(
      input: WaitingAnswerAction & { messageId: string },
    ): Promise<WaitingCustomerCompleteResult> {
      const scope = input.scope ?? 'TENANT';
      return transactions.asTenantActor(
        { authSubject: input.authSubject, tenantId: input.tenantId, scope },
        async (client) => {
          if (!(await assertAttend(client, input.authSubject, input.tenantId))) {
            return { status: 'forbidden' as const };
          }
          const pendency = await client.query<{ conversation_id: string | null }>(
            `SELECT conversation_id FROM actionable_pendencies
             WHERE tenant_id = $1 AND id = $2`,
            [input.tenantId, input.pendencyId],
          );
          const conversationId = pendency.rows[0]?.conversation_id;
          if (!conversationId) return { status: 'not_found' as const };
          const idempotencyKey = waitingAnswerIdempotencyKey(input.pendencyId);
          const completed = await client.query(
            `UPDATE human_message_attempts
             SET status = 'SENT', external_message_id = $5, error = NULL, updated_at = now()
             WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
               AND actor_auth_subject = $4 AND status = 'SENDING'`,
            [input.tenantId, conversationId, idempotencyKey, input.authSubject, input.messageId],
          );
          if (completed.rowCount !== 1) return { status: 'conflict' as const };
          await client.query(
            `INSERT INTO messages (
               tenant_id, conversation_id, external_message_id, direction,
               message_type, text_body, sent_at
             ) VALUES ($1, $2, $3, 'OUTBOUND', 'text', $4, now())
             ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
            [input.tenantId, conversationId, input.messageId, input.message],
          );
          const resolved = await client.query(
            `UPDATE actionable_pendencies
             SET status = 'RESOLVED', closed_at = now(), next_notification_at = now(),
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'`,
            [input.tenantId, input.pendencyId],
          );
          await client.query(
            `UPDATE conversations SET updated_at = now()
             WHERE tenant_id = $1 AND id = $2`,
            [input.tenantId, conversationId],
          );
          let savedToAssistant = false;
          if (input.kind === 'ANSWER' && input.saveToAssistant) {
            const question = await client.query<{ text_body: string | null }>(
              `SELECT text_body FROM messages
               WHERE tenant_id = $1 AND conversation_id = $2 AND direction = 'INBOUND'
                 AND text_body IS NOT NULL
               ORDER BY sent_at DESC LIMIT 1`,
              [input.tenantId, conversationId],
            );
            const questionText = question.rows[0]?.text_body?.trim();
            const instructions = [
              questionText ? `Pergunta do cliente: ${questionText}` : null,
              `Resposta do dono: ${input.message}`,
            ]
              .filter(Boolean)
              .join('\n')
              .slice(0, 2_000);
            await client.query(
              `INSERT INTO assistant_guidance_suggestions (
                 tenant_id, authored_by_auth_subject, instructions_text
               ) VALUES ($1, $2, $3)`,
              [input.tenantId, input.authSubject, instructions],
            );
            savedToAssistant = true;
          }
          const action =
            input.kind === 'CONDITION'
              ? input.message === CONDITION_ACCEPTED_MESSAGE
                ? 'WAITING_CONDITION_ACCEPTED'
                : 'WAITING_CONDITION_REFUSED'
              : 'WAITING_QUESTION_ANSWERED';
          await client.query(
            `INSERT INTO audit_events (
               tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
             ) VALUES ($1, $2, $3, 'ACTIONABLE_PENDENCY', $4, $5)`,
            [
              input.tenantId,
              input.authSubject,
              action,
              input.pendencyId,
              input.correlationId ?? null,
            ],
          );
          return {
            status: 'ok' as const,
            idempotent: resolved.rowCount === 0,
            savedToAssistant,
          };
        },
      );
    },

    async settleWaitingCustomerAnswerAttempt(
      authSubject: string,
      tenantId: string,
      pendencyId: string,
      conversationId: string,
      state: 'FAILED' | 'UNCERTAIN',
      error: string,
      scope: ActorScope = 'TENANT',
    ): Promise<void> {
      await transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        await client.query(
          `UPDATE human_message_attempts
           SET status = $4, error = $5, updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
             AND status = 'SENDING'`,
          [
            tenantId,
            conversationId,
            waitingAnswerIdempotencyKey(pendencyId),
            state,
            error.slice(0, 2_000),
          ],
        );
      });
    },
  };
}
