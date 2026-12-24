import { withFullRequestText } from './customer-request.js';
import {
  RECEIPT_MEDIA_COLUMNS,
  receiptMedia,
  receiptMediaJoin,
  type ReceiptMedia,
  type ReceiptMediaRow,
} from './receipt-media.js';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  EMERGENCY_REASON_CODE,
  POLICY_EXCEPTION_CODE,
  POLICY_EXCEPTION_REASON_CODE,
} from './handoff.js';
import type { ActorScope } from './principal.js';
import { PUSH_ATTEND_PERMISSION } from './push-subscriptions.js';
import { hasPermission, type TenantTransaction } from './tenant-transaction.js';

/** Texto fixo do botão Aceitar da condição fora da política (#463). */
export const CONDITION_ACCEPTED_MESSAGE =
  'Consegui aprovar essa condição para você! Podemos seguir?';

/** Texto do botão Recusar quando a política não publica um limite para citar (#463). */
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
    /** `0` quando nada previa o valor: o dono informa quanto recebeu. */
    amountCents: number;
    notIdentifiedMessage: string;
    /** `null` quando o cliente só avisou que pagou, sem mandar o arquivo. */
    receipt: ReceiptMedia | null;
  } | null;
  /**
   * Mensagem do cliente que abriu a Pendência — não a última da conversa
   * (jornada real de 02/12/2026, achado C).
   */
  requestText: string | null;
  /** Assunto que abriu a Pendência (item do orçamento, pedido de condição). */
  requestSubject: string | null;
  /** Condição pedida pelo cliente (ex.: `6x`), só na exceção de política. */
  requestedCondition: string | null;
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

type PolicyKey = 'discount' | 'installments' | 'deposit';

type CommercialPolicy = {
  discount?: { offered?: boolean; maxPercentPix?: number | null } | null;
  installments?: {
    offered?: boolean;
    maxInstallments?: number | null;
    withInterest?: boolean | null;
  } | null;
  deposit?: { required?: boolean; percent?: number | null } | null;
};

function policyKeyFor(requestText: string | null): PolicyKey | null {
  if (!requestText) return null;
  return policyKeywords.find((item) => item.pattern.test(requestText))?.key ?? null;
}

function commercialPolicyFor(configuration: unknown): CommercialPolicy | null {
  return (
    (configuration as { commercialPolicy?: CommercialPolicy } | null)?.commercialPolicy ?? null
  );
}

function policyLimitFor(requestText: string | null, configuration: unknown): string | null {
  const key = policyKeyFor(requestText);
  if (!key) return null;
  const policy = commercialPolicyFor(configuration);
  if (!policy) return null;
  if (key === 'discount') {
    const discount = policy.discount;
    if (!discount) return null;
    return discount.offered && discount.maxPercentPix
      ? `${discount.maxPercentPix}% de desconto`
      : 'sem desconto';
  }
  if (key === 'installments') {
    const installments = policy.installments;
    if (!installments) return null;
    return installments.offered && installments.maxInstallments
      ? `${installments.maxInstallments}x`
      : 'sem parcelamento';
  }
  const deposit = policy.deposit;
  if (!deposit) return null;
  return deposit.required && deposit.percent ? `sinal de ${deposit.percent}%` : 'sem sinal';
}

/**
 * A recusa cita o limite da política publicada, o mesmo que o pop-up mostra.
 * Sem desconto, parcela ou sinal reconhecidos na pergunta, mantém o texto fixo
 * e não inventa condição.
 */
export function conditionRefusalMessageFor(
  requestText: string | null,
  configuration: unknown,
): string {
  const key = policyKeyFor(requestText);
  const limit = policyLimitFor(requestText, configuration);
  if (!key || !limit) return CONDITION_REFUSED_MESSAGE;
  let condition: string;
  if (key === 'installments') {
    if (limit === 'sem parcelamento') {
      condition = 'Não consigo parcelar.';
    } else {
      const withInterest = commercialPolicyFor(configuration)?.installments?.withInterest;
      const interest =
        withInterest === false ? ' sem juros' : withInterest === true ? ' com juros' : '';
      condition = `Consigo parcelar em até ${limit}${interest}.`;
    }
  } else if (key === 'discount') {
    condition = limit === 'sem desconto' ? 'Não consigo desconto.' : `Consigo até ${limit} no Pix.`;
  } else {
    condition = limit === 'sem sinal' ? 'Não é necessário sinal.' : `Consigo ${limit}.`;
  }
  return `Dessa vez não consigo essa condição. ${condition} Podemos seguir?`;
}

