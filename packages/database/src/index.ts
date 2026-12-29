import { readConversationMessagePage } from './conversation-messages.js';
export { InvalidConversationCursorError } from './conversation-messages.js';
import { createAiUsageStore } from './ai-usage.js';
export type { AiCallSource, AiUsageMeasurement } from './ai-usage.js';
import { assertRuntimeDatabaseRole } from './runtime-role.js';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
export {
  crmConfigurationSchema,
  emptyCrmConfiguration,
  readyCrmConfiguration,
  parseCrmValue,
  planCrmAutomation,
} from './crm-policy.js';
export type { CrmConfiguration, CrmValue, CrmAutomationPlan } from './crm-policy.js';
import { createInvitationStore } from './invitations.js';
import { createPrivacyStore } from './privacy.js';
import { createPlatformStore } from './platform.js';
import { createAiBudgetStore } from './ai-budget.js';
import type { ActorScope } from './principal.js';
export type { ActorScope } from './principal.js';
import { createTenantTransaction, hasPermission } from './tenant-transaction.js';
import { createMediaStore, type MediaContextItem } from './media.js';
import { createMetricsStore } from './metrics.js';
import { createTodayStore } from './today.js';
import { createTourStore } from './tour.js';
export { isTourScreen, TOUR_SCREENS } from './tour.js';
export type { TourScreen } from './tour.js';
import { createSettingsStore } from './settings.js';
import { createAssistantStore } from './assistant.js';
import { createCrmStore } from './crm.js';
export { CrmConflictError, CrmPermissionError, CrmValidationError } from './crm.js';
import { createContactStageStore } from './contact-stage.js';
import {
  RECEIPT_MEDIA_COLUMNS,
  receiptMedia,
  receiptMediaJoin,
  type ReceiptMedia,
  type ReceiptMediaRow,
} from './receipt-media.js';
export type { ReceiptMedia } from './receipt-media.js';
export { customerRequestText } from './customer-request.js';
import { createPaymentCardStore, DEFAULT_PAYMENT_NOT_IDENTIFIED_TEXT } from './payment-card.js';
export { DEFAULT_PAYMENT_NOT_IDENTIFIED_TEXT } from './payment-card.js';
export {
  announcesPayment,
  demandsRefund,
  mentionsRefund,
  saysOnlyPaid,
} from './payment-evidence.js';
import { createWaitingCustomersStore, isPolicyException } from './waiting-customers.js';
export {
  CONDITION_ACCEPTED_MESSAGE,
  CONDITION_REFUSED_MESSAGE,
  type WaitingCustomerAnswerKind,
  type WaitingCustomerCompleteResult,
  type WaitingCustomerItem,
  type WaitingCustomerKind,
  type WaitingCustomerReserveResult,
  type WaitingCustomersList,
} from './waiting-customers.js';
import { createKapsoAccountStore } from './kapso-accounts.js';
import { createKapsoConnectionStore } from './kapso-connection.js';
import { createWhatsAppConnectionFailureStore } from './whatsapp-connection-failures.js';
export type {
  RecordWhatsAppConnectionFailureInput,
  WhatsAppConnectionFailure,
  WhatsAppConnectionFailureReason,
} from './whatsapp-connection-failures.js';
import { createWhatsAppChannelStore } from './whatsapp-channel.js';
export type { WhatsAppChannel, WhatsAppChannelProvider } from './whatsapp-channel.js';
import { createOperationalAlertStore } from './operational-alerts.js';
import { createAccessRateLimitStore } from './access-rate-limits.js';
export type { AccessRateLimitRule, AccessRateLimitStatus } from './access-rate-limits.js';
export type {
  AlertChannel,
  NewOperationalAlert,
  OperationalAlert,
  OperationalAlertKind,
  PlatformOperationalAlert,
} from './operational-alerts.js';
export { AI_BUDGET_LIMIT_MESSAGE, AI_PAUSED_BILLING_MESSAGE } from './operational-alerts.js';
import {
  APP_REPLY_AI_PAUSE_MS,
  APP_REPLY_PAUSE_REASON,
  appReplyPauseActive,
  createAppReplyPauseStore,
  type IncomingWhatsAppAppEcho,
} from './app-reply-pause.js';
export {
  APP_REPLY_AI_PAUSE_MS,
  APP_REPLY_PAUSE_REASON,
  appReplyPauseActive,
  type IncomingWhatsAppAppEcho,
};
export type {
  ApplyWhatsappLifecycleEventInput,
  KapsoPhoneNumberCreatedInput,
  KapsoPhoneNumberCreatedResult,
  RecordAppEchoInput,
  RecordWhatsappHealthInput,
  WhatsAppConnectionState,
  WhatsAppHealthStatus,
  WhatsappConnectionStateView,
  WhatsappHealthProbeTarget,
} from './kapso-connection.js';
export {
  OWNER_NUMBER_SWAP_REASON,
  whatsappConnectedSql,
  whatsappConnectionStateSql,
  whatsappLiveSql,
  whatsappSwappedSql,
} from './kapso-connection.js';
import { whatsappSwappedSql } from './kapso-connection.js';
import { createCompanyProfileStore } from './company-profile.js';
export type {
  BusinessHoursDay,
  CompanyProfileInput,
  CompanyProfileView,
  WhatsAppConnectionStatus,
} from './company-profile.js';
import {
  createCalendarReservationsStore,
  markReservationForConfirmedPayment,
} from './calendar-reservations.js';
export type {
  CalendarReservation,
  CalendarReservationStatus,
  CancelReservationResult,
  ConfirmReservationForPaymentResult,
  RestoreReservationResult,
  CreateProvisionalReservationInput,
  CreateProvisionalReservationResult,
} from './calendar-reservations.js';
import { createGoogleCalendarStore } from './google-calendar.js';
export type {
  GoogleCalendarConnectionStatus,
  GoogleCalendarConnectionView,
  GoogleCalendarTokenStatus,
  SaveGoogleCalendarConnectionInput,
  SaveGoogleCalendarConnectionResult,
} from './google-calendar.js';
import { createGoogleCalendarSettingsStore } from './google-calendar-settings.js';
export {
  AGENDA_TIME_ZONE,
  DEFAULT_AGENDA_SETTINGS,
  defaultAgendaSettings,
} from './google-calendar-settings.js';
export type {
  AgendaBreak,
  AgendaService,
  AgendaSettings,
  AgendaTimeZone,
  AgendaWeeklyHours,
} from './google-calendar-settings.js';
import { createBillingStore } from './billing.js';
import { createSetupAssistantStore } from './setup-assistant.js';
export type {
  AssistantQuestionKey,
  EnableAiRefusal,
  SetupFacts,
  SetupProgress,
  SetupStep,
} from './setup-assistant.js';
export {
  assistantExplainedDone,
  mandatoryAssistantQuestionKeys,
  missingMandatoryAssistantQuestions,
} from './setup-assistant.js';
export type {
  BillingAccess,
  BillingState,
  BillingStateFacts,
  BillingStateSummary,
  BillingSubscriptionSummary,
  BillingTrial,
  SubscriptionMethod,
  SubscriptionState,
} from './billing.js';
export {
  billingAllowsAi,
  billingTrial,
  deriveBillingState,
  subscriptionPeriodAllowsAi,
} from './billing.js';
export {
  CANCEL_AFTER_MS,
  GRACE_PERIOD_MS,
  TRIAL_PERIOD_MS,
  mapBillingSubscription,
} from './billing.js';
export type {
  CreateKapsoAccountInput,
  KapsoAccountSecret,
  KapsoAccountStatus,
  KapsoAccountSummary,
  KapsoCustomerCreation,
} from './kapso-accounts.js';
import {
  claimWaitingMessage,
  HANDOFF_RESUME_DELAY_MS,
  holdConversationForHuman,
  markConversationAiActive,
  OPEN_HANDOFF_PENDENCY_SQL,
  readConversationSilence,
  readOpenPendencies,
  takeoverHandoff,
} from './handoff.js';
export { OPEN_HANDOFF_PENDENCY_SQL } from './handoff.js';
export {
  CONTACT_STAGES,
  ContactStageNotFoundError,
  ContactStagePermissionError,
  ContactStageValidationError,
  isContactStage,
} from './contact-stage.js';
export type { ContactStage } from './contact-stage.js';
export type {
  CommercialPolicy,
  CompanyCatalogEntry,
  CompanyConfiguration,
  AssistantDraftInput,
  AssistantDraft,
  PublishedAssistantProfile,
} from './assistant.js';
export {
  normalizeCatalogEntries,
  normalizeCatalogEntry,
  normalizeCompanyConfiguration,
} from './assistant.js';
export { HANDOFF_REMINDER_INTERVAL_MS, HANDOFF_RESUME_DELAY_MS } from './handoff.js';
export {
  EMERGENCY_REASON_CODE,
  POLICY_EXCEPTION_CODE,
  POLICY_EXCEPTION_REASON_CODE,
  WAITING_MESSAGE_INTERVAL_MS,
} from './handoff.js';
export type { ConversationSilence } from './handoff.js';
export type { HandoffTarget, OpenPendency, PendingSubject } from './handoff.js';
import { createConfiguratorStore } from './assistant-configurator.js';
import {
  closeActionablePendencies,
  createNotificationStore,
  ensureActionablePendency,
} from './notifications.js';
import { createPushSubscriptionStore } from './push-subscriptions.js';
import {
  createSalesStore,
  enqueueConversationJob,
  quoteScopeFingerprint,
  quoteScopeChanged,
  quoteScopeSnapshot,
  type OpportunitySummary,
} from './sales.js';

export type TenantMembership = {
  id: string;
  slug: string;
  name: string;
  role: 'OWNER' | 'MEMBER';
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
};

export type WhatsAppIntegrationInput = {
  tenantId: string;
  phoneNumberId: string;
};

export type WhatsAppDeliveryStatusInput = {
  phoneNumberId: string;
  externalMessageId: string;
  status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  occurredAt: Date;
  errorCodes: number[];
};

export type IncomingWhatsAppMedia = {
  externalMediaId: string;
  kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
  mimeType: string | null;
  filename: string | null;
  caption: string | null;
  sourceSha256: string | null;
};

export type IncomingWhatsAppMessage = {
  externalMessageId: string;
  from: string;
  contactName: string | null;
  messageType: string;
  textBody: string | null;
  interaction: { id: string; title: string } | null;
  media: IncomingWhatsAppMedia | null;
  sentAt: Date;
};

/** Contato vindo da importa��o de hist�rico: sem Conversa, mensagem ou job. */
export type IncomingWhatsAppContact = {
  from: string;
  contactName: string | null;
};

export type ConversationControlState = 'AI_ACTIVE' | 'HUMAN_ACTIVE';

/**
 * Estado de controle da conversa para o painel (#385): quem atende agora, desde
 * quando e qual Pendência de Handoff está aberta. `controlUpdatedAt` é o
 * horário da última ação humana que colocou a conversa em `HUMAN_ACTIVE`, ou
 * seja, o início dos 15 minutos até a IA voltar (`HANDOFF_RESUME_DELAY_MS`).
 */
export type ConversationControlView = {
  conversationId: string;
  controlState: ConversationControlState;
  controlUpdatedAt: Date;
  openPendency: {
    kind: string;
    reasonCode: string | null;
    /** Solicitação do envio incerto de orçamento; `null` nos demais motivos. */
    quoteRequestId: string | null;
    openedAt: Date;
  } | null;
};

export type ConversationListItem = {
  id: string;
  controlState: ConversationControlState;
  humanOwnerAuthSubject: string | null;
  contact: {
    name: string | null;
    whatsappUserId: string;
    relationship: 'LEAD' | 'CUSTOMER';
    stage: string;
  };
  lastMessage: {
    id: string;
    type: string;
    body: string | null;
    sentAt: Date;
  } | null;
  opportunity: OpportunityView | null;
};

export type OpportunityView = {
  id: string;
  result: 'WON' | 'LOST' | null;
  commercialStage: string;
  temperature: 'FRIO' | 'MORNO' | 'QUENTE';
  signals: string[];
  classificationReason: string;
  nextBestAction: string;
  /** Resumo curto para o dono; ausente em oportunidades antigas. */
  ownerSummary: string | null;
  summary: {
    facts: Array<{ key: string; value: string }>;
    updates: Array<{ key: string; value: string }>;
    objection: string | null;
  };
};

export type HotLeadActionItem = {
  opportunityId: string;
  conversationId: string;
  contact: { name: string | null; whatsappUserId: string };
  temperature: 'QUENTE';
  classificationReason: string;
  nextBestAction: string;
  updatedAt: Date;
};

export type QuoteRequestView = {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'SENT' | 'REVALIDATION_REQUIRED' | 'CANCELLED';
  conversationId: string;
  opportunityId: string;
  contact: { name: string | null; whatsappUserId: string };
  scope: {
    facts: Array<{ key: string; value: string }>;
    updates: Array<{ key: string; value: string }>;
  };
  createdAt: Date;
};

export type QuoteApprovalInput = {
  valueType: 'ESTIMATE' | 'FINAL';
  amountCents: number;
  conditions: string | null;
};

export type PaymentVerificationView = {
  id: string;
  status: 'PENDING_VERIFICATION' | 'CONFIRMED' | 'AMOUNT_MISMATCH' | 'NOT_FOUND' | 'CANCELLED';
  conversationId: string;
  opportunityId: string;
  quoteRequestId: string;
  quoteVersion: number;
  contact: { name: string | null; whatsappUserId: string };
  quoteAmountCents: number;
  quoteConditions: string | null;
  expectedAmountCents: number | null;
  confirmedAmountCents: number | null;
  paymentPurpose: string;
  sourceExternalMessageId: string;
  receiptReceivedAt: Date;
  verifiedByAuthSubject: string | null;
  verifiedAt: Date | null;
  decisionNote: string | null;
  /** Arquivo do comprovante, só na lista do painel; `null` quando não veio. */
  receipt?: ReceiptMedia | null;
};

