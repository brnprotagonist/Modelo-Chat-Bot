import { Pool, type PoolClient } from 'pg';
import { HANDOFF_REMINDER_INTERVAL_MS, recordHumanHandoffAction } from './handoff.js';
import { createTenantTransaction } from './tenant-transaction.js';

export type ActionablePendencyKind =
  | 'QUOTE_REQUEST'
  | 'PAYMENT_VERIFICATION'
  | 'HUMAN_REQUEST'
  | 'CRITICAL_BLOCK'
  /** Pergunta que a IA não soube responder: avisa o dono sem calar a IA. */
  | 'UNANSWERED_QUESTION';

export type ActionablePendencyPermission =
  'APROVAR_REJEITAR_ORCAMENTOS' | 'APROVAR_PAGAMENTOS' | 'ASSUMIR_CHAT';

export type ActionablePendencyInput = {
  tenantId: string;
  kind: ActionablePendencyKind;
  dedupeKey: string;
  targetType: string;
  targetId: string;
  conversationId: string | null;
  requiredPermission: ActionablePendencyPermission;
  reasonCode?: string | null;
  /**
   * Detalhe interno de um Handoff aberto por decisão rejeitada: a regra que
   * barrou a resposta e o texto recusado. Nunca chega ao cliente.
   */
  rejectionRule?: string | null;
  rejectedText?: string | null;
  /** Mensagem do cliente que abriu a Pendência; ausente usa a última inbound. */
  requestText?: string | null;
  /** Assunto curto da Pendência (ex.: item do orçamento), não a última mensagem. */
  requestDetail?: string | null;
  /**
   * `requestText` é um pedido novo do cliente: a Pendência já aberta passa a
   * mostrá-lo e o aviso ao dono sai de novo. Sem isto, vale o pedido original.
   */
  replaceRequest?: boolean;
  /** Com `replaceRequest`, a Pendência já aberta também passa a ter este `reasonCode`. */
  replaceReason?: boolean;
  /**
   * Hora da mensagem que abriu a Pendência; ausente vale agora. Com
   * `replaceRequest`, a espera da Pendência já aberta recomeça nesta hora.
   */
  openedAt?: Date | null;
};

export type NotificationDispatch = {
  attemptId: string;
  recipientAuthSubject: string;
  tenantId: string;
  kind: ActionablePendencyKind;
  pendencyId: string;
  targetId: string;
  conversationId: string | null;
  attemptNumber: number;
  reasonCode: string | null;
};

export type PushRecipient = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

/** Aviso no celular: `sequence` 0 é o aviso na hora; 1 é o lembrete de 15 min. */
export type PushNotificationDispatch = {
  tenantId: string;
  pendencyId: string;
  kind: ActionablePendencyKind;
  conversationId: string | null;
  contactName: string | null;
  reasonCode: string | null;
  sequence: 0 | 1;
  /**
   * Assunto curto já gravado na Pendência: o resumo do item pedido no
   * orçamento (`request_detail`) e a pergunta em espera (`request_text`).
   * Sem fonte para o tipo, `null`.
   */
  subject?: string | null;
  recipients: PushRecipient[];
};

/** Depois do primeiro aviso, o único lembrete sai 15 minutos depois. */
export const PUSH_REMINDER_DELAY_MS = 15 * 60 * 1_000;

async function withNotificationWorker<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return createTenantTransaction(pool).asWorker('notifications', null, fn);
}