/** A condição pedida, no mesmo vocabulário do limite (ex.: `6x`, `15% de desconto`). */
function requestedConditionFor(requestText: string | null): string | null {
  if (!requestText) return null;
  const installments = requestText.match(/(\d+)\s*x\b/i);
  if (installments) return `${installments[1]}x`;
  const discount = requestText.match(/(\d+(?:[.,]\d+)?)\s*%/);
  if (discount) return `${discount[1]}% de desconto`;
  if (/sinal|entrada/i.test(requestText)) return 'sinal';
  return null;
}

/**
 * A condição fora da política comercial, reconhecida pelo mesmo critério do
 * pop-up "Clientes esperando você": o código fechado ou a frase que o Handoff
 * grava em `reason_code`. "Devolver para a IA" usa esta classificação para não
 * fechar um assunto que ainda espera uma decisão do dono (achado G da jornada
 * real de 02/12/2026).
 */
export function isPolicyException(reasonCode: string | null): boolean {
  if (!reasonCode) return false;
  return (
    reasonCode === POLICY_EXCEPTION_CODE ||
    reasonCode
      .toLocaleLowerCase('pt-BR')
      .includes(POLICY_EXCEPTION_REASON_CODE.toLocaleLowerCase('pt-BR'))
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
  target_type: string;
  target_id: string;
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

        const waiting = await client.query<
          ReceiptMediaRow & {
            id: string;
            kind:
              | 'QUOTE_REQUEST'
              | 'PAYMENT_VERIFICATION'
              | 'HUMAN_REQUEST'
              | 'UNANSWERED_QUESTION'
              | 'CRITICAL_BLOCK';
            target_id: string;
            reason_code: string | null;
            opened_at: Date;
            conversation_id: string;
            scope_snapshot: unknown;
            payment_verification_id: string | null;
            expected_amount_cents: string | null;
            quote_amount_cents: string | null;
            display_name: string | null;
            whatsapp_user_id: string;
            request_text: string | null;
            request_detail: string | null;
          }
        >(
          `SELECT actionable_pendencies.id, actionable_pendencies.kind,
                  actionable_pendencies.target_id, actionable_pendencies.reason_code,
                  actionable_pendencies.opened_at, actionable_pendencies.conversation_id,
                  quotes.scope_snapshot,
                  payments.id AS payment_verification_id,
                  payments.expected_amount_cents::text AS expected_amount_cents,
                  latest_version.amount_cents::text AS quote_amount_cents,
                  contacts.display_name, contacts.whatsapp_user_id,
                  actionable_pendencies.request_text,
                  actionable_pendencies.request_detail,
                  ${RECEIPT_MEDIA_COLUMNS}
           FROM actionable_pendencies
           JOIN conversations
             ON conversations.tenant_id = actionable_pendencies.tenant_id
            AND conversations.id = actionable_pendencies.conversation_id
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           LEFT JOIN quote_requests AS quotes
             ON actionable_pendencies.kind = 'QUOTE_REQUEST'
            AND quotes.tenant_id = actionable_pendencies.tenant_id
            AND quotes.id = actionable_pendencies.target_id
           LEFT JOIN payment_verifications AS payments
             ON actionable_pendencies.kind = 'PAYMENT_VERIFICATION'
            AND payments.tenant_id = actionable_pendencies.tenant_id
            AND payments.id = actionable_pendencies.target_id
           LEFT JOIN LATERAL (
             SELECT quote_versions.amount_cents
             FROM quote_versions
             WHERE quote_versions.tenant_id = payments.tenant_id
               AND quote_versions.quote_request_id = payments.quote_request_id
               AND quote_versions.version = payments.quote_version
             LIMIT 1
           ) latest_version ON true
           ${receiptMediaJoin('payments')}
           WHERE actionable_pendencies.tenant_id = $1
             AND actionable_pendencies.status = 'OPEN'
             AND actionable_pendencies.conversation_id IS NOT NULL
             AND (
               actionable_pendencies.kind IN (
                 'QUOTE_REQUEST', 'PAYMENT_VERIFICATION', 'HUMAN_REQUEST', 'UNANSWERED_QUESTION'
               )
               OR (
                 actionable_pendencies.kind = 'CRITICAL_BLOCK'
                 AND actionable_pendencies.reason_code IN ('KNOWLEDGE_GAP', 'KNOWLEDGE_CONFLICT')
               )
             )
           ORDER BY (actionable_pendencies.reason_code = $2) IS TRUE DESC,
                    actionable_pendencies.opened_at`,
          [tenantId, EMERGENCY_REASON_CODE],
        );

        const requestTexts = new Map<string, string | null>();
        for (const row of waiting.rows) {
          requestTexts.set(
            row.id,
            await withFullRequestText(client, {
              tenantId,
              conversationId: row.conversation_id,
              openedAt: row.opened_at,
              text: row.request_text,
            }),
          );
        }
        const items: WaitingCustomerItem[] = waiting.rows.map((row) => {
          const requestText = compactText(requestTexts.get(row.id) ?? null);
          if (row.kind === 'QUOTE_REQUEST') {
            return {
              id: row.id,
              kind: 'QUOTE_REQUEST' as const,
              pendencyId: row.id,
              conversationId: row.conversation_id,
              contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
              openedAt: row.opened_at,
              reasonCode: row.reason_code,
              quote: {
                requestId: row.target_id,
                summary: compactText(row.request_detail) ?? quoteSummary(row.scope_snapshot),
              },
              payment: null,
              requestText,
              requestSubject: 'orçamento',
              requestedCondition: null,
              policyLimit: null,
            };
          }
          if (row.kind === 'PAYMENT_VERIFICATION') {
            // Só uma verificação real tem `Confirmar pagamento` e `Pagamento
            // não identificado`. Todo comprovante abre a sua; sem ela (conversa
            // sem venda aberta), o item é respondido e nunca usa o id da
            // conversa como id de verificação (revisão R1).
            const verificationId = row.payment_verification_id;
            return {
              id: row.id,
              kind: 'PAYMENT_VERIFICATION' as const,
              pendencyId: row.id,
              conversationId: row.conversation_id,
              contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
              openedAt: row.opened_at,
              reasonCode: row.reason_code,
              quote: null,
              payment: verificationId
                ? {
                    verificationId,
                    amountCents: Number(row.quote_amount_cents ?? row.expected_amount_cents ?? 0),
                    notIdentifiedMessage: defaultPaymentText,
                    receipt: receiptMedia(row),
                  }
                : null,
              requestText,
              requestSubject: 'comprovante',
              requestedCondition: null,
              policyLimit: null,
            };
          }
          const policyException = isPolicyException(row.reason_code);
          return {
            id: row.id,
            kind: policyException
              ? ('POLICY_EXCEPTION' as const)
              : row.kind === 'HUMAN_REQUEST'
                ? ('HUMAN_REQUEST' as const)
                : ('UNANSWERED_QUESTION' as const),
            pendencyId: row.id,
            conversationId: row.conversation_id,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            openedAt: row.opened_at,
            reasonCode: row.reason_code,
            quote: null,
            payment: null,
            requestText,
            requestSubject: policyException
              ? 'condição'
              : row.kind === 'HUMAN_REQUEST'
                ? 'atendimento'
                : 'pergunta',
            requestedCondition: policyException ? requestedConditionFor(requestText) : null,
            policyLimit: policyException ? policyLimitFor(requestText, configuration) : null,
          };
        });
        return { canAnswer: true, items };
      });
    },

    /**
     * Texto da recusa da condição com o limite publicado. Lê a mesma mensagem
     * que o pop-up mostra: `request_text` e, quando falta, a última mensagem
     * do cliente.
     */
    async readConditionRefusalMessage(
      authSubject: string,
      tenantId: string,
      pendencyId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<
      { status: 'ok'; message: string } | { status: 'forbidden' } | { status: 'not_found' }
    > {
      return transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (!(await assertAttend(client, authSubject, tenantId))) {
          return { status: 'forbidden' as const };
        }
        const result = await client.query<{
          request_text: string | null;
          reason_code: string | null;
          company_configuration: unknown;
        }>(
          `SELECT COALESCE(pendencies.request_text, last_inbound.text_body) AS request_text,
                  pendencies.reason_code, profile.company_configuration
           FROM actionable_pendencies pendencies
           LEFT JOIN assistant_profile_active active
             ON active.tenant_id = pendencies.tenant_id
           LEFT JOIN assistant_profile_versions profile
             ON profile.tenant_id = active.tenant_id AND profile.version = active.version
           LEFT JOIN LATERAL (
             SELECT messages.text_body
             FROM messages
             WHERE messages.tenant_id = pendencies.tenant_id
               AND messages.conversation_id = pendencies.conversation_id
               AND messages.direction = 'INBOUND'
               AND messages.text_body IS NOT NULL
             ORDER BY messages.sent_at DESC
             LIMIT 1
           ) last_inbound ON true
           WHERE pendencies.tenant_id = $1
             AND pendencies.id = $2
             AND pendencies.status = 'OPEN'
             AND pendencies.kind = 'HUMAN_REQUEST'`,
          [tenantId, pendencyId],
        );
        const row = result.rows[0];
        if (!row || !isPolicyException(row.reason_code)) return { status: 'not_found' as const };
        return {
          status: 'ok' as const,
          message: conditionRefusalMessageFor(
            compactText(row.request_text),
            row.company_configuration,
          ),
        };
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
                    actionable_pendencies.target_type, actionable_pendencies.target_id,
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
               AND actionable_pendencies.status = 'OPEN'`,
            [input.tenantId, input.pendencyId],
          );
          const row = locked.rows[0];
          if (!row) return { status: 'not_found' as const };
          if (!row.conversation_id || !row.phone_number_id || !row.whatsapp_user_id) {
            return { status: 'conflict' as const };
          }
          // Comprovante sem orçamento nem reserva: a Pendência aponta para a
          // conversa e é resolvida pela resposta do dono, nunca pelo botão de
          // pagamento (que exigiria uma verificação com valor).
          const receiptWithoutTarget =
            row.kind === 'PAYMENT_VERIFICATION' &&
            row.target_type === 'CONVERSATION' &&
            row.target_id === row.conversation_id;
          if (receiptWithoutTarget) {
            const allowed = await hasPermission(
              client,
              { authSubject: input.authSubject, tenantId: input.tenantId, scope },
              'APROVAR_PAGAMENTOS',
            );
            if (!allowed) return { status: 'forbidden' as const };
          }
          if (input.kind === 'CONDITION') {
            if (row.kind !== 'HUMAN_REQUEST' || !isPolicyException(row.reason_code)) {
              return { status: 'not_found' as const };
            }
          } else if (
            !receiptWithoutTarget &&
            row.kind !== 'UNANSWERED_QUESTION' &&
            // Pedido de pessoa respondido com texto livre: o assunto é
            // atendimento, não uma condição comercial, e o silêncio da IA só
            // começa quando o dono escreve pelo WhatsApp. A condição fora da
            // política continua com a decisão Aceitar/Recusar.
            !(row.kind === 'HUMAN_REQUEST' && !isPolicyException(row.reason_code)) &&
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
          const pendency = await client.query<{ conversation_id: string | null; kind: string }>(
            `SELECT conversation_id, kind FROM actionable_pendencies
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
          await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
          const closed = await client.query(
            `UPDATE actionable_pendencies
             SET status = 'RESOLVED', closed_at = now(), next_notification_at = now(),
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'`,
            [input.tenantId, input.pendencyId],
          );
          await client.query(`SELECT set_config('app.worker', '', true)`);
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
              : pendency.rows[0]?.kind === 'PAYMENT_VERIFICATION'
                ? 'WAITING_RECEIPT_ANSWERED'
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
            idempotent: closed.rowCount === 0,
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