export type PaymentDecisionInput = {
  result: 'CONFIRMED' | 'AMOUNT_MISMATCH' | 'NOT_FOUND';
  amountCents: number | null;
  note: string | null;
};

/**
 * Comprovante no centro de ações: a verificação mais o texto que o botão
 * "Pagamento não identificado" envia. O texto é o mesmo do card do CRM; a rota
 * de recusa ainda troca pelo texto fixo da reserva quando há uma (#462).
 */
export type ActionCenterPaymentItem = PaymentVerificationView & {
  notIdentifiedMessage: string | null;
};

export type HumanAttentionItem = {
  id: string;
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK';
  conversationId: string | null;
  targetId: string;
  reasonCode: string | null;
  /** Solicitação do envio incerto de orçamento (`QUOTE_SEND_UNCERTAIN`); `null` nos demais motivos. */
  quoteRequestId: string | null;
  openedAt: Date;
  /** Quem está esperando: o painel avisa pelo nome, ou pelo número sem nome. */
  contact: { name: string | null; whatsappUserId: string } | null;
  /** Mensagem do cliente que abriu a Pendência: o balão do cartão de resposta. */
  requestText: string | null;
  /**
   * `true` quando `POST /api/waiting-customers/:id/answer` aceita este item e o
   * membro pode atender. O painel só mostra a caixa de resposta nesse caso; a
   * autorização continua sendo refeita pela rota.
   */
  answerable: boolean;
};

/**
 * Bloqueios de `CRITICAL_BLOCK` que "Devolver para a IA" encerra: a IA parou o
 * próprio turno e uma resposta humana o resolve. A lista é explícita para que
 * um bloqueio novo não suma por engano. Envio incerto de orçamento
 * (`QUOTE_SEND_UNCERTAIN`) e falha de entrega do WhatsApp ficam de fora: são
 * fatos sobre uma mensagem que já saiu, e devolver não pode apagar o sinal.
 */
const RETURN_TO_AI_REASON_CODES = [
  'KNOWLEDGE_GAP',
  'KNOWLEDGE_CONFLICT',
  'SALES_DECISION_REJECTED',
  'SALES_RETRY_BLOCKED',
  'AI_PROVIDER_BUDGET',
];

export type DatabasePoolOptions = { max: number; idleTimeoutMillis: number };