export async function ensureActionablePendency(
  client: PoolClient,
  input: ActionablePendencyInput,
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO actionable_pendencies (
       tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, rejection_rule, rejected_text,
       request_text, request_detail, opened_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
       COALESCE($11, (
         SELECT messages.text_body
         FROM messages
         WHERE messages.tenant_id = $1
           AND messages.conversation_id = $6
           AND messages.direction = 'INBOUND'
           AND messages.text_body IS NOT NULL
         ORDER BY messages.sent_at DESC
         LIMIT 1
       )),
       $12,
       LEAST(COALESCE($14::timestamptz, now()), now())
     )
     ON CONFLICT (tenant_id, kind, dedupe_key) WHERE status = 'OPEN'
     DO UPDATE SET updated_at = now(),
       reason_code = CASE
         WHEN $13 AND $15::boolean THEN EXCLUDED.reason_code
         ELSE actionable_pendencies.reason_code
       END,
       opened_at = CASE
         WHEN $13 AND $14 IS NOT NULL THEN EXCLUDED.opened_at
         ELSE actionable_pendencies.opened_at
       END,
       rejection_rule = COALESCE(EXCLUDED.rejection_rule, actionable_pendencies.rejection_rule),
       rejected_text = COALESCE(EXCLUDED.rejected_text, actionable_pendencies.rejected_text),
       request_text = CASE
         WHEN $13::boolean THEN EXCLUDED.request_text
         ELSE COALESCE(actionable_pendencies.request_text, EXCLUDED.request_text)
       END,
       push_sequence = CASE
         WHEN $13 AND actionable_pendencies.request_text IS DISTINCT FROM EXCLUDED.request_text
           THEN 0
         ELSE actionable_pendencies.push_sequence
       END,
       next_push_at = CASE
         WHEN $13 AND actionable_pendencies.request_text IS DISTINCT FROM EXCLUDED.request_text
           THEN now()
         ELSE actionable_pendencies.next_push_at
       END,
       next_notification_at = CASE
         WHEN $13 AND actionable_pendencies.request_text IS DISTINCT FROM EXCLUDED.request_text
           THEN now()
         ELSE actionable_pendencies.next_notification_at
       END,
       request_detail = COALESCE(actionable_pendencies.request_detail, EXCLUDED.request_detail)
     RETURNING id`,
    [
      input.tenantId,
      input.kind,
      input.dedupeKey,
      input.targetType,
      input.targetId,
      input.conversationId,
      input.requiredPermission,
      input.reasonCode ?? null,
      input.rejectionRule ?? null,
      input.rejectedText ?? null,
      input.requestText ?? null,
      input.requestDetail ?? null,
      input.replaceRequest ?? false,
      input.openedAt ?? null,
      input.replaceReason ?? false,
    ],
  );
  return result.rows[0]!.id;
}

/**
 * Existe uma pergunta já em espera nesta conversa? A supressão da cobrança olha
 * só o assunto de pergunta (`UNANSWERED_QUESTION` ou `CRITICAL_BLOCK` de
 * `KNOWLEDGE_GAP`): pagamento, orçamento e condição abertos não impedem uma
 * pergunta nova de virar item do dono (achado D de 02/12/2026).
 */
/**
 * Já nasceu alguma Pendência com esta chave de deduplicação, aberta ou já
 * fechada? Usado pelo push único do teto de IA: um por empresa e mês, mesmo
 * que a primeira tenha sido resolvida quando o teto subiu.
 */
export async function hasActionablePendencyByDedupeKey(
  client: PoolClient,
  tenantId: string,
  kind: ActionablePendencyKind,
  dedupeKey: string,
): Promise<boolean> {
  const result = await client.query(
    `SELECT 1 FROM actionable_pendencies
     WHERE tenant_id = $1 AND kind = $2 AND dedupe_key = $3
     LIMIT 1`,
    [tenantId, kind, dedupeKey],
  );
  return Boolean(result.rowCount);
}

export async function hasOpenQuestionPendency(
  client: PoolClient,
  tenantId: string,
  conversationId: string,
): Promise<boolean> {
  const result = await client.query(
    `SELECT 1 FROM actionable_pendencies
     WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'
       AND (
         kind = 'UNANSWERED_QUESTION'
         OR (kind = 'CRITICAL_BLOCK' AND reason_code = 'KNOWLEDGE_GAP')
       )
     LIMIT 1`,
    [tenantId, conversationId],
  );
  return Boolean(result.rowCount);
}

export async function closeActionablePendencies(
  client: PoolClient,
  input: {
    tenantId: string;
    status: 'RESOLVED' | 'ASSUMED' | 'REPLACED';
    kind?: ActionablePendencyKind;
    targetId?: string;
    conversationId?: string;
    reasonCodes?: string[];
    /** Só fecha Pendências abertas até este instante. */
    openedAtOrBefore?: Date;
    /** Fecha só estas Pendências; usado quando o motivo decide quais ficam abertas. */
    pendencyIds?: string[];
    /**
     * `false` para ação de pagamento e para todo fechamento feito pelo sistema:
     * a ação de pagamento fecha só aquela Pendência e não inicia os 15 minutos
     * de silêncio (jornada real de 02/12/2026, achado B); a resposta da própria
     * IA, o retry e a devolução para a IA também não são ação humana (achado G
     * da mesma jornada).
     */
    startHumanWindow?: boolean;
  },
): Promise<void> {
  const closed = await client.query<{ conversation_id: string | null }>(
    `UPDATE actionable_pendencies
     SET status = $2, closed_at = now(), next_notification_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND status = 'OPEN'
       AND ($3::text IS NULL OR kind = $3)
       AND ($4::uuid IS NULL OR target_id = $4)
       AND ($5::uuid IS NULL OR conversation_id = $5)
       AND ($6::text[] IS NULL OR reason_code = ANY($6::text[]))
       AND ($7::timestamptz IS NULL OR opened_at <= $7)
       AND ($8::uuid[] IS NULL OR id = ANY($8::uuid[]))
     RETURNING conversation_id`,
    [
      input.tenantId,
      input.status,
      input.kind ?? null,
      input.targetId ?? null,
      input.conversationId ?? null,
      input.reasonCodes ?? null,
      input.openedAtOrBefore ?? null,
      input.pendencyIds ?? null,
    ],
  );
  // A ação humana que resolveu a Pendência mantém a conversa em silêncio por
  // 15 minutos. `REPLACED` é troca automática de escopo, não ação humana; e a
  // ação de pagamento nunca inicia a janela (achado B de 02/12/2026).
  if (input.status === 'REPLACED' || input.startHumanWindow === false) return;
  const conversationIds = new Set(
    closed.rows
      .map((row) => row.conversation_id)
      .filter((value): value is string => value !== null),
  );
  for (const conversationId of conversationIds) {
    await recordHumanHandoffAction(client, { tenantId: input.tenantId, conversationId });
  }
}

/**
 * Resolve as Pendências que só uma resposta humana ao cliente resolve: pedido
 * de atendimento humano e lacuna ou conflito de conhecimento
 * (PM-20261112-3a2a0b48). Orçamento e pagamento seguem com as próprias ações.
 * Exige `app.worker = 'notifications'` e `app.tenant_id` na transação.
 */
export async function resolveHumanReplyPendencies(
  client: PoolClient,
  input: {
    tenantId: string;
    conversationId: string;
    /** A resposta humana só resolve o que já estava aberto quando ela saiu. */
    answeredAt?: Date;
  },
): Promise<void> {
  const openedAtOrBefore = input.answeredAt ? { openedAtOrBefore: input.answeredAt } : {};
  await closeActionablePendencies(client, {
    tenantId: input.tenantId,
    status: 'RESOLVED',
    kind: 'HUMAN_REQUEST',
    conversationId: input.conversationId,
    startHumanWindow: true,
    ...openedAtOrBefore,
  });
  await closeActionablePendencies(client, {
    tenantId: input.tenantId,
    status: 'RESOLVED',
    kind: 'CRITICAL_BLOCK',
    conversationId: input.conversationId,
    reasonCodes: ['KNOWLEDGE_GAP', 'KNOWLEDGE_CONFLICT'],
    startHumanWindow: true,
    ...openedAtOrBefore,
  });
  // A resposta do dono também resolve a pergunta leve sem calar a IA.
  await closeActionablePendencies(client, {
    tenantId: input.tenantId,
    status: 'RESOLVED',
    kind: 'UNANSWERED_QUESTION',
    conversationId: input.conversationId,
    startHumanWindow: true,
    ...openedAtOrBefore,
  });
}

export function createNotificationStore(pool: Pool) {
  return {
    async ensureActionablePendency(input: ActionablePendencyInput): Promise<string> {
      return withNotificationWorker(pool, async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [input.tenantId]);
        return ensureActionablePendency(client, input);
      });
    },

    async hasOpenQuestionPendency(tenantId: string, conversationId: string): Promise<boolean> {
      return withNotificationWorker(pool, async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        return hasOpenQuestionPendency(client, tenantId, conversationId);
      });
    },

    async closeActionablePendencies(input: {
      tenantId: string;
      status: 'RESOLVED' | 'ASSUMED' | 'REPLACED';
      kind?: ActionablePendencyKind;
      targetId?: string;
      conversationId?: string;
      reasonCodes?: string[];
      pendencyIds?: string[];
      startHumanWindow?: boolean;
    }): Promise<void> {
      await withNotificationWorker(pool, async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [input.tenantId]);
        await closeActionablePendencies(client, input);
      });
    },

    async nextNotificationWakeAt(
      options: { includePush?: boolean; includeWhatsapp?: boolean } = {},
    ): Promise<Date | null> {
      return withNotificationWorker(pool, async (client) => {
        const includePush = options.includePush ?? true;
        const includeWhatsapp = options.includeWhatsapp ?? true;
        const result = await client.query<{ wake_at: Date | null }>(
          `SELECT MIN(CASE
             WHEN kind = 'CRITICAL_BLOCK' AND reason_code = 'AI_BUDGET_LIMIT' THEN
               CASE WHEN $2 THEN NULLIF(next_push_at, 'infinity'::timestamptz) END
             WHEN $1 AND $2 THEN LEAST(
               next_notification_at,
               NULLIF(next_push_at, 'infinity'::timestamptz)
             )
             WHEN $1 THEN next_notification_at
             WHEN $2 THEN NULLIF(next_push_at, 'infinity'::timestamptz)
           END) AS wake_at
           FROM actionable_pendencies
           WHERE status = 'OPEN'
             AND (kind <> 'CRITICAL_BLOCK' OR reason_code IS DISTINCT FROM 'AI_USAGE_LIMIT')`,
          [includeWhatsapp, includePush],
        );
        return result.rows[0]?.wake_at ?? null;
      });
    },

    /**
     * Reivindica a próxima Pendência com aviso no celular devido.
     *
     * O primeiro aviso sai assim que a Pendência nasce; o lembrete, 15 minutos
     * depois. Como a consulta exige `status = 'OPEN'`, resolver a Pendência
     * antes do lembrete o cancela. O `push_sequence` vira 1 no aviso e o
     * `next_push_at` vai para `infinity` no lembrete: no máximo dois envios.
     * Exceção: `AI_BUDGET_LIMIT` é push único — o primeiro aviso já vai para
     * `infinity`, sem lembrete de 15 minutos.
     */
    async claimPushDispatches(
      options: { tenantId?: string } = {},
    ): Promise<PushNotificationDispatch[]> {
      return withNotificationWorker(pool, async (client) => {
        const due = await client.query<{
          id: string;
          tenant_id: string;
          kind: ActionablePendencyKind;
          conversation_id: string | null;
          reason_code: string | null;
          subject: string | null;
        }>(
          `SELECT p.id, p.tenant_id, p.kind, p.conversation_id, p.reason_code,
                  CASE
                    WHEN p.kind = 'QUOTE_REQUEST' THEN p.request_detail
                    WHEN p.kind = 'UNANSWERED_QUESTION'
                      OR (p.kind = 'CRITICAL_BLOCK'
                        AND p.reason_code IN ('KNOWLEDGE_GAP', 'KNOWLEDGE_CONFLICT'))
                      THEN p.request_text
                    ELSE NULL
                  END AS subject
           FROM actionable_pendencies p
           WHERE p.status = 'OPEN' AND p.next_push_at <= now()
             AND ($1::uuid IS NULL OR p.tenant_id = $1)
             AND (p.kind <> 'CRITICAL_BLOCK' OR p.reason_code IS DISTINCT FROM 'AI_USAGE_LIMIT')
           ORDER BY p.next_push_at, p.opened_at
           FOR UPDATE OF p SKIP LOCKED
           LIMIT 1`,
          [options.tenantId ?? null],
        );
        const pending = due.rows[0];
        if (!pending) return [];
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [pending.tenant_id]);

        const identity = await client.query<{ contact_name: string | null }>(
          `SELECT COALESCE(NULLIF(contacts.display_name, ''), contacts.whatsapp_user_id)
             AS contact_name
           FROM conversations
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
          [pending.tenant_id, pending.conversation_id],
        );
        const contactName = identity.rows[0]?.contact_name ?? null;

        const advanced = await client.query<{ push_attempt: number }>(
          `UPDATE actionable_pendencies
           SET push_sequence = push_sequence + 1,
               next_push_at = CASE
                 WHEN push_sequence = 0
                   AND reason_code IS DISTINCT FROM 'AI_BUDGET_LIMIT'
                   THEN now() + ($3 * interval '1 millisecond')
                 ELSE 'infinity'::timestamptz
               END,
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'
           RETURNING push_sequence - 1 AS push_attempt`,
          [pending.tenant_id, pending.id, PUSH_REMINDER_DELAY_MS],
        );
        const sequence = advanced.rows[0]?.push_attempt;
        if (sequence === undefined) return [];

        const recipients = await client.query<PushRecipient>(
          `SELECT push_subscriptions.id, push_subscriptions.endpoint,
                  push_subscriptions.p256dh, push_subscriptions.auth
           FROM push_subscriptions
           JOIN memberships
             ON memberships.tenant_id = push_subscriptions.tenant_id
            AND memberships.auth_subject = push_subscriptions.auth_subject
            AND memberships.is_active
           WHERE push_subscriptions.tenant_id = $1
             AND (
               memberships.role = 'OWNER'
               OR EXISTS (
                 SELECT 1
                 FROM membership_permissions
                 WHERE membership_permissions.tenant_id = push_subscriptions.tenant_id
                   AND membership_permissions.auth_subject = push_subscriptions.auth_subject
                   AND membership_permissions.permission = 'ASSUMIR_CHAT'
                   AND membership_permissions.is_active
               )
             )
           ORDER BY push_subscriptions.created_at`,
          [pending.tenant_id],
        );

        return [
          {
            tenantId: pending.tenant_id,
            pendencyId: pending.id,
            kind: pending.kind,
            conversationId: pending.conversation_id,
            contactName,
            reasonCode: pending.reason_code,
            sequence: sequence === 0 ? 0 : 1,
            subject: pending.subject,
            recipients: recipients.rows,
          },
        ];
      });
    },

    async claimNotificationDispatches(): Promise<NotificationDispatch[]> {
      return withNotificationWorker(pool, async (client) => {
        const due = await client.query<{
          id: string;
          tenant_id: string;
          kind: ActionablePendencyKind;
          target_id: string;
          conversation_id: string | null;
          required_permission: ActionablePendencyPermission;
          reason_code: string | null;
          opened_at: Date;
        }>(
          `SELECT id, tenant_id, kind, target_id, conversation_id,
                  required_permission, reason_code, opened_at
           FROM actionable_pendencies
           WHERE status = 'OPEN' AND next_notification_at <= now()
             AND (kind <> 'CRITICAL_BLOCK' OR (
               reason_code IS DISTINCT FROM 'AI_USAGE_LIMIT'
               AND reason_code IS DISTINCT FROM 'AI_BUDGET_LIMIT'
             ))
           ORDER BY next_notification_at, opened_at
           FOR UPDATE SKIP LOCKED
           LIMIT 1`,
        );
        const pending = due.rows[0];
        if (!pending) return [];
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [pending.tenant_id]);

        const advanced = await client.query<{ notification_sequence: number }>(
          `UPDATE actionable_pendencies
           SET notification_sequence = notification_sequence + 1,
               next_notification_at = CASE
                 WHEN notification_sequence = 0 THEN now() + ($3 * interval '1 millisecond')
                 ELSE GREATEST(next_notification_at, now()) + ($3 * interval '1 millisecond')
               END,
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'
           RETURNING notification_sequence`,
          [pending.tenant_id, pending.id, HANDOFF_REMINDER_INTERVAL_MS],
        );
        const attemptNumber = advanced.rows[0]?.notification_sequence;
        if (!attemptNumber) return [];

        const recipients = await client.query<{ auth_subject: string }>(
          `SELECT memberships.auth_subject
           FROM memberships
           WHERE memberships.tenant_id = $1
             AND memberships.is_active
             AND (
               memberships.role = 'OWNER'
               OR EXISTS (
                 SELECT 1
                 FROM membership_permissions
                 WHERE membership_permissions.tenant_id = memberships.tenant_id
                   AND membership_permissions.auth_subject = memberships.auth_subject
                   AND membership_permissions.permission = $2
                   AND membership_permissions.is_active
               )
             )
           ORDER BY memberships.auth_subject`,
          [pending.tenant_id, pending.required_permission],
        );

        const dispatches: NotificationDispatch[] = [];
        for (const recipient of recipients.rows) {
          const attempt = await client.query<{ id: string }>(
            `INSERT INTO notification_attempts (
               tenant_id, pendency_id, sequence, recipient_auth_subject
             ) VALUES ($1, $2, $3, $4)
             ON CONFLICT (tenant_id, pendency_id, sequence, recipient_auth_subject) DO NOTHING
             RETURNING id`,
            [pending.tenant_id, pending.id, attemptNumber, recipient.auth_subject],
          );
          const attemptId = attempt.rows[0]?.id;
          if (!attemptId) continue;
          dispatches.push({
            attemptId,
            recipientAuthSubject: recipient.auth_subject,
            tenantId: pending.tenant_id,
            kind: pending.kind,
            pendencyId: pending.id,
            targetId: pending.target_id,
            conversationId: pending.conversation_id,
            attemptNumber,
            reasonCode: pending.reason_code,
          });
        }
        return dispatches;
      });
    },

    async completeNotificationAttempt(
      attemptId: string,
      status: 'SENT' | 'FAILED',
      error: string | null,
    ): Promise<void> {
      await withNotificationWorker(pool, async (client) => {
        await client.query(
          `UPDATE notification_attempts
           SET status = $2, completed_at = now(), error = $3
           WHERE id = $1 AND status = 'SENDING'`,
          [attemptId, status, error?.slice(0, 1_000) ?? null],
        );
      });
    },
  };
}