export function createDatabase(
  connectionString: string,
  options: { billingEnabled?: boolean; pool?: DatabasePoolOptions } = {},
) {
  const pool = new Pool({ connectionString, keepAlive: true, ...options.pool });
  // pg emits an idle connection dropped by the server on the pool; without a
  // listener, Node turns it into an uncaught exception. The pool removes it.
  pool.on('error', (error) => {
    console.error('database pool: idle connection closed:', error.message);
  });
  const tenantTransaction = createTenantTransaction(pool);
  const sales = createSalesStore(pool);
  const media = createMediaStore(pool);
  const notifications = createNotificationStore(pool);
  const pushSubscriptions = createPushSubscriptionStore(tenantTransaction);
  const invitations = createInvitationStore(pool);
  const privacy = createPrivacyStore(pool);
  const platform = createPlatformStore(pool);
  const aiBudget = createAiBudgetStore(pool);
  const metrics = createMetricsStore(tenantTransaction);
  const today = createTodayStore(tenantTransaction);
  const tour = createTourStore(tenantTransaction);
  const settings = createSettingsStore(pool);
  const assistant = createAssistantStore(tenantTransaction);
  const crm = createCrmStore(tenantTransaction);
  const contactStage = createContactStageStore(tenantTransaction);
  const paymentCard = createPaymentCardStore(tenantTransaction);
  const waitingCustomers = createWaitingCustomersStore(tenantTransaction);
  const configurator = createConfiguratorStore(tenantTransaction);
  const aiUsage = createAiUsageStore(tenantTransaction);
  const kapsoAccounts = createKapsoAccountStore(pool);
  const kapsoConnection = createKapsoConnectionStore(pool);
  const whatsappConnectionFailures = createWhatsAppConnectionFailureStore(pool);
  const whatsappChannel = createWhatsAppChannelStore(pool);
  const operationalAlerts = createOperationalAlertStore(pool);
  const appReplyPause = createAppReplyPauseStore(pool);
  const accessRateLimits = createAccessRateLimitStore(pool);
  const billing = createBillingStore(pool);
  const setupAssistant = createSetupAssistantStore(pool, {
    billingEnabled: options.billingEnabled ?? false,
  });
  const companyProfile = createCompanyProfileStore(pool);
  const googleCalendar = createGoogleCalendarStore(pool);
  const googleCalendarSettings = createGoogleCalendarSettingsStore(pool);
  const calendarReservations = createCalendarReservationsStore(pool);

  /**
   * Devolve à IA as conversas na janela de 15 minutos de uma ação humana.
   *
   * Um Assumir conversa explícito (`HUMAN_TAKEOVER`) só volta por Devolver
   * para a IA. Pendência aberta não bloqueia a volta (#459): a mensagem do
   * cliente recebida durante o silêncio entra na fila junto com a volta.
   */
  async function resumeResolvedHandoffs(
    inactivityMs = HANDOFF_RESUME_DELAY_MS,
    limit = 100,
  ): Promise<number> {
    return tenantTransaction.asWorker('lifecycle', null, async (client) => {
      const candidates = await client.query<{
        id: string;
        tenant_id: string;
        phone_number_id: string | null;
        latest_external_message_id: string | null;
      }>(
        `SELECT conversations.id, conversations.tenant_id, conversations.phone_number_id,
                latest_inbound.external_message_id AS latest_external_message_id
         FROM conversations
         LEFT JOIN LATERAL (
           SELECT messages.external_message_id
           FROM messages
           WHERE messages.tenant_id = conversations.tenant_id
             AND messages.conversation_id = conversations.id
             AND messages.direction = 'INBOUND'
             AND messages.received_at > conversations.control_updated_at
           ORDER BY messages.received_at DESC
           LIMIT 1
         ) AS latest_inbound ON true
         WHERE conversations.control_state = 'HUMAN_ACTIVE'
           AND conversations.control_mode = 'HUMAN_ACTIVITY'
           AND conversations.control_updated_at <= now() - ($1 * interval '1 millisecond')
           AND NOT EXISTS (
             SELECT 1 FROM human_message_attempts
             WHERE human_message_attempts.tenant_id = conversations.tenant_id
               AND human_message_attempts.conversation_id = conversations.id
               AND human_message_attempts.status IN ('SENDING', 'UNCERTAIN')
           )
           AND NOT EXISTS (
             SELECT 1
             FROM quote_requests
             JOIN quote_versions
               ON quote_versions.tenant_id = quote_requests.tenant_id
              AND quote_versions.quote_request_id = quote_requests.id
             WHERE quote_requests.tenant_id = conversations.tenant_id
               AND quote_requests.conversation_id = conversations.id
               AND quote_versions.send_state = 'SENDING'
           )
         ORDER BY conversations.control_updated_at
         LIMIT $2
         FOR UPDATE OF conversations SKIP LOCKED`,
        [inactivityMs, limit],
      );

      for (const row of candidates.rows) {
        const returned = await markConversationAiActive(client, {
          tenantId: row.tenant_id,
          conversationId: row.id,
        });
        if (!returned) continue;

        if (row.phone_number_id && row.latest_external_message_id) {
          await enqueueConversationJob(client, {
            tenantId: row.tenant_id,
            conversationId: row.id,
            phoneNumberId: row.phone_number_id,
            latestExternalMessageId: row.latest_external_message_id,
          });
          await client.query(`SELECT set_config('app.worker', 'lifecycle', true)`);
        }

        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id
           ) VALUES ($1, NULL, 'CONVERSATION_AUTO_RETURNED_TO_AI', 'CONVERSATION', $2)`,
          [row.tenant_id, row.id],
        );
      }

      return candidates.rowCount ?? 0;
    });
  }

  async function listVisibleTenants(authSubject: string): Promise<TenantMembership[]> {
    return tenantTransaction.asIdentity(authSubject, async (client) => {
      const result = await client.query<TenantMembership>(
        `SELECT tenants.id, tenants.slug, tenants.name, memberships.role,
                tenants.operational_status AS "operationalStatus"
         FROM memberships
         JOIN tenants ON tenants.id = memberships.tenant_id
         WHERE memberships.auth_subject = $1 AND memberships.is_active
         ORDER BY tenants.name`,
        [authSubject],
      );
      return result.rows;
    });
  }

  return {
    ...kapsoAccounts,
    ...kapsoConnection,
    ...whatsappConnectionFailures,
    ...whatsappChannel,
    ...operationalAlerts,
    ...appReplyPause,
    ...accessRateLimits,
    ...billing,
    ...setupAssistant,
    ...companyProfile,
    ...googleCalendar,
    ...googleCalendarSettings,
    ...calendarReservations,
    async assertRuntimeRole() {
      await assertRuntimeDatabaseRole(pool);
    },
    async ready() {
      const result = await pool.query('SELECT 1 AS ok');
      return result.rows[0]?.ok === 1;
    },
    listVisibleTenants,
    async resolveTenantForAuthSubject(authSubject: string) {
      const tenants = await listVisibleTenants(authSubject);
      if (tenants.length === 0) return null;
      if (tenants.length > 1)
        throw new Error(
          'Authenticated identity has multiple memberships but tenant selection is not implemented',
        );
      return tenants[0] ?? null;
    },
    async ingestWhatsAppMessages(phoneNumberId: string, messages: IncomingWhatsAppMessage[]) {
      if (messages.length === 0) return true;
      return tenantTransaction.asWebhookPhoneNumber(phoneNumberId, async (client) => {
        const integration = await client.query<{ tenant_id: string; swapped: boolean }>(
          `SELECT tenant_id, ${whatsappSwappedSql('whatsapp_integrations')} AS swapped
           FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [phoneNumberId],
        );
        const row = integration.rows[0];
        if (!row) return false;
        // Número antigo trocado pelo dono: o webhook é aceito e ignorado,
        // sem criar Contato, Conversa, mensagem ou job.
        if (row.swapped) return true;
        const tenantId = row.tenant_id;
        // Cada ida ao banco atrasa o job da conversa: leituras e configurações
        // vizinhas do mesmo worker saem juntas.
        await client.query(
          `SELECT set_config('app.worker', 'ingest', true), set_config('app.tenant_id', $1, true)`,
          [tenantId],
        );
        const tenant = await client.query<{
          operational_status: 'ACTIVE' | 'SUSPENDED' | null;
          has_playbook: boolean;
        }>(
          `SELECT (SELECT operational_status FROM tenants WHERE id = $1) AS operational_status,
                  EXISTS (SELECT 1 FROM active_playbooks WHERE tenant_id = $1) AS has_playbook`,
          [tenantId],
        );
        await client.query(`SELECT set_config('app.worker', 'sales', true)`);
        const publishedAssistant = await client.query(
          'SELECT 1 FROM assistant_profile_active WHERE tenant_id = $1',
          [tenantId],
        );
        const salesReady =
          tenant.rows[0]?.operational_status === 'ACTIVE' &&
          (tenant.rows[0].has_playbook || publishedAssistant.rowCount === 1);
        /** O worker da transação volta a `ingest` só antes da próxima escrita. */
        let worker: 'ingest' | 'sales' = 'sales';

        for (const message of messages) {
          if (worker !== 'ingest') {
            await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
            worker = 'ingest';
          }
          const contact = await client.query<{ id: string }>(
            `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
             VALUES ($1, $2, $3)
             ON CONFLICT (tenant_id, whatsapp_user_id) DO UPDATE
             SET display_name = CASE WHEN contacts.display_name_edited THEN contacts.display_name
               ELSE COALESCE(EXCLUDED.display_name, contacts.display_name) END, updated_at = now()
             RETURNING id`,
            [tenantId, message.from, message.contactName],
          );
          const contactId = contact.rows[0]!.id;
          const conversation = await client.query<{
            id: string;
            control_state: ConversationControlState;
            app_reply_paused: boolean;
          }>(
            `INSERT INTO conversations (tenant_id, contact_id, phone_number_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (tenant_id, contact_id) DO UPDATE
             SET phone_number_id = EXCLUDED.phone_number_id, updated_at = now()
             RETURNING id, control_state,
               COALESCE(
                 last_app_echo_at + ($4::double precision * interval '1 millisecond') > now(),
                 false
               ) AS app_reply_paused`,
            [tenantId, contactId, phoneNumberId, APP_REPLY_AI_PAUSE_MS],
          );
          const insertedMessage = await client.query<{ id: string }>(
            `INSERT INTO messages (
               tenant_id, conversation_id, external_message_id, message_type,
               text_body, interactive_reply_id, interactive_reply_title, sent_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (tenant_id, external_message_id) DO NOTHING
             RETURNING id`,
            [
              tenantId,
              conversation.rows[0]!.id,
              message.externalMessageId,
              message.messageType,
              message.textBody,
              message.interaction?.id ?? null,
              message.interaction?.title ?? null,
              message.sentAt,
            ],
          );
          const insertedMessageId = insertedMessage.rows[0]?.id;
          if (insertedMessageId && message.media) {
            const storageKey = `${tenantId}/${message.externalMessageId}/${message.media.externalMediaId}`;
            // Sem ON CONFLICT: a idempotência já vem do INSERT da mensagem acima
            // (reentrega não devolve id e não chega aqui) e o ON CONFLICT exigiria
            // uma política de SELECT que o worker `ingest` não tem na message_media.
            await client.query(
              `INSERT INTO message_media (
                 tenant_id, message_id, external_media_id, kind, mime_type,
                 filename, caption, source_sha256, storage_key
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
              [
                tenantId,
                insertedMessageId,
                message.media.externalMediaId,
                message.media.kind,
                message.media.mimeType,
                message.media.filename,
                message.media.caption,
                message.media.sourceSha256,
                storageKey,
              ],
            );
          }
          const handoffActive = conversation.rows[0]!.control_state !== 'AI_ACTIVE';
          // Pendência aberta não cria Handoff (#459): só `control_state`
          // silencia, e o job segue para o worker comercial normalmente.
          if (
            salesReady &&
            !handoffActive &&
            !conversation.rows[0]!.app_reply_paused &&
            insertedMessage.rowCount === 1 &&
            (message.messageType === 'text' ||
              message.media !== null ||
              message.interaction !== null)
          ) {
            await enqueueConversationJob(client, {
              tenantId,
              conversationId: conversation.rows[0]!.id,
              phoneNumberId,
              latestExternalMessageId: message.externalMessageId,
            });
            worker = 'sales';
          }
        }
        // ponytail: per-message inserts fit pilot volume; batch only if measured webhook latency demands it.
        return true;
      });
    },
    /**
     * Importa��o de hist�rico: a Pulso guarda s� os contatos, conforme a
     * decis�o do Brian. Corpo de mensagem, Conversa e job nunca s�o criados.
     */
    async ingestWhatsAppHistoryContacts(
      phoneNumberId: string,
      contacts: IncomingWhatsAppContact[],
    ) {
      if (contacts.length === 0) return true;
      return tenantTransaction.asWebhookPhoneNumber(phoneNumberId, async (client) => {
        const integration = await client.query<{ tenant_id: string }>(
          'SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1',
          [phoneNumberId],
        );
        const tenantId = integration.rows[0]?.tenant_id;
        if (!tenantId) return false;
        await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        const seen = new Set<string>();
        for (const contact of contacts) {
          if (!contact.from || seen.has(contact.from)) continue;
          seen.add(contact.from);
          await client.query(
            `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
             VALUES ($1, $2, $3)
             ON CONFLICT (tenant_id, whatsapp_user_id) DO UPDATE
             SET display_name = CASE WHEN contacts.display_name_edited THEN contacts.display_name
               ELSE COALESCE(EXCLUDED.display_name, contacts.display_name) END, updated_at = now()`,
            [tenantId, contact.from, contact.contactName],
          );
        }
        return true;
      });
    },
    async recordWhatsAppDeliveryStatuses(statuses: WhatsAppDeliveryStatusInput[]) {
      if (statuses.length === 0) return true;
      const byPhone = new Map<string, WhatsAppDeliveryStatusInput[]>();
      for (const status of statuses) {
        const items = byPhone.get(status.phoneNumberId) ?? [];
        items.push(status);
        byPhone.set(status.phoneNumberId, items);
      }

      for (const [phoneNumberId, items] of byPhone) {
        const handled = await tenantTransaction.asWebhookPhoneNumber(
          phoneNumberId,
          async (client) => {
            const integration = await client.query<{ tenant_id: string }>(
              `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
              [phoneNumberId],
            );
            const tenantId = integration.rows[0]?.tenant_id;
            if (!tenantId) return false;
            await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
            await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);

            for (const status of items) {
              const updated = await client.query<{ id: string; conversation_id: string }>(
                `UPDATE messages
               SET delivery_status = $3, delivery_status_at = $4, delivery_error_codes = $5
               WHERE tenant_id = $1
                 AND external_message_id = $2
                 AND direction = 'OUTBOUND'
                 AND (
                   delivery_status_at IS NULL
                   OR delivery_status_at < $4
                   OR (delivery_status_at = $4 AND delivery_status IS DISTINCT FROM $3)
                 )
                 AND (
                   CASE delivery_status
                     WHEN 'SENT' THEN 1
                     WHEN 'DELIVERED' THEN 2
                     WHEN 'READ' THEN 3
                     WHEN 'FAILED' THEN 4
                     ELSE 0
                   END
                   <=
                   CASE $3
                     WHEN 'SENT' THEN 1
                     WHEN 'DELIVERED' THEN 2
                     WHEN 'READ' THEN 3
                     WHEN 'FAILED' THEN 4
                     ELSE 0
                   END
                 )
               RETURNING id, conversation_id`,
                [
                  tenantId,
                  status.externalMessageId,
                  status.status,
                  status.occurredAt,
                  status.errorCodes,
                ],
              );
              const message = updated.rows[0];
              if (!message || status.status !== 'FAILED') continue;

              const failedQuote = await client.query<{ quote_request_id: string }>(
                `UPDATE quote_versions
               SET send_state = 'UNCERTAIN', presented_at = NULL, expires_at = NULL
               WHERE tenant_id = $1
                 AND external_message_id = $2
                 AND send_state = 'SENT'
               RETURNING quote_request_id`,
                [tenantId, status.externalMessageId],
              );
              const quoteRequestId = failedQuote.rows[0]?.quote_request_id;
              if (quoteRequestId) {
                await client.query(
                  `UPDATE quote_requests SET status = 'APPROVED', updated_at = now()
                 WHERE tenant_id = $1 AND id = $2 AND status = 'SENT'`,
                  [tenantId, quoteRequestId],
                );
              }

              await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
              await ensureActionablePendency(client, {
                tenantId,
                kind: 'CRITICAL_BLOCK',
                dedupeKey: `whatsapp-delivery:${status.externalMessageId}`,
                targetType: 'MESSAGE',
                targetId: message.id,
                conversationId: message.conversation_id,
                requiredPermission: 'ASSUMIR_CHAT',
                reasonCode: status.errorCodes.includes(131047)
                  ? 'WHATSAPP_WINDOW_CLOSED'
                  : 'WHATSAPP_DELIVERY_FAILED',
              });
              await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
            }

            return true;
          },
        );
        if (!handled) return false;
      }
      return true;
    },
    async listConversations(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<ConversationListItem[]> {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const result = await client.query<{
          id: string;
          control_state: ConversationControlState;
          human_owner_auth_subject: string | null;
          display_name: string | null;
          whatsapp_user_id: string;
          relationship: 'LEAD' | 'CUSTOMER';
          stage: string;
          last_message_id: string | null;
          message_type: string | null;
          text_body: string | null;
          sent_at: Date | null;
          opportunity_id: string | null;
          opportunity_result: 'WON' | 'LOST' | null;
          commercial_stage: string | null;
          temperature: OpportunityView['temperature'] | null;
          signals: string[] | null;
          classification_reason: string | null;
          next_best_action: string | null;
          opportunity_summary: (OpportunityView['summary'] & { ownerSummary?: string }) | null;
        }>(
          `SELECT
             conversations.id,
             conversations.control_state,
             conversations.human_owner_auth_subject,
             contacts.display_name,
             contacts.whatsapp_user_id,
             contacts.relationship,
             contacts.stage,
             latest.id AS last_message_id,
             latest.message_type,
             latest.text_body,
             latest.sent_at,
             opportunities.id AS opportunity_id,
             opportunities.result AS opportunity_result,
             opportunities.commercial_stage,
             opportunities.temperature,
             opportunities.signals,
             opportunities.classification_reason,
             opportunities.next_best_action,
             opportunities.summary AS opportunity_summary
           FROM conversations
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           LEFT JOIN LATERAL (
             SELECT messages.id, messages.message_type, messages.text_body, messages.sent_at
             FROM messages
             WHERE messages.tenant_id = conversations.tenant_id
               AND messages.conversation_id = conversations.id
             ORDER BY messages.sent_at DESC, messages.received_at DESC
             LIMIT 1
           ) latest ON true
           LEFT JOIN LATERAL (
             SELECT opportunity.*
             FROM opportunities AS opportunity
             WHERE opportunity.tenant_id = conversations.tenant_id
               AND opportunity.conversation_id = conversations.id
             ORDER BY (opportunity.result IS NULL) DESC, opportunity.updated_at DESC
             LIMIT 1
           ) AS opportunities ON true
           WHERE conversations.tenant_id = $1
           ORDER BY COALESCE(latest.sent_at, conversations.updated_at) DESC`,
          [tenantId],
        );
        return result.rows.map((row) => ({
          id: row.id,
          controlState: row.control_state,
          humanOwnerAuthSubject: row.human_owner_auth_subject,
          contact: {
            name: row.display_name,
            whatsappUserId: row.whatsapp_user_id,
            relationship: row.relationship,
            stage: row.stage,
          },
          lastMessage:
            row.last_message_id && row.message_type && row.sent_at
              ? {
                  id: row.last_message_id,
                  type: row.message_type,
                  body: row.text_body,
                  sentAt: row.sent_at,
                }
              : null,
          opportunity:
            row.opportunity_id &&
            row.commercial_stage &&
            row.temperature &&
            row.signals &&
            row.classification_reason &&
            row.next_best_action &&
            row.opportunity_summary
              ? {
                  id: row.opportunity_id,
                  result: row.opportunity_result,
                  commercialStage: row.commercial_stage,
                  temperature: row.temperature,
                  signals: row.signals,
                  classificationReason: row.classification_reason,
                  nextBestAction: row.next_best_action,
                  ownerSummary: row.opportunity_summary.ownerSummary ?? null,
                  summary: row.opportunity_summary,
                }
              : null,
        }));
      });
    },
    async listConversationControl(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<ConversationControlView[]> {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const result = await client.query<{
          id: string;
          control_state: ConversationControlState;
          control_updated_at: Date;
          pendency_kind: string | null;
          pendency_reason_code: string | null;
          pendency_quote_request_id: string | null;
          pendency_opened_at: Date | null;
        }>(
          `SELECT conversations.id,
                  conversations.control_state,
                  conversations.control_updated_at,
                  pendency.kind AS pendency_kind,
                  pendency.reason_code AS pendency_reason_code,
                  CASE
                    WHEN pendency.reason_code = 'QUOTE_SEND_UNCERTAIN'
                      AND pendency.dedupe_key LIKE 'quote-send:%'
                    THEN substring(pendency.dedupe_key FROM length('quote-send:') + 1)
                  END AS pendency_quote_request_id,
                  pendency.opened_at AS pendency_opened_at
           FROM conversations
           LEFT JOIN LATERAL (
             SELECT actionable_pendencies.kind, actionable_pendencies.reason_code,
                    actionable_pendencies.dedupe_key, actionable_pendencies.opened_at
             FROM actionable_pendencies
             WHERE actionable_pendencies.tenant_id = conversations.tenant_id
               AND actionable_pendencies.conversation_id = conversations.id
               AND ${OPEN_HANDOFF_PENDENCY_SQL}
             ORDER BY actionable_pendencies.opened_at
             LIMIT 1
           ) AS pendency ON true
           WHERE conversations.tenant_id = $1
           ORDER BY conversations.control_updated_at DESC`,
          [tenantId],
        );
        return result.rows.map((row) => ({
          conversationId: row.id,
          controlState: row.control_state,
          controlUpdatedAt: row.control_updated_at,
          openPendency:
            row.pendency_kind && row.pendency_opened_at
              ? {
                  kind: row.pendency_kind,
                  reasonCode: row.pendency_reason_code,
                  quoteRequestId: row.pendency_quote_request_id,
                  openedAt: row.pendency_opened_at,
                }
              : null,
        }));
      });
    },
    async listActionCenter(authSubject: string, tenantId: string, scope: ActorScope = 'TENANT') {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        // `NONE` means the engine did not propose another structured action for this hot lead.
        const result = await client.query<{
          opportunity_id: string;
          conversation_id: string;
          display_name: string | null;
          whatsapp_user_id: string;
          classification_reason: string;
          next_best_action: string;
          updated_at: Date;
        }>(
          `SELECT opportunities.id AS opportunity_id,
                  opportunities.conversation_id,
                  contacts.display_name,
                  contacts.whatsapp_user_id,
                  opportunities.classification_reason,
                  opportunities.next_best_action,
                  opportunities.updated_at
           FROM opportunities
           JOIN contacts
             ON contacts.tenant_id = opportunities.tenant_id
            AND contacts.id = opportunities.contact_id
           WHERE opportunities.tenant_id = $1
             AND opportunities.temperature = 'QUENTE'
             AND opportunities.proposed_action = 'NONE'
             AND opportunities.result IS NULL
           ORDER BY opportunities.updated_at DESC`,
          [tenantId],
        );
        const items: HotLeadActionItem[] = result.rows.map((row) => ({
          opportunityId: row.opportunity_id,
          conversationId: row.conversation_id,
          contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
          temperature: 'QUENTE',
          classificationReason: row.classification_reason,
          nextBestAction: row.next_best_action,
          updatedAt: row.updated_at,
        }));

        let quoteItems: QuoteRequestView[] = [];
        if (
          await hasPermission(client, { authSubject, tenantId, scope }, [
            'VISUALIZAR_ORCAMENTOS',
            'APROVAR_REJEITAR_ORCAMENTOS',
          ])
        ) {
          const quotes = await client.query<{
            id: string;
            status: QuoteRequestView['status'];
            conversation_id: string;
            opportunity_id: string;
            display_name: string | null;
            whatsapp_user_id: string;
            scope_snapshot: QuoteRequestView['scope'];
            created_at: Date;
          }>(
            `SELECT quote_requests.id, quote_requests.status,
                    quote_requests.conversation_id, quote_requests.opportunity_id,
                    contacts.display_name, contacts.whatsapp_user_id,
                    quote_requests.scope_snapshot, quote_requests.created_at
             FROM quote_requests
             JOIN contacts
               ON contacts.tenant_id = quote_requests.tenant_id
              AND contacts.id = quote_requests.contact_id
             WHERE quote_requests.tenant_id = $1 AND quote_requests.status = 'PENDING'
             ORDER BY quote_requests.created_at`,
            [tenantId],
          );
          quoteItems = quotes.rows.map((row) => ({
            id: row.id,
            status: row.status,
            conversationId: row.conversation_id,
            opportunityId: row.opportunity_id,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            scope: row.scope_snapshot,
            createdAt: row.created_at,
          }));
        }
        let paymentItems: ActionCenterPaymentItem[] = [];
        let confirmedValueCents = 0;
        if (await hasPermission(client, { authSubject, tenantId, scope }, 'APROVAR_PAGAMENTOS')) {
          // Mesmo texto que o card do CRM usa como base: o texto revisado pelo
          // dono em Configurações > Pagamento, ou o padrão aprovado (#462).
          const paymentSettings = await client.query<{ not_identified_message: string }>(
            `SELECT not_identified_message
             FROM tenant_payment_settings
             WHERE tenant_id = $1`,
            [tenantId],
          );
          const notIdentifiedMessage =
            paymentSettings.rows[0]?.not_identified_message ?? DEFAULT_PAYMENT_NOT_IDENTIFIED_TEXT;
          const payments = await client.query<
            ReceiptMediaRow & {
              id: string;
              status: PaymentVerificationView['status'];
              conversation_id: string;
              opportunity_id: string;
              quote_request_id: string | null;
              quote_version: number | null;
              display_name: string | null;
              whatsapp_user_id: string;
              quote_amount_cents: string | null;
              quote_conditions: string | null;
              expected_amount_cents: string | null;
              confirmed_amount_cents: string | null;
              payment_purpose: string;
              source_external_message_id: string;
              receipt_received_at: Date;
              verified_by_auth_subject: string | null;
              verified_at: Date | null;
              decision_note: string | null;
            }
          >(
            `SELECT payment_verifications.id, payment_verifications.status,
                    payment_verifications.conversation_id, payment_verifications.opportunity_id,
                    payment_verifications.quote_request_id, payment_verifications.quote_version,
                    contacts.display_name, contacts.whatsapp_user_id,
                    quote_versions.amount_cents AS quote_amount_cents,
                    quote_versions.conditions AS quote_conditions,
                    payment_verifications.expected_amount_cents,
                    payment_verifications.confirmed_amount_cents,
                    payment_verifications.payment_purpose,
                    payment_verifications.source_external_message_id,
                    payment_verifications.receipt_received_at,
                    payment_verifications.verified_by_auth_subject,
                    payment_verifications.verified_at,
                    payment_verifications.decision_note,
                    ${RECEIPT_MEDIA_COLUMNS}
             FROM payment_verifications
             JOIN contacts
               ON contacts.tenant_id = payment_verifications.tenant_id
              AND contacts.id = payment_verifications.contact_id
             LEFT JOIN quote_versions
               ON quote_versions.tenant_id = payment_verifications.tenant_id
              AND quote_versions.quote_request_id = payment_verifications.quote_request_id
              AND quote_versions.version = payment_verifications.quote_version
             ${receiptMediaJoin('payment_verifications')}
             WHERE payment_verifications.tenant_id = $1
               AND payment_verifications.status = 'PENDING_VERIFICATION'
             ORDER BY payment_verifications.receipt_received_at`,
            [tenantId],
          );
          paymentItems = payments.rows.map((row) => ({
            id: row.id,
            status: row.status,
            conversationId: row.conversation_id,
            opportunityId: row.opportunity_id,
            quoteRequestId: row.quote_request_id ?? '',
            quoteVersion: row.quote_version ?? 0,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            quoteAmountCents: Number(row.quote_amount_cents ?? row.expected_amount_cents ?? 0),
            quoteConditions: row.quote_conditions,
            expectedAmountCents:
              row.expected_amount_cents === null ? null : Number(row.expected_amount_cents),
            confirmedAmountCents:
              row.confirmed_amount_cents === null ? null : Number(row.confirmed_amount_cents),
            paymentPurpose: row.payment_purpose,
            sourceExternalMessageId: row.source_external_message_id,
            receiptReceivedAt: row.receipt_received_at,
            verifiedByAuthSubject: row.verified_by_auth_subject,
            verifiedAt: row.verified_at,
            decisionNote: row.decision_note,
            receipt: receiptMedia(row),
            notIdentifiedMessage,
          }));
          const financial = await client.query<{ total: string }>(
            `SELECT COALESCE(sum(confirmed_amount_cents), 0)::text AS total
             FROM payment_verifications
             WHERE tenant_id = $1 AND status = 'CONFIRMED'`,
            [tenantId],
          );
          confirmedValueCents = Number(financial.rows[0]?.total ?? 0);
        }
        // A caixa de resposta do cartão humano só aparece quando a rota de
        // resposta aceita o item: pergunta sem resposta, bloqueio de
        // conhecimento ou pedido de pessoa (a condição fora da política fica
        // com Aceitar/Recusar), e o membro pode atender (`ASSUMIR_CHAT`).
        // Somente ler nunca muda a autorização que a rota refaz a cada envio.
        const canAnswer = await hasPermission(
          client,
          { authSubject, tenantId, scope },
          'ASSUMIR_CHAT',
        );
        const humanAttention = await client.query<{
          id: string;
          kind: HumanAttentionItem['kind'];
          conversation_id: string | null;
          target_id: string;
          reason_code: string | null;
          dedupe_key: string;
          opened_at: Date;
          request_text: string | null;
          display_name: string | null;
          whatsapp_user_id: string | null;
        }>(
          `SELECT pendency.id, pendency.kind, pendency.conversation_id, pendency.target_id,
                  pendency.reason_code, pendency.dedupe_key, pendency.opened_at, pendency.request_text,
                  contacts.display_name, contacts.whatsapp_user_id
           FROM actionable_pendencies AS pendency
           LEFT JOIN conversations
             ON conversations.tenant_id = pendency.tenant_id
            AND conversations.id = pendency.conversation_id
           LEFT JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           WHERE pendency.tenant_id = $1 AND pendency.status = 'OPEN'
             AND pendency.kind IN ('HUMAN_REQUEST', 'CRITICAL_BLOCK')
           ORDER BY pendency.opened_at`,
          [tenantId],
        );
        const humanItems: HumanAttentionItem[] = humanAttention.rows.map((row) => ({
          id: row.id,
          kind: row.kind,
          conversationId: row.conversation_id,
          targetId: row.target_id,
          reasonCode: row.reason_code,
          quoteRequestId:
            row.reason_code === 'QUOTE_SEND_UNCERTAIN' && row.dedupe_key.startsWith('quote-send:')
              ? row.dedupe_key.slice('quote-send:'.length)
              : null,
          openedAt: row.opened_at,
          contact: row.whatsapp_user_id
            ? { name: row.display_name, whatsappUserId: row.whatsapp_user_id }
            : null,
          requestText: row.request_text,
          answerable:
            canAnswer &&
            ((row.kind === 'CRITICAL_BLOCK' &&
              (row.reason_code === 'KNOWLEDGE_GAP' || row.reason_code === 'KNOWLEDGE_CONFLICT')) ||
              (row.kind === 'HUMAN_REQUEST' && !isPolicyException(row.reason_code))),
        }));
        return {
          quotesAwaitingValue: { count: quoteItems.length, items: quoteItems },
          paymentsAwaitingVerification: { count: paymentItems.length, items: paymentItems },
          humanAttention: { count: humanItems.length, items: humanItems },
          confirmedValueCents,
          hotLeadsWithoutNextStep: { count: items.length, items },
        };
      });
    },
    async getQuoteRequest(
      authSubject: string,
      tenantId: string,
      requestId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (
          !(await hasPermission(client, { authSubject, tenantId, scope }, [
            'VISUALIZAR_ORCAMENTOS',
            'APROVAR_REJEITAR_ORCAMENTOS',
          ]))
        ) {
          return { status: 'forbidden' as const };
        }
        const request = await client.query<{
          id: string;
          status: QuoteRequestView['status'];
          conversation_id: string;
          opportunity_id: string;
          display_name: string | null;
          whatsapp_user_id: string;
          scope_snapshot: QuoteRequestView['scope'];
          created_at: Date;
        }>(
          `SELECT quote_requests.id, quote_requests.status,
                  quote_requests.conversation_id, quote_requests.opportunity_id,
                  contacts.display_name, contacts.whatsapp_user_id,
                  quote_requests.scope_snapshot, quote_requests.created_at
           FROM quote_requests
           JOIN contacts
             ON contacts.tenant_id = quote_requests.tenant_id
            AND contacts.id = quote_requests.contact_id
           WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2`,
          [tenantId, requestId],
        );
        const row = request.rows[0];
        if (!row) return { status: 'not_found' as const };
        const versions = await client.query<{
          version: number;
          value_type: 'ESTIMATE' | 'FINAL';
          amount_cents: string;
          conditions: string | null;
          approved_by_auth_subject: string;
          approved_at: Date;
          send_state: 'SENDING' | 'SENT' | 'UNCERTAIN';
          external_message_id: string | null;
          presented_at: Date | null;
          expires_at: Date | null;
        }>(
          `SELECT version, value_type, amount_cents, conditions, approved_by_auth_subject,
                  approved_at, send_state, external_message_id, presented_at, expires_at
           FROM quote_versions
           WHERE tenant_id = $1 AND quote_request_id = $2
           ORDER BY version`,
          [tenantId, requestId],
        );
        return {
          status: 'ok' as const,
          quote: {
            id: row.id,
            status: row.status,
            conversationId: row.conversation_id,
            opportunityId: row.opportunity_id,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            scope: row.scope_snapshot,
            summary: (row.scope_snapshot as { summary?: string } | null)?.summary ?? null,
            createdAt: row.created_at,
            versions: versions.rows.map((version) => ({
              version: version.version,
              valueType: version.value_type,
              amountCents: Number(version.amount_cents),
              conditions: version.conditions,
              approvedByAuthSubject: version.approved_by_auth_subject,
              approvedAt: version.approved_at,
              sendState: version.send_state,
              externalMessageId: version.external_message_id,
              presentedAt: version.presented_at,
              expiresAt: version.expires_at,
            })),
          },
        };
      });
    },
    async prepareQuoteApproval(
      authSubject: string,
      tenantId: string,
      requestId: string,
      input: QuoteApprovalInput,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (
          !(await hasPermission(
            client,
            { authSubject, tenantId, scope },
            'APROVAR_REJEITAR_ORCAMENTOS',
          ))
        ) {
          return { status: 'forbidden' as const };
        }
        const request = await client.query<{
          status: QuoteRequestView['status'];
          scope_snapshot: { facts?: { key: string; value: string }[]; summary?: string } | null;
          opportunity_summary: OpportunitySummary;
          conversation_id: string;
          control_state: ConversationControlState;
          phone_number_id: string | null;
          whatsapp_user_id: string;
        }>(
          `SELECT quote_requests.status, quote_requests.scope_snapshot,
                  opportunities.summary AS opportunity_summary,
                  quote_requests.conversation_id, conversations.control_state,
                  conversations.phone_number_id, contacts.whatsapp_user_id
           FROM quote_requests
           JOIN opportunities
             ON opportunities.tenant_id = quote_requests.tenant_id
            AND opportunities.id = quote_requests.opportunity_id
           JOIN conversations
             ON conversations.tenant_id = quote_requests.tenant_id
            AND conversations.id = quote_requests.conversation_id
           JOIN contacts
             ON contacts.tenant_id = quote_requests.tenant_id
            AND contacts.id = quote_requests.contact_id
           WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2
           FOR UPDATE OF quote_requests`,
          [tenantId, requestId],
        );
        const row = request.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.status !== 'PENDING') return { status: 'conflict' as const };
        // Fatos novos no resumo da oportunidade não invalidam um pedido ainda
        // PENDENTE: ainda não existe valor autorizado a revalidar. O dono é a
        // autoridade e aprova o pedido pelo próprio resumo dele ("PGR ·
        // quantidade 1"). O escopo é atualizado para o resumo corrente para que
        // a checagem do orçamento SENT compare com o escopo aprovado. Quando o
        // que foi orçado mudou (item, quantidade ou outro fato do pedido), o
        // valor do dono não vale para o escopo novo: o pedido pede revalidação.
        if (quoteScopeChanged(row.scope_snapshot, row.opportunity_summary)) {
          await client.query(
            `UPDATE quote_requests
             SET status = 'REVALIDATION_REQUIRED', updated_at = now()
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, requestId],
          );
          await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
          await closeActionablePendencies(client, {
            tenantId,
            status: 'REPLACED',
            kind: 'QUOTE_REQUEST',
            targetId: requestId,
          });
          return { status: 'stale' as const };
        }
        const requestSummary = row.scope_snapshot?.summary;
        const approvedScope = {
          ...quoteScopeSnapshot(row.opportunity_summary),
          ...(typeof requestSummary === 'string' ? { summary: requestSummary } : {}),
        };
        if (!row.phone_number_id) {
          return { status: 'conflict' as const };
        }
        const versionNumber = await client.query<{ next_version: number }>(
          `SELECT COALESCE(max(version), 0) + 1 AS next_version
           FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2`,
          [tenantId, requestId],
        );
        const version = Number(versionNumber.rows[0]?.next_version ?? 1);
        await client.query(
          `INSERT INTO quote_versions (
             tenant_id, quote_request_id, version, value_type, amount_cents,
             conditions, approved_by_auth_subject
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            tenantId,
            requestId,
            version,
            input.valueType,
            input.amountCents,
            input.conditions,
            authSubject,
          ],
        );
        await client.query(
          `UPDATE quote_requests
           SET status = 'APPROVED', scope_snapshot = $3::jsonb,
               scope_fingerprint = $4, updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [
            tenantId,
            requestId,
            JSON.stringify(approvedScope),
            quoteScopeFingerprint(row.opportunity_summary),
          ],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        // Aprovar o orçamento resolve a Pendência sem iniciar o silêncio de 15
        // minutos que closeActionablePendencies aplicaria a uma ação humana
        // (#461): o dono respondeu o valor e a IA segue a venda na hora. Se a
        // conversa já estava em HUMAN_ACTIVE por uma mensagem humana ou um
        // Assumir conversa, esse estado é preservado intacto.
        await client.query(
          `UPDATE actionable_pendencies
           SET status = 'RESOLVED', closed_at = now(), next_notification_at = now(),
               updated_at = now()
           WHERE tenant_id = $1 AND status = 'OPEN'
             AND kind = 'QUOTE_REQUEST' AND target_id = $2`,
          [tenantId, requestId],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'QUOTE_APPROVED', 'QUOTE_REQUEST', $3, $4)`,
          [tenantId, authSubject, requestId, correlationId],
        );
        return {
          status: 'ok' as const,
          version,
          conversationId: row.conversation_id,
          phoneNumberId: row.phone_number_id,
          to: row.whatsapp_user_id,
          requestSummary: typeof requestSummary === 'string' ? requestSummary : null,
          ...input,
        };
      });
    },
    async completeQuoteSend(
      authSubject: string,
      tenantId: string,
      requestId: string,
      version: number,
      externalMessageId: string,
      body: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        // Sem trava no autor da aprovação, pelo mesmo motivo de
        // `markQuoteSendUncertain`: a preparação do envio já autorizou o ator.
        const prepared = await client.query<{ conversation_id: string }>(
          `SELECT quote_requests.conversation_id
           FROM quote_requests
           JOIN quote_versions
             ON quote_versions.tenant_id = quote_requests.tenant_id
            AND quote_versions.quote_request_id = quote_requests.id
           WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2
             AND quote_requests.status = 'APPROVED'
             AND quote_versions.version = $3
             AND quote_versions.send_state = 'SENDING'
           FOR UPDATE OF quote_requests, quote_versions`,
          [tenantId, requestId, version],
        );
        const row = prepared.rows[0];
        if (!row) return false;
        await client.query(
          `INSERT INTO messages (
             tenant_id, conversation_id, external_message_id, direction,
             message_type, text_body, sent_at
           ) VALUES ($1, $2, $3, 'OUTBOUND', 'text', $4, now())
           ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
          [tenantId, row.conversation_id, externalMessageId, body],
        );
        await client.query(
          `UPDATE quote_versions
           SET send_state = 'SENT', external_message_id = $4,
               presented_at = now(), expires_at = now() + interval '7 days'
           WHERE tenant_id = $1 AND quote_request_id = $2 AND version = $3`,
          [tenantId, requestId, version, externalMessageId],
        );
        await client.query(
          `UPDATE quote_requests SET status = 'SENT', updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, requestId],
        );
        // O envio move a Etapa do contato. A autorização do ator foi conferida
        // em prepareQuoteApproval; a RLS de contatos só permite mudar a Etapa
        // pelo worker, então o UPDATE usa o principal de worker e volta ao ator.
        await client.query(`SELECT set_config('app.worker', 'sales', true)`);
        await client.query(
          `UPDATE contacts
           SET stage = 'Orçamento enviado', updated_at = now()
           WHERE tenant_id = $1
             AND id = (
               SELECT contact_id FROM quote_requests WHERE tenant_id = $1 AND id = $2
             )`,
          [tenantId, requestId],
        );
        await client.query(`SELECT set_config('app.worker', '', true)`);
        // O envio do orçamento não inicia o silêncio de 15 minutos: o dono
        // respondeu o assunto em espera e a IA segue a venda na hora (#461). Se
        // a conversa já estava em HUMAN_ACTIVE por uma mensagem humana ou um
        // Assumir conversa, esse estado é preservado intacto.
        // Um reenvio que deu certo encerra o envio incerto da mesma solicitação
        // na mesma transação, sem janela de silêncio: a pendência sai e o valor
        // fica repetível pela IA (`approved_quote` exige versão `SENT`).
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await client.query(
          `UPDATE actionable_pendencies
           SET status = 'RESOLVED', closed_at = now(), next_notification_at = now(),
               updated_at = now()
           WHERE tenant_id = $1 AND status = 'OPEN'
             AND kind = 'CRITICAL_BLOCK' AND reason_code = 'QUOTE_SEND_UNCERTAIN'
             AND dedupe_key = $2`,
          [tenantId, `quote-send:${requestId}`],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'QUOTE_SENT', 'QUOTE_REQUEST', $3, $4)`,
          [tenantId, authSubject, requestId, correlationId],
        );
        return true;
      });
    },
    async markQuoteSendUncertain(
      authSubject: string,
      tenantId: string,
      requestId: string,
      version: number,
      scope: ActorScope = 'TENANT',
    ) {
      // Sem trava no autor da aprovação: quem prepara o envio (aprovação ou
      // reenvio do envio incerto) já conferiu `APROVAR_REJEITAR_ORCAMENTOS`
      // para o ator da transação, e outro membro com a permissão pode
      // reenviar a mesma versão aprovada.
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const updated = await client.query<{
          conversation_id: string;
          status: QuoteRequestView['status'];
        }>(
          `UPDATE quote_versions AS versions
           SET send_state = 'UNCERTAIN'
           FROM quote_requests AS requests
           WHERE versions.tenant_id = $1
             AND versions.quote_request_id = $2
             AND versions.version = $3
             AND versions.send_state = 'SENDING'
             AND requests.tenant_id = versions.tenant_id
             AND requests.id = versions.quote_request_id
           RETURNING requests.conversation_id, requests.status`,
          [tenantId, requestId, version],
        );
        const conversationId = updated.rows[0]?.conversation_id;
        if (!conversationId) return;
        // Se o escopo mudou durante o envio e o pedido já saiu de APPROVED, a
        // versão fica UNCERTAIN como histórico, mas a pendência já encerrada
        // pela revalidação não reabre: reabrir permitiria reenviar o preço antigo.
        if (updated.rows[0]?.status !== 'APPROVED') return;
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        await ensureActionablePendency(client, {
          tenantId,
          kind: 'CRITICAL_BLOCK',
          dedupeKey: `quote-send:${requestId}`,
          targetType: 'CONVERSATION',
          targetId: conversationId,
          conversationId,
          requiredPermission: 'ASSUMIR_CHAT',
          reasonCode: 'QUOTE_SEND_UNCERTAIN',
        });
      });
    },
    /**
     * "Chegou para o cliente": o dono confere que o orçamento de envio incerto
     * chegou e apresenta a versão aprovada sem reenviar preço nenhum. Só age
     * com o pedido ainda `APPROVED`, a versão mais recente `UNCERTAIN` e a Pendência
     * `QUOTE_SEND_UNCERTAIN` aberta; os locks serializam o clique duplo.
     * Nenhuma mensagem é inventada: não há linha em `messages` nem envio pelo
     * WhatsApp, e a auditoria carrega o fato.
     */
    async resolveQuoteSendArrived(
      authSubject: string,
      tenantId: string,
      requestId: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (
          !(await hasPermission(
            client,
            { authSubject, tenantId, scope },
            'APROVAR_REJEITAR_ORCAMENTOS',
          ))
        ) {
          return { status: 'forbidden' as const };
        }
        const request = await client.query<{ status: QuoteRequestView['status'] }>(
          `SELECT status FROM quote_requests
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [tenantId, requestId],
        );
        if (!request.rows[0]) return { status: 'not_found' as const };
        // Só o pedido ainda APPROVED pode apresentar a versão incerta: se o
        // escopo mudou e o pedido saiu para revalidação, o valor antigo não
        // vira alvo de pagamento.
        if (request.rows[0].status !== 'APPROVED') return { status: 'conflict' as const };
        const latest = await client.query<{
          version: number;
          send_state: 'SENDING' | 'SENT' | 'UNCERTAIN';
        }>(
          `SELECT version, send_state
           FROM quote_versions
           WHERE tenant_id = $1 AND quote_request_id = $2
           ORDER BY version DESC
           LIMIT 1
           FOR UPDATE`,
          [tenantId, requestId],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        const pendency = await client.query<{ id: string }>(
          `SELECT id FROM actionable_pendencies
           WHERE tenant_id = $1 AND status = 'OPEN'
             AND kind = 'CRITICAL_BLOCK' AND reason_code = 'QUOTE_SEND_UNCERTAIN'
             AND dedupe_key = $2
           FOR UPDATE`,
          [tenantId, `quote-send:${requestId}`],
        );
        const versionRow = latest.rows[0];
        const pendencyRow = pendency.rows[0];
        if (!versionRow || versionRow.send_state !== 'UNCERTAIN' || !pendencyRow) {
          return { status: 'conflict' as const };
        }
        await client.query(
          `UPDATE quote_versions
           SET send_state = 'SENT', presented_at = now(),
               expires_at = now() + interval '7 days'
           WHERE tenant_id = $1 AND quote_request_id = $2 AND version = $3`,
          [tenantId, requestId, versionRow.version],
        );
        await client.query(
          `UPDATE quote_requests SET status = 'SENT', updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, requestId],
        );
        // A Etapa anda como em `completeQuoteSend`: a RLS de contatos só
        // permite mudar a Etapa pelo worker.
        await client.query(`SELECT set_config('app.worker', 'sales', true)`);
        await client.query(
          `UPDATE contacts
           SET stage = 'Orçamento enviado', updated_at = now()
           WHERE tenant_id = $1
             AND id = (
               SELECT contact_id FROM quote_requests WHERE tenant_id = $1 AND id = $2
             )`,
          [tenantId, requestId],
        );
        await client.query(`SELECT set_config('app.worker', '', true)`);
        // Sem janela de silêncio: confirmar o envio é o desfecho do assunto em
        // espera, e a IA volta a poder repetir o valor aprovado na hora.
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await client.query(
          `UPDATE actionable_pendencies
           SET status = 'RESOLVED', closed_at = now(), next_notification_at = now(),
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, pendencyRow.id],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'QUOTE_SEND_CONFIRMED_ARRIVED', 'QUOTE_REQUEST', $3, $4)`,
          [tenantId, authSubject, requestId, correlationId],
        );
        return { status: 'ok' as const, version: versionRow.version };
      });
    },
    /**
     * "Não chegou, reenviar": rearma a MESMA versão aprovada (mesmo valor e
     * condições) de `UNCERTAIN` para `SENDING`, uma única vez, só com o pedido
     * ainda `APPROVED` e a Pendência `QUOTE_SEND_UNCERTAIN` aberta. O envio em si é do outbound;
     * sucesso fecha a Pendência em `completeQuoteSend` e falha volta a
     * `UNCERTAIN` em `markQuoteSendUncertain`, sem duplicar a Pendência.
     */
    async prepareQuoteSendResend(
      authSubject: string,
      tenantId: string,
      requestId: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (
          !(await hasPermission(
            client,
            { authSubject, tenantId, scope },
            'APROVAR_REJEITAR_ORCAMENTOS',
          ))
        ) {
          return { status: 'forbidden' as const };
        }
        const request = await client.query<{
          status: QuoteRequestView['status'];
          conversation_id: string;
          phone_number_id: string | null;
          whatsapp_user_id: string;
          request_summary: string | null;
        }>(
          `SELECT quote_requests.status, quote_requests.conversation_id, conversations.phone_number_id,
                  contacts.whatsapp_user_id,
                  quote_requests.scope_snapshot->>'summary' AS request_summary
           FROM quote_requests
           JOIN conversations
             ON conversations.tenant_id = quote_requests.tenant_id
            AND conversations.id = quote_requests.conversation_id
           JOIN contacts
             ON contacts.tenant_id = quote_requests.tenant_id
            AND contacts.id = quote_requests.contact_id
           WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2
           FOR UPDATE OF quote_requests`,
          [tenantId, requestId],
        );
        const requestRow = request.rows[0];
        if (!requestRow) return { status: 'not_found' as const };
        const latest = await client.query<{
          version: number;
          value_type: QuoteApprovalInput['valueType'];
          amount_cents: string;
          conditions: string | null;
          send_state: 'SENDING' | 'SENT' | 'UNCERTAIN';
        }>(
          `SELECT version, value_type, amount_cents, conditions, send_state
           FROM quote_versions
           WHERE tenant_id = $1 AND quote_request_id = $2
           ORDER BY version DESC
           LIMIT 1
           FOR UPDATE`,
          [tenantId, requestId],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        const pendency = await client.query<{ id: string }>(
          `SELECT id FROM actionable_pendencies
           WHERE tenant_id = $1 AND status = 'OPEN'
             AND kind = 'CRITICAL_BLOCK' AND reason_code = 'QUOTE_SEND_UNCERTAIN'
             AND dedupe_key = $2
           FOR UPDATE`,
          [tenantId, `quote-send:${requestId}`],
        );
        const versionRow = latest.rows[0];
        // Só o pedido ainda APPROVED pode reenviar: se o escopo mudou e o
        // pedido saiu para revalidação, o preço antigo nunca sai de novo.
        if (
          requestRow.status !== 'APPROVED' ||
          !versionRow ||
          versionRow.send_state !== 'UNCERTAIN' ||
          !pendency.rows[0] ||
          !requestRow.phone_number_id
        ) {
          return { status: 'conflict' as const };
        }
        await client.query(
          `UPDATE quote_versions
           SET send_state = 'SENDING', external_message_id = NULL,
               presented_at = NULL, expires_at = NULL
           WHERE tenant_id = $1 AND quote_request_id = $2 AND version = $3`,
          [tenantId, requestId, versionRow.version],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'QUOTE_SEND_RESEND_REQUESTED', 'QUOTE_REQUEST', $3, $4)`,
          [tenantId, authSubject, requestId, correlationId],
        );
        return {
          status: 'ok' as const,
          version: versionRow.version,
          conversationId: requestRow.conversation_id,
          phoneNumberId: requestRow.phone_number_id,
          to: requestRow.whatsapp_user_id,
          requestSummary: requestRow.request_summary,
          valueType: versionRow.value_type,
          amountCents: Number(versionRow.amount_cents),
          conditions: versionRow.conditions,
        };
      });
    },

    async getPaymentVerification(
      authSubject: string,
      tenantId: string,
      verificationId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (
          !(await hasPermission(client, { authSubject, tenantId, scope }, 'APROVAR_PAGAMENTOS'))
        ) {
          return { status: 'forbidden' as const };
        }
        const result = await client.query<{
          id: string;
          status: PaymentVerificationView['status'];
          conversation_id: string;
          opportunity_id: string;
          quote_request_id: string | null;
          quote_version: number | null;
          display_name: string | null;
          whatsapp_user_id: string;
          quote_amount_cents: string | null;
          quote_conditions: string | null;
          expected_amount_cents: string | null;
          confirmed_amount_cents: string | null;
          payment_purpose: string;
          source_external_message_id: string;
          receipt_received_at: Date;
          verified_by_auth_subject: string | null;
          verified_at: Date | null;
          decision_note: string | null;
        }>(
          `SELECT payment_verifications.id, payment_verifications.status,
                  payment_verifications.conversation_id, payment_verifications.opportunity_id,
                  payment_verifications.quote_request_id, payment_verifications.quote_version,
                  contacts.display_name, contacts.whatsapp_user_id,
                  quote_versions.amount_cents AS quote_amount_cents,
                  quote_versions.conditions AS quote_conditions,
                  payment_verifications.expected_amount_cents,
                  payment_verifications.confirmed_amount_cents,
                  payment_verifications.payment_purpose,
                  payment_verifications.source_external_message_id,
                  payment_verifications.receipt_received_at,
                  payment_verifications.verified_by_auth_subject,
                  payment_verifications.verified_at,
                  payment_verifications.decision_note
           FROM payment_verifications
           JOIN contacts
             ON contacts.tenant_id = payment_verifications.tenant_id
            AND contacts.id = payment_verifications.contact_id
           LEFT JOIN quote_versions
             ON quote_versions.tenant_id = payment_verifications.tenant_id
            AND quote_versions.quote_request_id = payment_verifications.quote_request_id
            AND quote_versions.version = payment_verifications.quote_version
           WHERE payment_verifications.tenant_id = $1 AND payment_verifications.id = $2`,
          [tenantId, verificationId],
        );
        const row = result.rows[0];
        if (!row) return { status: 'not_found' as const };
        return {
          status: 'ok' as const,
          verification: {
            id: row.id,
            status: row.status,
            conversationId: row.conversation_id,
            opportunityId: row.opportunity_id,
            quoteRequestId: row.quote_request_id ?? '',
            quoteVersion: row.quote_version ?? 0,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            quoteAmountCents: Number(row.quote_amount_cents ?? row.expected_amount_cents ?? 0),
            quoteConditions: row.quote_conditions,
            expectedAmountCents:
              row.expected_amount_cents === null ? null : Number(row.expected_amount_cents),
            confirmedAmountCents:
              row.confirmed_amount_cents === null ? null : Number(row.confirmed_amount_cents),
            paymentPurpose: row.payment_purpose,
            sourceExternalMessageId: row.source_external_message_id,
            receiptReceivedAt: row.receipt_received_at,
            verifiedByAuthSubject: row.verified_by_auth_subject,
            verifiedAt: row.verified_at,
            decisionNote: row.decision_note,
          } satisfies PaymentVerificationView,
        };
      });
    },
    async decidePaymentVerification(
      authSubject: string,
      tenantId: string,
      verificationId: string,
      input: PaymentDecisionInput,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (
          !(await hasPermission(client, { authSubject, tenantId, scope }, 'APROVAR_PAGAMENTOS'))
        ) {
          return { status: 'forbidden' as const };
        }
        const verification = await client.query<{
          status: PaymentVerificationView['status'];
          opportunity_id: string;
          opportunity_result: 'WON' | 'LOST' | null;
          contact_id: string;
          conversation_id: string;
          quote_request_id: string | null;
          calendar_reservation_id: string | null;
          expected_amount_cents: string | null;
        }>(
          `SELECT payment_verifications.status, payment_verifications.opportunity_id,
                  opportunities.result AS opportunity_result,
                  payment_verifications.contact_id, payment_verifications.conversation_id,
                  payment_verifications.quote_request_id,
                  payment_verifications.calendar_reservation_id,
                  payment_verifications.expected_amount_cents::text AS expected_amount_cents
           FROM payment_verifications
           JOIN opportunities
             ON opportunities.tenant_id = payment_verifications.tenant_id
            AND opportunities.id = payment_verifications.opportunity_id
           JOIN conversations
             ON conversations.tenant_id = payment_verifications.tenant_id
            AND conversations.id = payment_verifications.conversation_id
           WHERE payment_verifications.tenant_id = $1 AND payment_verifications.id = $2
           FOR UPDATE OF payment_verifications, opportunities, conversations`,
          [tenantId, verificationId],
        );
        const row = verification.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.status !== 'PENDING_VERIFICATION') {
          if (row.status !== input.result) return { status: 'conflict' as const };
          const reservation =
            row.status === 'CONFIRMED'
              ? await markReservationForConfirmedPayment(client, tenantId, row.conversation_id)
              : null;
          return {
            status: 'ok' as const,
            result: row.status,
            idempotent: true,
            ...(reservation ? { reservation } : {}),
          };
        }

        if (input.result !== 'CONFIRMED') {
          await client.query(
            `UPDATE payment_verifications
             SET status = $3, confirmed_amount_cents = NULL,
                 verified_by_auth_subject = $4, verified_at = now(),
                 decision_note = $5, updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING_VERIFICATION'`,
            [tenantId, verificationId, input.result, authSubject, input.note],
          );
          await client.query(
            `INSERT INTO audit_events (
               tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
             ) VALUES ($1, $2, $3, 'PAYMENT_VERIFICATION', $4, $5)`,
            [
              tenantId,
              authSubject,
              input.result === 'AMOUNT_MISMATCH' ? 'PAYMENT_AMOUNT_MISMATCH' : 'PAYMENT_NOT_FOUND',
              verificationId,
              correlationId,
            ],
          );
          await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
          await closeActionablePendencies(client, {
            tenantId,
            status: 'RESOLVED',
            kind: 'PAYMENT_VERIFICATION',
            targetId: verificationId,
            startHumanWindow: false,
          });
          return { status: 'ok' as const, result: input.result, idempotent: false };
        }

        if (row.opportunity_result === 'LOST') return { status: 'conflict' as const };
        if (row.opportunity_result === 'WON') {
          await client.query(
            `UPDATE payment_verifications
             SET status = 'CANCELLED', verified_by_auth_subject = $3, verified_at = now(),
                 decision_note = 'Opportunity already closed as WON', updated_at = now()
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, verificationId, authSubject],
          );
          return { status: 'conflict' as const };
        }
        if (!input.amountCents) return { status: 'invalid' as const };
        const sending = await client.query(
          `SELECT 1 FROM conversation_jobs
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state = 'SENDING'
           LIMIT 1`,
          [tenantId, row.conversation_id],
        );
        if (sending.rowCount) return { status: 'busy' as const };

        await client.query(
          `UPDATE payment_verifications
           SET status = 'CONFIRMED', confirmed_amount_cents = $3,
               verified_by_auth_subject = $4, verified_at = now(),
               decision_note = $5, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING_VERIFICATION'`,
          [tenantId, verificationId, input.amountCents, authSubject, input.note],
        );
        // A reserva da agenda é confirmada na mesma transação do pagamento: se
        // o commit acontece, a vaga já está protegida da expiração (#442).
        const reservation = await markReservationForConfirmedPayment(
          client,
          tenantId,
          row.conversation_id,
        );
        await client.query(
          `UPDATE opportunities
           SET result = 'WON', commercial_stage = 'WON', won_at = now(),
               won_by_auth_subject = $3, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND result IS NULL`,
          [tenantId, row.opportunity_id, authSubject],
        );
        await client.query(
          `UPDATE contacts SET relationship = 'CUSTOMER', stage = 'Comprou', updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, row.contact_id],
        );
        // Confirmar o pagamento é uma ação do assunto "comprovante": fecha só
        // essa Pendência e não cala a IA. Os outros assuntos abertos continuam
        // com o dono e a próxima mensagem do cliente recebe um turno normal
        // (jornada real de 02/12/2026, achado B).
        //
        // A mensagem que ainda não foi respondida continua devida. Em vez de
        // marcar a geração como processada (o que descartava a pergunta do
        // cliente e anulava o claim em voo), só libera a reivindicação e apaga
        // a decisão antiga: o job é reivindicado de novo e o turno é
        // reconstruído depois da confirmação, já enxergando `Comprou` e a
        // reserva confirmada (G3 da jornada real de 02/12/2026).
        //
        // A política de conversation_jobs é do worker comercial; troca o
        // principal e restaura em seguida, como markReservationForConfirmedPayment.
        const previousPrincipal = await client.query<{
          worker: string | null;
          tenant: string | null;
        }>(
          `SELECT current_setting('app.worker', true) AS worker,
                  current_setting('app.tenant_id', true) AS tenant`,
        );
        const previousWorker = previousPrincipal.rows[0]?.worker ?? '';
        const previousTenant = previousPrincipal.rows[0]?.tenant ?? '';
        await client.query(
          `SELECT set_config('app.worker', 'sales', true), set_config('app.tenant_id', $1, true)`,
          [tenantId],
        );
        try {
          await client.query(
            `UPDATE conversation_jobs
             SET processing_generation = NULL, claim_token = NULL, lease_until = NULL,
                 decision = NULL, decision_generation = NULL,
                 last_error = 'Payment confirmed: pending sales turn will be rebuilt',
                 updated_at = now()
             WHERE tenant_id = $1 AND conversation_id = $2
               AND processed_generation < generation AND send_state <> 'SENDING'`,
            [tenantId, row.conversation_id],
          );
        } finally {
          // Se a transação já abortou, restaurar o principal também falha; o
          // erro original é que precisa chegar à decisão de pagamento.
          await client
            .query(
              `SELECT set_config('app.worker', $1, true), set_config('app.tenant_id', $2, true)`,
              [previousWorker, previousTenant],
            )
            .catch(() => undefined);
        }
        // Um pagamento pago fecha as outras verificações abertas do MESMO
        // pagamento: mesmo contato e a mesma reserva ou o mesmo orçamento
        // (jornada real de 11/12/2026, release r12). Sem isso o painel mantinha
        // uma Pendência cujos botões só mandariam mensagem errada ou duplicada
        // ao cliente.
        //
        // Só a reserva ou o orçamento identificam o pagamento. Nunca o valor
        // nem a conversa sozinhos: dois clientes que pagam R$ 150,00 são dois
        // pagamentos, e duas reservas do mesmo contato também. Confirmar um não
        // pode cancelar o comprovante do outro (revisão de 11/12/2026).
        const superseded = await client.query<{ id: string }>(
          `UPDATE payment_verifications
           SET status = 'CANCELLED', updated_at = now(),
               decision_note = 'Superseded by confirmed payment verification'
           WHERE tenant_id = $1 AND id <> $2
             AND status = 'PENDING_VERIFICATION'
             AND contact_id = $3
             AND (
               ($4::uuid IS NOT NULL AND calendar_reservation_id = $4)
               OR ($5::uuid IS NOT NULL AND quote_request_id = $5)
             )
           RETURNING id`,
          [
            tenantId,
            verificationId,
            row.contact_id,
            row.calendar_reservation_id,
            row.quote_request_id,
          ],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'PAYMENT_CONFIRMED', 'PAYMENT_VERIFICATION', $3, $4)`,
          [tenantId, authSubject, verificationId, correlationId],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        // A verificação irmã fecha como resolvida e sem mensagem ao cliente:
        // o pagamento confirmado já respondeu aquele assunto.
        for (const supersededId of superseded.rows.map((item) => item.id)) {
          await closeActionablePendencies(client, {
            tenantId,
            status: 'RESOLVED',
            kind: 'PAYMENT_VERIFICATION',
            targetId: supersededId,
            startHumanWindow: false,
          });
        }
        await closeActionablePendencies(client, {
          tenantId,
          status: 'RESOLVED',
          kind: 'PAYMENT_VERIFICATION',
          targetId: verificationId,
          startHumanWindow: false,
        });
        return {
          status: 'ok' as const,
          result: 'CONFIRMED' as const,
          idempotent: false,
          reservation,
        };
      });
    },

    async getConversation(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const conversation = await client.query<{
          id: string;
          control_state: ConversationControlState;
          human_owner_auth_subject: string | null;
          display_name: string | null;
          whatsapp_user_id: string;
        }>(
          `SELECT conversations.id, conversations.control_state,
                  conversations.human_owner_auth_subject,
                  contacts.display_name, contacts.whatsapp_user_id
           FROM conversations
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
          [tenantId, conversationId],
        );
        const row = conversation.rows[0];
        if (!row) return null;
        const page = await readConversationMessagePage(client, tenantId, conversationId);

        return {
          id: row.id,
          controlState: row.control_state,
          humanOwnerAuthSubject: row.human_owner_auth_subject,
          contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
          messages: page.messages,
          messagePage: { nextCursor: page.nextCursor },
        };
      });
    },
    async getConversationMessages(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      before: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const visible = await client.query(
          'SELECT 1 FROM conversations WHERE tenant_id=$1 AND id=$2',
          [tenantId, conversationId],
        );
        if (!visible.rowCount) return null;
        return readConversationMessagePage(client, tenantId, conversationId, before);
      });
    },
    async getConversationMedia(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      mediaId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const result = await client.query<{
          id: string;
          kind: MediaContextItem['kind'];
          mime_type: string | null;
          filename: string | null;
          storage_key: string;
        }>(
          `SELECT media.id, media.kind, media.mime_type, media.filename, media.storage_key
           FROM message_media AS media
           JOIN messages
             ON messages.tenant_id = media.tenant_id
            AND messages.id = media.message_id
           WHERE media.tenant_id = $1
             AND messages.conversation_id = $2
             AND media.id = $3
             AND media.storage_status = 'STORED'
             AND media.raw_delete_requested_at IS NULL
             AND media.content_expired_at IS NULL
             AND messages.content_expired_at IS NULL`,
          [tenantId, conversationId, mediaId],
        );
        const row = result.rows[0];
        return row
          ? {
              id: row.id,
              kind: row.kind,
              mimeType: row.mime_type,
              filename: row.filename,
              storageKey: row.storage_key,
            }
          : null;
      });
    },
    async takeoverConversation(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (!(await hasPermission(client, { authSubject, tenantId, scope }, 'ASSUMIR_CHAT'))) {
          return { status: 'forbidden' as const };
        }

        const conversation = await client.query<{
          control_state: ConversationControlState;
          human_owner_auth_subject: string | null;
        }>(
          `SELECT control_state, human_owner_auth_subject
           FROM conversations
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [tenantId, conversationId],
        );
        const row = conversation.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.control_state === 'HUMAN_ACTIVE') {
          if (row.human_owner_auth_subject === authSubject) {
            return { status: 'ok' as const, controlState: 'HUMAN_ACTIVE' as const };
          }
          if (row.human_owner_auth_subject === null) {
            await takeoverHandoff(client, {
              tenantId,
              conversationId,
              ownerAuthSubject: authSubject,
            });
            await client.query(
              `INSERT INTO audit_events (
                 tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
               ) VALUES ($1, $2, 'CONVERSATION_TAKEOVER', 'CONVERSATION', $3, $4)`,
              [tenantId, authSubject, conversationId, correlationId],
            );
            await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
            await closeActionablePendencies(client, {
              tenantId,
              status: 'ASSUMED',
              conversationId,
              startHumanWindow: true,
            });
            return { status: 'ok' as const, controlState: 'HUMAN_ACTIVE' as const };
          }
          return { status: 'conflict' as const };
        }

        await client.query(`SELECT set_config('app.worker', 'sales', true)`);
        const sending = await client.query(
          `SELECT 1 FROM conversation_jobs
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state = 'SENDING'
           UNION ALL
           SELECT 1
           FROM quote_requests
           JOIN quote_versions
             ON quote_versions.tenant_id = quote_requests.tenant_id
            AND quote_versions.quote_request_id = quote_requests.id
           WHERE quote_requests.tenant_id = $1
             AND quote_requests.conversation_id = $2
             AND quote_versions.send_state = 'SENDING'
           LIMIT 1`,
          [tenantId, conversationId],
        );
        if (sending.rowCount) return { status: 'conflict' as const };

        await takeoverHandoff(client, {
          tenantId,
          conversationId,
          ownerAuthSubject: authSubject,
        });
        await client.query(
          `UPDATE conversation_jobs
           SET processed_generation = GREATEST(processed_generation, generation),
               processing_generation = NULL, claim_token = NULL, lease_until = NULL,
               last_error = 'Conversation taken over by human', updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state <> 'SENDING'`,
          [tenantId, conversationId],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'CONVERSATION_TAKEOVER', 'CONVERSATION', $3, $4)`,
          [tenantId, authSubject, conversationId, correlationId],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await closeActionablePendencies(client, {
          tenantId,
          status: 'ASSUMED',
          conversationId,
          startHumanWindow: true,
        });
        return { status: 'ok' as const, controlState: 'HUMAN_ACTIVE' as const };
      });
    },
    /**
     * O dono devolve a conversa para a IA pelo painel: fecha o pedido de humano
     * que a devolução já responde e os bloqueios da própria IA naquela conversa
     * — lacuna ou conflito de conhecimento, decisão rejeitada, retry bloqueado —
     * e a IA volta na hora, respondendo a última mensagem do cliente que ficou
     * sem resposta.
     *
     * Numa conversa já `AI_ACTIVE`, a devolução não muda o controle: encerra os
     * mesmos bloqueios da própria IA e, se o cliente falou por último, enfileira
     * o turno para responder agora. Sem bloqueio aberto, continua um no-op.
     *
     * O turno só é enfileirado quando a última mensagem do cliente tem menos de
     * 24 horas: fora da janela de atendimento do WhatsApp a Meta recusa
     * mensagem livre (código 131047, "re-engagement message") e reativação
     * outbound está fora do MVP. Sem resposta, `replyQueued` vem `false` e o
     * painel explica que a IA espera o cliente escrever de novo.
     *
     * Orçamento, pagamento e condição fora da política abertos continuam com as
     * próprias ações e permanecem abertos; eles não impedem a volta da IA
     * (achado G da jornada real de 02/12/2026). Só o envio incerto de um
     * orçamento bloqueia a devolução, porque alguém precisa conferir se a
     * mensagem chegou ao cliente.
     */
    async returnConversationToAi(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (!(await hasPermission(client, { authSubject, tenantId, scope }, 'ASSUMIR_CHAT'))) {
          return { status: 'forbidden' as const };
        }
        const conversation = await client.query<{
          control_state: ConversationControlState;
          phone_number_id: string | null;
          latest_external_message_id: string | null;
          latest_inbound_within_window: boolean | null;
          latest_message_direction: 'INBOUND' | 'OUTBOUND' | null;
          latest_message_external_id: string | null;
        }>(
          `SELECT conversations.control_state, conversations.phone_number_id,
                  latest_inbound.external_message_id AS latest_external_message_id,
                  -- Janela de atendimento do WhatsApp: 24 horas desde a última
                  -- mensagem do cliente. O relógio é o do banco.
                  latest_inbound.received_at > now() - interval '24 hours'
                    AS latest_inbound_within_window,
                  latest_message.direction AS latest_message_direction,
                  latest_message.external_message_id AS latest_message_external_id
           FROM conversations
           LEFT JOIN LATERAL (
             SELECT messages.external_message_id, messages.received_at
             FROM messages
             WHERE messages.tenant_id = conversations.tenant_id
               AND messages.conversation_id = conversations.id
               AND messages.direction = 'INBOUND'
               AND messages.received_at > conversations.control_updated_at
             ORDER BY messages.received_at DESC
             LIMIT 1
           ) AS latest_inbound ON true
           -- A última mensagem da conversa decide se "Devolver para a IA" tem
           -- algo para responder: só um INBOUND sem OUTBOUND depois.
           LEFT JOIN LATERAL (
             SELECT messages.direction, messages.external_message_id
             FROM messages
             WHERE messages.tenant_id = conversations.tenant_id
               AND messages.conversation_id = conversations.id
             ORDER BY messages.sent_at DESC, messages.received_at DESC, messages.id DESC
             LIMIT 1
           ) AS latest_message ON true
           WHERE conversations.tenant_id = $1 AND conversations.id = $2
           FOR UPDATE OF conversations`,
          [tenantId, conversationId],
        );
        const row = conversation.rows[0];
        if (!row) return { status: 'not_found' as const };

        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        // Só o envio incerto de um orçamento bloqueia a devolução: a versão fica
        // `UNCERTAIN` e só uma pessoa confere se a mensagem chegou ao cliente.
        // Orçamento e pagamento abertos continuam com as próprias ações, mas
        // não calam a IA: o assunto segue com o dono e ela continua atendendo o
        // resto (achado G da jornada real de 02/12/2026). O envio em curso é
        // conferido abaixo, na política de `conversation_jobs`.
        const quoteSendUncertain = await client.query(
          `SELECT 1 FROM actionable_pendencies
           WHERE tenant_id = $1 AND conversation_id = $2
             AND status = 'OPEN'
             AND kind = 'CRITICAL_BLOCK'
             AND reason_code = 'QUOTE_SEND_UNCERTAIN'
           LIMIT 1`,
          [tenantId, conversationId],
        );
        if (quoteSendUncertain.rowCount) return { status: 'pending_action' as const };

        await client.query(`SELECT set_config('app.worker', 'sales', true)`);
        const sending = await client.query(
          `SELECT 1 FROM conversation_jobs
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state = 'SENDING'
           UNION ALL
           SELECT 1 FROM human_message_attempts
           WHERE tenant_id = $1 AND conversation_id = $2
             AND status IN ('SENDING', 'UNCERTAIN')
           LIMIT 1`,
          [tenantId, conversationId],
        );
        if (sending.rowCount) return { status: 'conflict' as const };

        // Conversa já ativa na IA: não há controle a devolver, mas um bloqueio
        // aberto da própria IA (retry bloqueado, decisão rejeitada, provedor sem
        // crédito) ainda espera uma resposta que a IA não vai dar sozinha
        // enquanto o cliente não escrever. O painel usa esta mesma rota: ela
        // encerra o bloqueio e pede o turno para a última mensagem do cliente.
        if (row.control_state === 'AI_ACTIVE') {
          await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
          const openAiBlocks = await client.query(
            `SELECT 1 FROM actionable_pendencies
             WHERE tenant_id = $1 AND conversation_id = $2
               AND status = 'OPEN' AND kind = 'CRITICAL_BLOCK'
               AND reason_code = ANY($3::text[])
             LIMIT 1`,
            [tenantId, conversationId, [...RETURN_TO_AI_REASON_CODES]],
          );
          if (!openAiBlocks.rowCount) {
            return {
              status: 'ok' as const,
              controlState: 'AI_ACTIVE' as const,
              replyQueued: false,
            };
          }
          await closeActionablePendencies(client, {
            tenantId,
            status: 'RESOLVED',
            kind: 'CRITICAL_BLOCK',
            conversationId,
            reasonCodes: [...RETURN_TO_AI_REASON_CODES],
            startHumanWindow: false,
          });
          // Devolver é explícito: a pausa de 15 minutos de uma resposta
          // recente pelo app não pode descartar o turno que a IA vai
          // responder agora — a mesma regra do caminho HUMANO. A pausa cai
          // mesmo sem turno enfileirado: fora da janela de 24 horas o cliente
          // que escrever de novo precisa ser atendido na hora (AGENTS.md).
          await client.query(
            `UPDATE conversations SET last_app_echo_at = NULL
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, conversationId],
          );
          let replyQueued = false;
          // Nada a responder quando a última mensagem é da própria IA ou quando
          // o cliente não escreve há mais de 24 horas: fora da janela a Meta só
          // aceita template aprovado e reativação outbound está fora do MVP
          // (AGENTS.md). Devolver encerra o bloqueio, mas não pede um turno que
          // não pode sair (achado de produção de 08/12/2026).
          if (
            row.latest_inbound_within_window &&
            row.latest_message_direction === 'INBOUND' &&
            row.phone_number_id &&
            row.latest_message_external_id
          ) {
            await enqueueConversationJob(client, {
              tenantId,
              conversationId,
              phoneNumberId: row.phone_number_id,
              latestExternalMessageId: row.latest_message_external_id,
            });
            replyQueued = true;
          }
          await client.query(
            `INSERT INTO audit_events (
               tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
             ) VALUES ($1, $2, 'CONVERSATION_RETURNED_TO_AI', 'CONVERSATION', $3, $4)`,
            [tenantId, authSubject, conversationId, correlationId],
          );
          return {
            status: 'ok' as const,
            controlState: 'AI_ACTIVE' as const,
            replyQueued,
          };
        }

        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        // Devolver para a IA é explícito (#16): fecha o pedido de humano e os
        // bloqueios que a própria IA abriu no turno — conhecimento, decisão
        // rejeitada e retry bloqueado. A lista é explícita: o envio incerto de
        // orçamento e a falha de entrega do WhatsApp não somem por engano.
        //
        // A condição fora da política comercial é o único pedido de humano que
        // fica aberto: o cliente espera uma decisão do dono, e devolver não é
        // essa decisão (achado G da jornada real de 02/12/2026). A
        // classificação é a mesma do pop-up "Clientes esperando você".
        const openHumanRequests = await client.query<{ id: string; reason_code: string | null }>(
          `SELECT id, reason_code FROM actionable_pendencies
           WHERE tenant_id = $1 AND conversation_id = $2
             AND status = 'OPEN' AND kind = 'HUMAN_REQUEST'
           ORDER BY opened_at`,
          [tenantId, conversationId],
        );
        const answeredHumanRequests = openHumanRequests.rows
          .filter((pendency) => !isPolicyException(pendency.reason_code))
          .map((pendency) => pendency.id);
        if (answeredHumanRequests.length) {
          await closeActionablePendencies(client, {
            tenantId,
            status: 'RESOLVED',
            kind: 'HUMAN_REQUEST',
            conversationId,
            pendencyIds: answeredHumanRequests,
            startHumanWindow: false,
          });
        }
        await closeActionablePendencies(client, {
          tenantId,
          status: 'RESOLVED',
          kind: 'CRITICAL_BLOCK',
          conversationId,
          reasonCodes: [...RETURN_TO_AI_REASON_CODES],
          startHumanWindow: false,
        });
        await markConversationAiActive(client, { tenantId, conversationId });
        // Devolver é explícito: a pausa de 15 minutos de uma resposta recente
        // pelo app cai na devolução, com ou sem turno enfileirado. Fora da
        // janela de 24 horas a IA não responde agora, mas o cliente que
        // escrever de novo dentro da pausa precisa ser atendido na hora
        // (AGENTS.md: nenhuma Etapa cala a IA).
        await client.query(
          `UPDATE conversations SET last_app_echo_at = NULL
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, conversationId],
        );
        let replyQueued = false;
        // Só um inbound recente tem o que responder: fora da janela de 24
        // horas a Meta recusa mensagem livre (código 131047) e reativação
        // outbound está fora do MVP (AGENTS.md). A devolução sem resposta
        // encerra os bloqueios e a IA espera o cliente escrever de novo.
        if (
          row.latest_inbound_within_window &&
          row.phone_number_id &&
          row.latest_external_message_id
        ) {
          await enqueueConversationJob(client, {
            tenantId,
            conversationId,
            phoneNumberId: row.phone_number_id,
            latestExternalMessageId: row.latest_external_message_id,
          });
          replyQueued = true;
        }
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'CONVERSATION_RETURNED_TO_AI', 'CONVERSATION', $3, $4)`,
          [tenantId, authSubject, conversationId, correlationId],
        );
        return { status: 'ok' as const, controlState: 'AI_ACTIVE' as const, replyQueued };
      });
    },
    async resumeResolvedHandoffs(limit = 100) {
      return resumeResolvedHandoffs(HANDOFF_RESUME_DELAY_MS, limit);
    },
    /**
     * Quando fecha a próxima janela de 15 minutos de uma ação humana.
     * Conversas assumidas por uma pessoa não voltam sozinhas.
     */
    async nextHandoffResumeAt(): Promise<Date | null> {
      return tenantTransaction.asWorker('lifecycle', null, async (client) => {
        const result = await client.query<{ resume_at: Date | null }>(
          `SELECT MIN(control_updated_at) + ($1 * interval '1 millisecond') AS resume_at
           FROM conversations
           WHERE control_state = 'HUMAN_ACTIVE'
             AND control_mode = 'HUMAN_ACTIVITY'
             AND control_updated_at > now() - ($1 * interval '1 millisecond')`,
          [HANDOFF_RESUME_DELAY_MS],
        );
        return result.rows[0]?.resume_at ?? null;
      });
    },
    /** Pendências abertas da conversa, para o Context Pack e a espera (#459). */
    async openPendencies(tenantId: string, conversationId: string) {
      return tenantTransaction.asWorker('sales', tenantId, (client) =>
        readOpenPendencies(client, { tenantId, conversationId }),
      );
    },
    /** Reserva a mensagem fixa de espera: uma por conversa a cada 30 minutos. */
    async claimWaitingMessage(tenantId: string, conversationId: string) {
      return tenantTransaction.asWorker('sales', tenantId, (client) =>
        claimWaitingMessage(client, { tenantId, conversationId }),
      );
    },
    /**
     * Mantém a conversa com uma pessoa quando a Pendência de Handoff não pôde
     * ser aberta depois do aviso ao cliente. O erro fica em
     * `conversation_jobs.last_error` porque não existe Pendência para alertar o
     * dono (revisão da W2a sobre a jornada real de 01/12/2026).
     */
    async holdConversationForHuman(tenantId: string, conversationId: string, error: string) {
      return tenantTransaction.asWorker('sales', tenantId, (client) =>
        holdConversationForHuman(client, { tenantId, conversationId, error }),
      );
    },
    /**
     * Leitura do controle da conversa antes de a IA falar.
     *
     * Só uma pessoa no controle (`HUMAN_ACTIVE`) silencia a IA: a janela de 15
     * minutos depois de uma ação humana ou um Assumir conversa explícito.
     * Pendência aberta não cala mais a IA (#459).
     */
    async conversationSilence(tenantId: string, conversationId: string) {
      return tenantTransaction.asWorker('sales', tenantId, (client) =>
        readConversationSilence(client, { tenantId, conversationId }),
      );
    },

    async prepareHumanMessage(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      idempotencyKey: string,
      body: string,
      scope: ActorScope = 'TENANT',
    ) {
      const bodySha256 = createHash('sha256').update(body).digest('hex');
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        if (!(await hasPermission(client, { authSubject, tenantId, scope }, 'ASSUMIR_CHAT'))) {
          return { status: 'forbidden' as const };
        }
        const conversation = await client.query<{
          control_state: ConversationControlState;
          human_owner_auth_subject: string | null;
          whatsapp_user_id: string;
          phone_number_id: string | null;
        }>(
          `SELECT conversations.control_state, conversations.human_owner_auth_subject,
                  conversations.phone_number_id, contacts.whatsapp_user_id
           FROM conversations
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           WHERE conversations.tenant_id = $1 AND conversations.id = $2
           FOR UPDATE OF conversations`,
          [tenantId, conversationId],
        );
        const row = conversation.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.control_state !== 'HUMAN_ACTIVE' || row.human_owner_auth_subject !== authSubject) {
          return { status: 'conflict' as const };
        }
        if (!row.phone_number_id) return { status: 'conflict' as const };

        const attempt = await client.query<{
          actor_auth_subject: string;
          body_sha256: string;
          status: 'SENDING' | 'SENT' | 'UNCERTAIN' | 'FAILED';
          external_message_id: string | null;
        }>(
          `SELECT actor_auth_subject, body_sha256, status, external_message_id
           FROM human_message_attempts
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
           FOR UPDATE`,
          [tenantId, conversationId, idempotencyKey],
        );
        const existing = attempt.rows[0];
        if (existing) {
          if (existing.actor_auth_subject !== authSubject || existing.body_sha256 !== bodySha256) {
            return { status: 'idempotency_conflict' as const };
          }
          if (existing.status === 'SENT' && existing.external_message_id) {
            return { status: 'sent' as const, messageId: existing.external_message_id };
          }
        }

        const unresolved = await client.query(
          `SELECT 1
           FROM human_message_attempts
           WHERE tenant_id = $1 AND conversation_id = $2
             AND actor_auth_subject = $3 AND body_sha256 = $4
             AND status IN ('SENDING', 'UNCERTAIN')
           LIMIT 1`,
          [tenantId, conversationId, authSubject, bodySha256],
        );
        if (unresolved.rowCount === 1) return { status: 'uncertain' as const };

        if (existing) {
          await client.query(
            `UPDATE human_message_attempts
             SET status = 'SENDING', error = NULL, updated_at = now()
             WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3`,
            [tenantId, conversationId, idempotencyKey],
          );
        } else {
          await client.query(
            `INSERT INTO human_message_attempts (
               tenant_id, conversation_id, idempotency_key, actor_auth_subject, body_sha256
             ) VALUES ($1, $2, $3, $4, $5)`,
            [tenantId, conversationId, idempotencyKey, authSubject, bodySha256],
          );
        }
        return {
          status: 'ok' as const,
          phoneNumberId: row.phone_number_id,
          to: row.whatsapp_user_id,
        };
      });
    },
    async markHumanMessageAttemptFailed(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      idempotencyKey: string,
      error: string,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        await client.query(
          `UPDATE human_message_attempts
           SET status = 'FAILED', error = $5, updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
             AND actor_auth_subject = $4 AND status = 'SENDING'`,
          [tenantId, conversationId, idempotencyKey, authSubject, error.slice(0, 2_000)],
        );
      });
    },
    async markHumanMessageAttemptUncertain(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      idempotencyKey: string,
      error: string,
      scope: ActorScope = 'TENANT',
    ) {
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        await client.query(
          `UPDATE human_message_attempts
           SET status = 'UNCERTAIN', error = $5, updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
             AND actor_auth_subject = $4 AND status = 'SENDING'`,
          [tenantId, conversationId, idempotencyKey, authSubject, error.slice(0, 2_000)],
        );
      });
    },
    async recordHumanMessage(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      idempotencyKey: string,
      externalMessageId: string,
      body: string,
      scope: ActorScope = 'TENANT',
    ) {
      const bodySha256 = createHash('sha256').update(body).digest('hex');
      return tenantTransaction.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const completed = await client.query(
          `UPDATE human_message_attempts
           SET status = 'SENT', external_message_id = $5, error = NULL, updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
             AND actor_auth_subject = $4 AND body_sha256 = $6 AND status = 'SENDING'`,
          [tenantId, conversationId, idempotencyKey, authSubject, externalMessageId, bodySha256],
        );
        if (completed.rowCount !== 1) throw new Error('human message attempt is not sendable');
        const inserted = await client.query(
          `INSERT INTO messages (
             tenant_id, conversation_id, external_message_id, direction,
             message_type, text_body, sent_at
           ) VALUES ($1, $2, $3, 'OUTBOUND', 'text', $4, now())
           ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
          [tenantId, conversationId, externalMessageId, body],
        );
        await client.query(
          `UPDATE conversations
           SET control_updated_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, conversationId],
        );
        if (inserted.rowCount === 1) {
          await client.query(
            `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
             VALUES ($1, $2, 'HUMAN_MESSAGE_SENT', 'CONVERSATION', $3)`,
            [tenantId, authSubject, conversationId],
          );
        }
      });
    },
    ...platform,
    ...aiBudget,
    ...invitations,
    ...sales,
    ...notifications,
    ...pushSubscriptions,
    ...media,
    ...privacy,
    ...metrics,
    ...today,
    ...tour,
    ...settings,
    ...assistant,
    ...crm,
    ...contactStage,
    ...paymentCard,
    ...waitingCustomers,
    ...configurator,
    ...aiUsage,
    async close() {
      await pool.end();
    },
  };
}

const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));

export async function migrate(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString });
  try {
    await createTenantTransaction(pool).asDatabaseSetup(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('pulso_schema_migrations'))");
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      const migrationFiles = (await readdir(migrationsDir))
        .filter((name) => name.endsWith('.sql'))
        .sort();
      for (const filename of migrationFiles) {
        const version = filename.replace(/\.sql$/, '');
        const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [
          version,
        ]);
        if (applied.rowCount === 0) {
          await client.query(await readFile(`${migrationsDir}/${filename}`, 'utf8'));
          await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
        }
      }
    });
  } finally {
    await pool.end();
  }
}

export async function configureWhatsAppIntegration(
  connectionString: string,
  input: WhatsAppIntegrationInput,
): Promise<void> {
  await migrate(connectionString);
  const pool = new Pool({ connectionString });
  try {
    const result = await pool.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id)
       VALUES ($1, $2)
       ON CONFLICT (phone_number_id) DO UPDATE
       SET phone_number_id = EXCLUDED.phone_number_id
       WHERE whatsapp_integrations.tenant_id = EXCLUDED.tenant_id
       RETURNING tenant_id`,
      [input.tenantId, input.phoneNumberId],
    );
    if (result.rowCount === 0) {
      throw new Error('Phone Number ID is already assigned to another tenant');
    }
  } finally {
    await pool.end();
  }
}

export { ASSISTANT_BASE_PLAYBOOK, publishPlaybookVersion } from './sales.js';
export type {
  ClaimedSalesJob,
  PlaybookEntryButton,
  PlaybookEntryFlow,
  PlaybookEntryMessage,
  SalesContextData,
  SalesJobSettlement,
} from './sales.js';

export type {
  ActionablePendencyKind,
  NotificationDispatch,
  PushNotificationDispatch,
  PushRecipient,
} from './notifications.js';
export {
  PUSH_ATTEND_PERMISSION,
  PushSubscriptionForbiddenError,
  type PushSubscriptionInput,
  type PushSubscriptionView,
} from './push-subscriptions.js';
export type {
  InvitationDeliveryStatus,
  InvitationManager,
  InspectedInvitation,
  InvitationRole,
  InvitationStatus,
  ManagedInvitation,
} from './invitations.js';
export { normalizeOwnerWhatsapp } from './platform.js';
export type {
  PlatformOwnerNotice,
  PlatformTenantBillingChoice,
  PlatformTenantSummary,
} from './platform.js';
export type { MetricPeriod, PilotMetrics } from './metrics.js';
export type { TodayPeriod, TodaySummary } from './today.js';
export { TEAM_PERMISSIONS } from './settings.js';
export type {
  PaymentMethodInput,
  PaymentMethodView,
  PixKeyType,
  TeamMemberView,
  TeamPermission,
} from './settings.js';

export type { MediaContextItem, MediaObservation, MediaWorkItem } from './media.js';

export type {
  PrivacyRequestStatus,
  PrivacyRequestType,
  PrivacyResolutionInput,
} from './privacy.js';
