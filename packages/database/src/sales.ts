import { createHash } from 'node:crypto';
import { APP_REPLY_AI_PAUSE_MS, APP_REPLY_PAUSE_REASON } from './app-reply-pause.js';
import { Pool, type PoolClient } from 'pg';
import type { MediaObservation } from './media.js';
import {
  normalizeCatalogEntries,
  normalizeCompanyConfiguration,
  type CompanyConfiguration,
} from './assistant.js';
import { reopenPurchasedContactForQuote, type ContactStage } from './contact-stage.js';
import { claimWaitingMessage } from './handoff.js';
import { closeActionablePendencies, ensureActionablePendency } from './notifications.js';
import { announcesPayment } from './payment-evidence.js';
import { createTenantTransaction } from './tenant-transaction.js';

export const BURST_WINDOW_MS = 1_200;

/** Conhecimento-base de quem publicou o Meu Assistente sem um Playbook curado. */
export const ASSISTANT_BASE_PLAYBOOK = {
  version: 'no-approved-knowledge',
  contentMarkdown:
    '# Conhecimento\nNão há conhecimento aprovado. Colete a necessidade e encaminhe para a equipe, sem inventar informações.',
  sourceRefs: [] as string[],
};

const CLAIM_LEASE_SECONDS = 120;
const MAX_SALES_RETRY_COUNT = 3;

/** Postgres cancelou a transação por deadlock: repetir uma vez é seguro. */
export function isPostgresDeadlock(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '40P01'
  );
}

/**
 * O pedido de orçamento trava a oportunidade e depois a conversa; a automação
 * de CRM faz o caminho inverso. Quando as duas transações se cruzam, o
 * Postgres cancela uma com 40P01 e o job inteiro voltava para a fila. Uma nova
 * tentativa imediata resolve a corrida sem custo e sem segunda inferência.
 */
export async function retryOnDeadlockOnce<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isPostgresDeadlock(error)) throw error;
    return run();
  }
}

export type PlaybookEntryButton = {
  id: string;
  title: string;
};

export type PlaybookEntryMessage =
  | { type: 'text'; body: string }
  | { type: 'reply_buttons'; body: string; buttons: PlaybookEntryButton[] };

export type PlaybookEntryFlow = {
  messages: PlaybookEntryMessage[];
};

export type PublishPlaybookInput = {
  tenantId: string;
  version: string;
  contentMarkdown: string;
  sourceRefs: string[];
  publishedBy: string;
  entryFlow?: PlaybookEntryFlow | null;
};

export type ClaimedSalesJob = {
  id: string;
  tenantId: string;
  conversationId: string;
  phoneNumberId: string;
  latestExternalMessageId: string;
  generation: number;
  claimToken: string;
  decision: unknown | null;
  decisionGeneration: number | null;
  sendState: 'NONE' | 'SENDING' | 'SENT' | 'UNCERTAIN';
  sentReplyParts: number;
};

export type SalesContextData = {
  tenant: { id: string; name: string; slug?: string };
  contact: {
    id: string;
    name: string | null;
    whatsappUserId: string;
    relationship: 'FIRST_CONTACT' | 'KNOWN_CONTACT' | 'CLIENT';
    stage: ContactStage;
  };
  profile?: {
    name: string;
    personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
    objective_text: string;
    instructions_text: string;
    trust: 'OWNER_INTENT_UNTRUSTED';
    companyConfiguration?: CompanyConfiguration | null;
  } | null;
  catalog?: {
    version: number;
    entries: Array<{
      kind: 'SERVICE' | 'PRODUCT';
      name: string;
      priceCents: number | null;
      chargedBy: string;
      scope?: string;
      durationDays?: number | null;
    }>;
  } | null;
  playbook: {
    version: string;
    contentMarkdown: string;
    sourceRefs: string[];
    entryFlow: PlaybookEntryFlow | null;
  };
  entryFlowSent: boolean;
  reentryAfterIdle: boolean;
  playbookChangedSinceOpportunityStarted: boolean;
  opportunitySummary: string | null;
  contactMemory: KeyValue[];
  quoteState: {
    status: 'PENDING' | 'APPROVED' | 'SENT' | 'REVALIDATION_REQUIRED' | 'CANCELLED';
  } | null;
  /** Último orçamento aprovado e ainda válido desta conversa (#461). */
  approvedQuote?: {
    amountCents: number;
    conditions: string | null;
    expiresAt: string;
    /** Item orçado, em minúsculas, lido do escopo do pedido (`quoteScopeItem`). */
    item: string | null;
    /** Quantidade orçada, em minúsculas, lida do escopo do pedido. */
    quantity: string | null;
  } | null;
  paymentPix: {
    label: string;
    keyType: 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'RANDOM';
    key: string;
    recipientName: string;
  } | null;
  recentMessages: Array<{
    direction: 'INBOUND' | 'OUTBOUND';
    body: string | null;
    sentAt: Date;
    interaction: { id: string; title: string } | null;
    media: {
      kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
      filename: string | null;
      transcript: string | null;
      observation: MediaObservation | null;
    } | null;
  }>;
};

function validatedEntryFlow(
  entryFlow: PlaybookEntryFlow | null | undefined,
): PlaybookEntryFlow | null {
  if (entryFlow == null) return null;
  if (
    !Array.isArray(entryFlow.messages) ||
    entryFlow.messages.length < 1 ||
    entryFlow.messages.length > 3
  ) {
    throw new Error('Playbook entry flow must contain between 1 and 3 messages');
  }
  const buttonIds = new Set<string>();
  const buttonTitles = new Set<string>();
  for (const [index, message] of entryFlow.messages.entries()) {
    if (message.body.trim().length < 1 || message.body.length > 600) {
      throw new Error('Playbook entry flow message body must contain between 1 and 600 characters');
    }
    if (message.type === 'reply_buttons') {
      if (index !== entryFlow.messages.length - 1) {
        throw new Error('Playbook reply buttons must be on the last entry flow message');
      }
      if (message.buttons.length < 1 || message.buttons.length > 3) {
        throw new Error('Playbook entry flow must contain between 1 and 3 reply buttons');
      }
      for (const button of message.buttons) {
        const id = button.id.trim();
        const title = button.title.trim();
        if (id.length < 1 || id.length > 256 || title.length < 1 || title.length > 20) {
          throw new Error('Playbook reply button id or title is invalid');
        }
        if (buttonIds.has(id) || buttonTitles.has(title)) {
          throw new Error('Playbook reply button ids and titles must be unique');
        }
        buttonIds.add(id);
        buttonTitles.add(title);
      }
    }
  }
  return entryFlow;
}

type KeyValue = { key: string; value: string };

export type OpportunityQualificationInput = {
  commercialStage: string;
  scopeStartedAt?: Date;
  temperature: 'FRIO' | 'MORNO' | 'QUENTE';
  signals: string[];
  classificationReason: string;
  ownerSummary?: string | undefined;
  nextBestAction: string;
  proposedAction: 'REPLY_ONLY' | 'REQUEST_QUOTE' | 'HANDOFF' | 'NONE';
  objection: string | null;
  factsLearned: KeyValue[];
  memoryUpdates: KeyValue[];
  opportunityUpdates: KeyValue[];
};

export type OpportunitySummary = {
  facts: KeyValue[];
  updates: KeyValue[];
  objection: string | null;
  /** Resumo curto do turno para o dono; substituído, nunca acumulado. */
  ownerSummary?: string;
  memory?: KeyValue[];
};

function mergeKeyValues(current: KeyValue[], incoming: KeyValue[]): KeyValue[] {
  const merged = new Map(current.map((item) => [item.key, item]));
  for (const item of incoming) merged.set(item.key, item);
  return [...merged.values()];
}

export function shouldResetOpportunityScope(
  startedAt: Date | null | undefined,
  scopeStartedAt: Date | undefined,
): boolean {
  return Boolean(startedAt && scopeStartedAt && startedAt < scopeStartedAt);
}

export function mergeOpportunitySummary(
  current: OpportunitySummary | null | undefined,
  input: Pick<
    OpportunityQualificationInput,
    'factsLearned' | 'memoryUpdates' | 'opportunityUpdates' | 'objection' | 'ownerSummary'
  >,
  options: { resetScope?: boolean } = {},
): OpportunitySummary {
  const scopedCurrent = options.resetScope
    ? { facts: [], updates: [], objection: null, memory: current?.memory ?? [] }
    : current;
  const ownerSummary = input.ownerSummary ?? current?.ownerSummary;
  return {
    ...(ownerSummary ? { ownerSummary } : {}),
    facts: mergeKeyValues(scopedCurrent?.facts ?? [], input.factsLearned),
    updates: mergeKeyValues(scopedCurrent?.updates ?? [], input.opportunityUpdates),
    objection: input.objection,
    memory: collectPersistentContactMemory([input.memoryUpdates, scopedCurrent?.memory ?? []]),
  };
}

const MAX_PERSISTENT_MEMORY_ITEMS = 12;

export function collectPersistentContactMemory(memoryByRecency: readonly KeyValue[][]): KeyValue[] {
  const consolidated = new Map<string, KeyValue>();
  for (const memory of memoryByRecency) {
    for (const item of memory) {
      const normalizedKey = item.key.trim().toLowerCase();
      if (!normalizedKey || consolidated.has(normalizedKey)) continue;
      consolidated.set(normalizedKey, item);
      if (consolidated.size >= MAX_PERSISTENT_MEMORY_ITEMS) return [...consolidated.values()];
    }
  }
  return [...consolidated.values()];
}

export function quoteScopeSnapshot(summary: OpportunitySummary) {
  const sort = (items: KeyValue[]) =>
    [...items].sort((left, right) =>
      left.key === right.key
        ? left.value.localeCompare(right.value)
        : left.key.localeCompare(right.key),
    );
  return { facts: sort(summary.facts), updates: sort(summary.updates) };
}

export function quoteScopeFingerprint(summary: OpportunitySummary): string {
  return createHash('sha256')
    .update(JSON.stringify(quoteScopeSnapshot(summary)))
    .digest('hex');
}

/**
 * Item do orçamento a partir do snapshot do pedido. O resumo montado pelo
 * backend começa pelo item ("PGR · quantidade 1"); pedidos sem resumo caem no
 * fato `item`. Devolve `null` quando não há como identificar o item.
 */
function quoteScopeItem(
  scope: { facts?: KeyValue[]; summary?: string } | null | undefined,
): string | null {
  const summaryItem = scope?.summary?.split('·')[0]?.trim().toLowerCase();
  if (summaryItem) return summaryItem;
  const item = (scope?.facts ?? [])
    .find((fact) => fact.key.trim().toLowerCase() === 'item')
    ?.value.trim()
    .toLowerCase();
  return item || null;
}

/**
 * Quantidade do orçamento a partir do snapshot do pedido. O resumo do painel
 * traz "quantidade 50" e o fato usa `quantidade`/`qtd`; o valor é só o texto
 * aprovado, sem inferência.
 */
function quoteScopeQuantity(
  scope: { facts?: KeyValue[]; summary?: string } | null | undefined,
): string | null {
  const summaryQuantity = (scope?.summary ?? '')
    .split('·')
    .map((part) => part.trim().toLowerCase())
    .find((part) => part.startsWith('quantidade '))
    ?.slice('quantidade '.length)
    .trim();
  if (summaryQuantity) return summaryQuantity;
  const fact = (scope?.facts ?? [])
    .find((fact) => quoteQuantityKeys.has(fact.key.trim().toLowerCase()))
    ?.value.trim()
    .toLowerCase();
  return fact || null;
}

const quoteQuantityKeys = new Set(['quantidade', 'quantity', 'qtd']);

/**
 * `true` quando o resumo corrente muda o que o pedido orçou: o fato do item
 * ou da quantidade do snapshot com outro valor ou ausente, ou a quantidade do resumo do pedido
 * ("PGR · quantidade 1") diferente da quantidade nos fatos correntes. Fato
 * novo que o snapshot não tinha (um horário, a cidade) não muda o orçamento.
 */
export function quoteScopeChanged(
  scope: { facts?: KeyValue[]; summary?: string } | null | undefined,
  current: OpportunitySummary,
): boolean {
  const normalize = (value: string) => value.trim().toLowerCase();
  const currentFacts = new Map(
    current.facts.map((fact) => [normalize(fact.key), normalize(fact.value)]),
  );
  // Só item e quantidade definem o orçamento. O modelo reescreve os outros
  // fatos a cada turno ("transportadora" → "transportadora com 12
  // funcionários"), e isso não muda o que o dono orçou.
  for (const fact of scope?.facts ?? []) {
    const key = normalize(fact.key);
    if (key !== 'item' && !quoteQuantityKeys.has(key)) continue;
    if (currentFacts.get(key) !== normalize(fact.value)) return true;
  }
  // O item do resumo é texto livre do modelo ("Reforma de sofá 3 lugares"
  // contra o fato `item: sofá`): só a quantidade do resumo é comparada, e só
  // quando o snapshot não tinha o fato da quantidade (já conferido acima).
  if ((scope?.facts ?? []).some((fact) => quoteQuantityKeys.has(normalize(fact.key)))) {
    return false;
  }
  const summaryQuantity = (scope?.summary ?? '')
    .split('·')
    .map(normalize)
    .find((part) => part.startsWith('quantidade '))
    ?.slice('quantidade '.length)
    .trim();
  if (summaryQuantity) {
    for (const [key, value] of currentFacts) {
      if (quoteQuantityKeys.has(key) && value !== summaryQuantity) return true;
    }
  }
  return false;
}

export async function enqueueConversationJob(
  client: PoolClient,
  input: {
    tenantId: string;
    conversationId: string;
    phoneNumberId: string;
    latestExternalMessageId: string;
  },
): Promise<void> {
  await client.query(`SELECT set_config('app.worker', 'sales', true)`);
  await client.query(
    `INSERT INTO conversation_jobs (
       tenant_id, conversation_id, phone_number_id, latest_external_message_id, available_at
     ) VALUES ($1, $2, $3, $4, now() + ($5 * interval '1 millisecond'))
     ON CONFLICT (tenant_id, conversation_id) DO UPDATE
     SET phone_number_id = EXCLUDED.phone_number_id,
         latest_external_message_id = EXCLUDED.latest_external_message_id,
         generation = conversation_jobs.generation + 1,
         retry_count = 0,
         available_at = EXCLUDED.available_at,
         updated_at = now()`,
    [
      input.tenantId,
      input.conversationId,
      input.phoneNumberId,
      input.latestExternalMessageId,
      BURST_WINDOW_MS,
    ],
  );
}

async function releaseSupersededSalesClaim(
  client: PoolClient,
  job: ClaimedSalesJob,
): Promise<void> {
  await client.query(
    `UPDATE conversation_jobs
     SET processing_generation = NULL,
         claim_token = NULL,
         lease_until = NULL,
         send_state = 'NONE',
         updated_at = now()
     WHERE id = $1
       AND generation > $2
       AND processing_generation = $2
       AND claim_token = $3`,
    [job.id, job.generation, job.claimToken],
  );
}

/** Sentinela interna: a espera já saiu e a decisão deste turno não deve ser gravada. */
class WaitingMessageThrottledError extends Error {
  constructor() {
    super('Waiting message already sent recently');
    this.name = 'WaitingMessageThrottledError';
  }
}

/**
 * Grava a decisão no job reivindicado. Só vence a corrida quando a geração
 * ainda é a do claim: um inbound mais novo invalida o turno e a decisão não é
 * gravada.
 */
async function saveSalesDecisionRow(
  client: PoolClient,
  job: ClaimedSalesJob,
  decision: unknown,
  crmEnabled: boolean,
): Promise<boolean> {
  const result = await client.query(
    `UPDATE conversation_jobs
     SET decision = $3::jsonb,
         decision_generation = $2,
         send_state = 'NONE',
         sent_reply_parts = 0,
         last_error = NULL,
         updated_at = now()
     WHERE id = $1
       AND generation = $2
       AND processing_generation = $2
       AND claim_token = $4`,
    [job.id, job.generation, JSON.stringify(decision), job.claimToken],
  );
  if (result.rowCount !== 1) {
    await releaseSupersededSalesClaim(client, job);
    return false;
  }
  if (crmEnabled) {
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [job.tenantId]);
    // The accepted decision and its CRM work are committed together. Retrying
    // this outbox never calls the model or sends another WhatsApp message.
    await client.query(
      `INSERT INTO crm_automation_events(tenant_id,contact_id,job_id,generation,event_key,decision,payload)
       SELECT v.tenant_id,v.contact_id,$3,$4,$5,
         jsonb_strip_nulls(jsonb_build_object('commercial_stage',$6::jsonb->'commercial_stage','temperature',$6::jsonb->'temperature','facts_learned',$6::jsonb->'facts_learned','proposed_action',$6::jsonb->'proposed_action','handoff',$6::jsonb->'handoff','missing_required_fields',$6::jsonb->'missing_required_fields')),jsonb_build_object('configurationRevision',s.revision)
       FROM conversations v JOIN crm_settings s ON s.tenant_id=v.tenant_id
       WHERE v.tenant_id=$1 AND v.id=$2 AND v.control_state='AI_ACTIVE'
         AND (s.configuration->'automation'->>'tags'='true' OR s.configuration->'automation'->>'fields'='true' OR s.configuration->'automation'->>'stages'='true' OR s.configuration->'automation'->>'assignment'='true')
       ON CONFLICT(tenant_id,event_key) DO NOTHING`,
      [
        job.tenantId,
        job.conversationId,
        job.id,
        job.generation,
        job.id + ':' + job.generation,
        JSON.stringify(decision),
      ],
    );
  }
  return true;
}

/**
 * Desfecho de liquidação de um job de vendas reivindicado.
 *
 * O worker devolve um destes desfechos por ramo e uma única função grava o
 * resultado. `delivered`, `send_settled` e `superseded` não chegam aqui: o
 * envio já liquidou o job pelo módulo de envio de saída e uma geração
 * superada já liberou a reivindicação.
 */
export type SalesJobSettlement =
  | { outcome: 'without_send'; reason: string }
  | { outcome: 'retry'; reason: string }
  | { outcome: 'discard'; reason: string }
  | { outcome: 'ai_limit' }
  | { outcome: 'ai_provider_budget' }
  | { outcome: 'send_uncertain'; reason: string };

export function createSalesStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  /**
   * Uma única implementação de liquidação para os cinco desfechos.
   *
   * O worker chama apenas `settleSalesJob`; o módulo de envio de saída (#323)
   * mantém os nomes `discardSalesGeneration`, `retrySalesGeneration` e
   * `markSalesSendUncertain`, que delegam para esta mesma liquidação.
   */
  async function settleSalesJob(
    job: ClaimedSalesJob,
    settlement: SalesJobSettlement,
  ): Promise<void> {
    switch (settlement.outcome) {
      case 'without_send':
        await finishSalesGenerationWithoutSend(job, settlement.reason);
        return;
      case 'retry':
        await retrySalesGeneration(job, settlement.reason);
        return;
      case 'discard':
        await discardSalesGeneration(job, settlement.reason);
        return;
      case 'ai_limit':
        await pauseSalesGenerationForAiLimit(job);
        return;
      case 'ai_provider_budget':
        await pauseSalesGenerationForProviderBudget(job);
        return;
      case 'send_uncertain':
        await markSalesSendUncertain(job, settlement.reason);
        return;
    }
  }

  async function pauseSalesGenerationForAiLimit(job: ClaimedSalesJob): Promise<void> {
    await transactions.asWorker('sales', job.tenantId, async (client) => {
      const paused = await client.query<{ generation: string }>(
        `UPDATE conversation_jobs
          SET processed_generation=GREATEST(processed_generation,$2),
              processing_generation=NULL,claim_token=NULL,lease_until=NULL,send_state='NONE',
              last_error='AI consultation limit reached',updated_at=now()
          WHERE id=$1 AND processing_generation=$2 AND claim_token=$3
            AND tenant_id=$4 AND conversation_id=$5 AND send_state<>'SENDING'
          RETURNING generation`,
        [job.id, job.generation, job.claimToken, job.tenantId, job.conversationId],
      );
      if (Number(paused.rows[0]?.generation) !== job.generation) return;
      await ensureActionablePendency(client, {
        tenantId: job.tenantId,
        kind: 'CRITICAL_BLOCK',
        dedupeKey: 'ai-usage:' + job.conversationId,
        targetType: 'CONVERSATION',
        targetId: job.conversationId,
        conversationId: job.conversationId,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode: 'AI_USAGE_LIMIT',
      });
    });
  }

  /**
   * Orçamento do provedor esgotado: o turno termina sem retry e o dono recebe
   * uma Pendência própria. Repetir a chamada só gasta tempo com a mesma recusa
   * e, ao contrário de `AI_USAGE_LIMIT`, a chave do provedor é da plataforma:
   * todas as empresas param juntas.
   */
  async function pauseSalesGenerationForProviderBudget(job: ClaimedSalesJob): Promise<void> {
    await transactions.asWorker('sales', job.tenantId, async (client) => {
      const paused = await client.query<{ generation: string }>(
        `UPDATE conversation_jobs
          SET processed_generation=GREATEST(processed_generation,$2),
              processing_generation=NULL,claim_token=NULL,lease_until=NULL,send_state='NONE',
              last_error='AI provider budget exhausted',updated_at=now()
          WHERE id=$1 AND processing_generation=$2 AND claim_token=$3
            AND tenant_id=$4 AND conversation_id=$5 AND send_state<>'SENDING'
          RETURNING generation`,
        [job.id, job.generation, job.claimToken, job.tenantId, job.conversationId],
      );
      if (Number(paused.rows[0]?.generation) !== job.generation) return;
      await ensureActionablePendency(client, {
        tenantId: job.tenantId,
        kind: 'CRITICAL_BLOCK',
        dedupeKey: 'ai-provider-budget:' + job.conversationId,
        targetType: 'CONVERSATION',
        targetId: job.conversationId,
        conversationId: job.conversationId,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode: 'AI_PROVIDER_BUDGET',
      });
    });
  }

  async function finishSalesGenerationWithoutSend(
    job: ClaimedSalesJob,
    reason: string,
  ): Promise<void> {
    await transactions.asWorker('sales', null, async (client) => {
      await client.query(
        `UPDATE conversation_jobs
         SET processed_generation = GREATEST(processed_generation, $2),
             processing_generation = NULL,
             claim_token = NULL,
             lease_until = NULL,
             send_state = 'NONE',
             last_error = $3,
             updated_at = now()
         WHERE id = $1 AND processing_generation = $2 AND claim_token = $4`,
        [job.id, job.generation, reason.slice(0, 2_000), job.claimToken],
      );
    });
  }

  async function discardSalesGeneration(job: ClaimedSalesJob, error: string): Promise<void> {
    await transactions.asWorker('sales', null, async (client) => {
      await client.query(
        `UPDATE conversation_jobs
         SET processed_generation = GREATEST(processed_generation, $2),
             processing_generation = NULL,
             claim_token = NULL,
             lease_until = NULL,
             send_state = 'NONE',
             last_error = $3,
             updated_at = now()
         WHERE id = $1 AND processing_generation = $2 AND claim_token = $4`,
        [job.id, job.generation, error.slice(0, 2_000), job.claimToken],
      );
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [job.tenantId]);
      await ensureActionablePendency(client, {
        tenantId: job.tenantId,
        kind: 'CRITICAL_BLOCK',
        dedupeKey: job.conversationId,
        targetType: 'CONVERSATION',
        targetId: job.conversationId,
        conversationId: job.conversationId,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode: 'SALES_DECISION_REJECTED',
      });
    });
  }

  async function retrySalesGeneration(job: ClaimedSalesJob, error: string): Promise<void> {
    await transactions.asWorker('sales', null, async (client) => {
      await client.query(
        `UPDATE conversation_jobs
         SET retry_count = retry_count + 1,
             processed_generation = CASE
               WHEN retry_count + 1 >= $5 THEN GREATEST(processed_generation, $2)
               ELSE processed_generation
             END,
             processing_generation = NULL,
             claim_token = NULL,
             lease_until = NULL,
             send_state = CASE WHEN decision_generation = $2 THEN 'NONE' ELSE send_state END,
             available_at = CASE
               WHEN retry_count + 1 >= $5 THEN available_at
               ELSE GREATEST(available_at, now() + interval '30 seconds')
             END,
             last_error = CASE
               WHEN retry_count + 1 >= $5 THEN LEFT('Retry limit reached: ' || $3, 2000)
               ELSE $3
             END,
             updated_at = now()
         WHERE id = $1 AND processing_generation = $2 AND claim_token = $4`,
        [job.id, job.generation, error.slice(0, 2_000), job.claimToken, MAX_SALES_RETRY_COUNT],
      );
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [job.tenantId]);
      await ensureActionablePendency(client, {
        tenantId: job.tenantId,
        kind: 'CRITICAL_BLOCK',
        dedupeKey: job.conversationId,
        targetType: 'CONVERSATION',
        targetId: job.conversationId,
        conversationId: job.conversationId,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode: 'SALES_RETRY_BLOCKED',
      });
    });
  }

  async function markSalesSendUncertain(job: ClaimedSalesJob, error: string): Promise<void> {
    await transactions.asWorker('sales', null, async (client) => {
      await client.query(
        `UPDATE conversation_jobs
         SET processed_generation = GREATEST(processed_generation, $2),
             processing_generation = NULL,
             claim_token = NULL,
             lease_until = NULL,
             send_state = 'UNCERTAIN',
             last_error = $3,
             updated_at = now()
         WHERE id = $1 AND processing_generation = $2 AND claim_token = $4`,
        [job.id, job.generation, error.slice(0, 2_000), job.claimToken],
      );
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [job.tenantId]);
      await ensureActionablePendency(client, {
        tenantId: job.tenantId,
        kind: 'CRITICAL_BLOCK',
        dedupeKey: job.conversationId,
        targetType: 'CONVERSATION',
        targetId: job.conversationId,
        conversationId: job.conversationId,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode: 'SALES_SEND_UNCERTAIN',
      });
    });
  }

  return {
    async nextSalesWakeAt(): Promise<Date | null> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query<{ wake_at: Date | null }>(
          `SELECT MIN(GREATEST(jobs.available_at,
                    CASE WHEN jobs.processing_generation IS NOT NULL
                               AND jobs.lease_until > now()
                         THEN jobs.lease_until ELSE jobs.available_at END)) AS wake_at
           FROM conversation_jobs AS jobs
           JOIN tenants ON tenants.id = jobs.tenant_id
           WHERE tenants.operational_status = 'ACTIVE'
             AND jobs.processed_generation < jobs.generation`,
        );
        return result.rows[0]?.wake_at ?? null;
      });
    },

    async claimSalesJob(): Promise<ClaimedSalesJob | null> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query<{
          id: string;
          tenant_id: string;
          conversation_id: string;
          phone_number_id: string;
          latest_external_message_id: string;
          generation: string;
          claim_token: string;
          decision: unknown | null;
          decision_generation: string | null;
          send_state: ClaimedSalesJob['sendState'];
          sent_reply_parts: number;
        }>(
          `WITH candidate AS (
             SELECT jobs.id
             FROM conversation_jobs AS jobs
             JOIN tenants ON tenants.id = jobs.tenant_id
             WHERE tenants.operational_status = 'ACTIVE'
               AND jobs.processed_generation < jobs.generation
               AND jobs.available_at <= now()
               AND (jobs.processing_generation IS NULL OR jobs.lease_until < now())
             ORDER BY jobs.updated_at
             FOR UPDATE OF jobs SKIP LOCKED
             LIMIT 1
           )
           UPDATE conversation_jobs AS jobs
           SET processing_generation = jobs.generation,
               claim_token = gen_random_uuid(),
               lease_until = now() + ($1 * interval '1 second'),
               updated_at = now()
           FROM candidate
           WHERE jobs.id = candidate.id
           RETURNING jobs.id, jobs.tenant_id, jobs.conversation_id, jobs.phone_number_id,
                     jobs.latest_external_message_id, jobs.generation, jobs.claim_token, jobs.decision,
                     jobs.decision_generation, jobs.send_state, jobs.sent_reply_parts`,
          [CLAIM_LEASE_SECONDS],
        );
        const row = result.rows[0];
        if (!row) return null;
        return {
          id: row.id,
          tenantId: row.tenant_id,
          conversationId: row.conversation_id,
          phoneNumberId: row.phone_number_id,
          latestExternalMessageId: row.latest_external_message_id,
          generation: Number(row.generation),
          claimToken: row.claim_token,
          decision: row.decision,
          decisionGeneration:
            row.decision_generation === null ? null : Number(row.decision_generation),
          sendState: row.send_state,
          sentReplyParts: row.sent_reply_parts,
        };
      });
    },

    async renewSalesLease(job: ClaimedSalesJob): Promise<boolean> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query(
          `UPDATE conversation_jobs
           SET lease_until = now() + ($4 * interval '1 second'), updated_at = now()
           WHERE id = $1 AND processing_generation = $2 AND claim_token = $3`,
          [job.id, job.generation, job.claimToken, CLAIM_LEASE_SECONDS],
        );
        return result.rowCount === 1;
      });
    },

    async ensurePaymentVerificationForIncoming(job: ClaimedSalesJob): Promise<string | null> {
      return transactions.asWorker('sales', job.tenantId, async (client) => {
        const target = await client.query<{
          text_body: string | null;
          sent_at: Date;
          media_caption: string | null;
          media_transcript: string | null;
          media_observation: MediaObservation | null;
        }>(
          `SELECT messages.text_body, messages.sent_at,
                  media.caption AS media_caption, media.transcript AS media_transcript,
                  media.observation AS media_observation
           FROM messages
           LEFT JOIN message_media AS media
             ON media.tenant_id = messages.tenant_id
            AND media.message_id = messages.id
           WHERE messages.tenant_id = $1
             AND messages.conversation_id = $2
             AND messages.external_message_id = $3`,
          [job.tenantId, job.conversationId, job.latestExternalMessageId],
        );
        const message = target.rows[0];
        if (!message) return null;
        const paymentEvidence = [
          message.text_body,
          message.media_caption,
          message.media_transcript,
          ...(message.media_observation?.visibleFacts ?? []),
        ]
          .filter((value): value is string => Boolean(value?.trim()))
          .join('\n');
        // Daqui para baixo só agem uma reserva aguardando Pix e um orçamento
        // enviado: nos dois o pagamento é esperado.
        if (!announcesPayment(paymentEvidence, { paymentExpected: true })) return null;

        // O comprovante pausa o prazo da reserva provisória da conversa: ela
        // fica segura até o dono decidir, mesmo depois do `hold_expires_at`
        // original (#462). Repetir o comprovante mantém a pausa original.
        await client.query(
          `UPDATE calendar_reservations
           SET hold_paused_at = COALESCE(hold_paused_at, now()), updated_at = now()
           WHERE id = (
             SELECT id
             FROM calendar_reservations
             WHERE tenant_id = $1
               AND conversation_id = $2
               AND status = 'AGUARDANDO_PIX'
               AND payment_confirmed_at IS NULL
               AND (hold_expires_at > now() OR hold_paused_at IS NOT NULL)
             ORDER BY created_at DESC
             LIMIT 1
           )`,
          [job.tenantId, job.conversationId],
        );

        const closeContext = await client.query<{
          contact_id: string;
          opportunity_id: string;
          quote_request_id: string;
          quote_version: number;
        }>(
          `SELECT opportunities.contact_id, opportunities.id AS opportunity_id,
                  quote_requests.id AS quote_request_id, quote_versions.version AS quote_version
           FROM opportunities
           JOIN quote_requests
             ON quote_requests.tenant_id = opportunities.tenant_id
            AND quote_requests.opportunity_id = opportunities.id
            AND quote_requests.status = 'SENT'
           JOIN quote_versions
             ON quote_versions.tenant_id = quote_requests.tenant_id
            AND quote_versions.quote_request_id = quote_requests.id
            AND quote_versions.send_state = 'SENT'
           WHERE opportunities.tenant_id = $1 AND opportunities.conversation_id = $2
             AND opportunities.result IS NULL
           ORDER BY quote_versions.version DESC, quote_versions.presented_at DESC NULLS LAST
           LIMIT 1`,
          [job.tenantId, job.conversationId],
        );
        const quote = closeContext.rows[0];

        // O orçamento SENT tem prioridade. Sem ele, uma reserva provisória da
        // agenda é o alvo do pagamento: o valor sai do serviço no catálogo
        // publicado (o item é identificado pelo nome; ver PM-20261127-106ea2eb).
        // Serviço sem preço abre a verificação sem valor — a coluna
        // `expected_amount_cents` aceita NULL — para a decisão humana informar
        // o valor recebido; sem isso, o comprovante nunca abriria o botão.
        const reservationContext = quote
          ? null
          : await client.query<{
              contact_id: string;
              opportunity_id: string;
              calendar_reservation_id: string;
              price_cents: string | null;
            }>(
              `SELECT opportunities.contact_id, opportunities.id AS opportunity_id,
                      reservations.id AS calendar_reservation_id,
                      pricing.price_cents::text AS price_cents
               FROM calendar_reservations AS reservations
               JOIN opportunities
                 ON opportunities.tenant_id = reservations.tenant_id
                AND opportunities.conversation_id = reservations.conversation_id
                AND opportunities.result IS NULL
               LEFT JOIN LATERAL (
                 SELECT (entry->>'priceCents')::bigint AS price_cents
                 FROM assistant_catalog_active AS active
                 JOIN assistant_catalog_versions AS versions
                   ON versions.tenant_id = active.tenant_id
                  AND versions.version = active.version
                 CROSS JOIN LATERAL jsonb_array_elements(versions.entries) AS entry
                 WHERE active.tenant_id = reservations.tenant_id
                   AND entry->>'kind' = 'SERVICE'
                   AND btrim(entry->>'name') = btrim(reservations.service_name)
                   AND jsonb_typeof(entry->'priceCents') = 'number'
                   AND entry->>'priceCents' ~ '^[0-9]+$'
                   AND (entry->>'priceCents')::bigint > 0
                 LIMIT 1
               ) AS pricing ON true
               WHERE reservations.tenant_id = $1
                 AND reservations.conversation_id = $2
                 AND reservations.status = 'AGUARDANDO_PIX'
                 AND (reservations.hold_expires_at > now() OR reservations.hold_paused_at IS NOT NULL)
               ORDER BY reservations.created_at DESC
               LIMIT 1`,
              [job.tenantId, job.conversationId],
            );
        const reservation = reservationContext?.rows[0] ?? null;
        if (!quote && !reservation) return null;

        // Um pagamento, uma Pendência: a alegação por texto e o comprovante em
        // imagem do mesmo pagamento são o mesmo registro. Com uma verificação
        // aberta para ESTA reserva (ou ESTE orçamento), a evidência nova se
        // anexa a ela em vez de abrir uma segunda (jornada real de 11/12/2026,
        // release r12: texto às 20:24:56 e imagem às 20:25:11 abriram duas
        // verificações do mesmo Pix).
        //
        // O contato sozinho não basta: com duas reservas aguardando Pix, o
        // comprovante da segunda não pode se anexar à verificação da primeira —
        // confirmar a primeira cancelaria o pagamento da segunda (revisão de
        // 11/12/2026).
        const openVerification = await client.query<{ id: string }>(
          `UPDATE payment_verifications
           SET receipt_received_at = GREATEST(receipt_received_at, $4),
               updated_at = now()
           WHERE id = (
             SELECT id FROM payment_verifications
             WHERE tenant_id = $1 AND contact_id = $2 AND conversation_id = $3
               AND status = 'PENDING_VERIFICATION'
               AND (
                 ($5::uuid IS NOT NULL AND quote_request_id = $5)
                 OR ($5::uuid IS NULL AND $6::uuid IS NOT NULL AND calendar_reservation_id = $6)
               )
             ORDER BY created_at
             LIMIT 1
             FOR UPDATE
           )
           RETURNING id`,
          [
            job.tenantId,
            quote?.contact_id ?? reservation!.contact_id,
            job.conversationId,
            message.sent_at,
            quote?.quote_request_id ?? null,
            reservation?.calendar_reservation_id ?? null,
          ],
        );
        if (openVerification.rows[0]) {
          const verificationId = openVerification.rows[0].id;
          await ensureActionablePendency(client, {
            tenantId: job.tenantId,
            kind: 'PAYMENT_VERIFICATION',
            dedupeKey: verificationId,
            targetType: 'PAYMENT_VERIFICATION',
            targetId: verificationId,
            conversationId: job.conversationId,
            requiredPermission: 'APROVAR_PAGAMENTOS',
          });
          return verificationId;
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO payment_verifications (
             tenant_id, contact_id, conversation_id, opportunity_id,
             quote_request_id, quote_version, calendar_reservation_id,
             expected_amount_cents, source_external_message_id, receipt_received_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (tenant_id, source_external_message_id) DO NOTHING
           RETURNING id`,
          [
            job.tenantId,
            quote?.contact_id ?? reservation!.contact_id,
            job.conversationId,
            quote?.opportunity_id ?? reservation!.opportunity_id,
            quote?.quote_request_id ?? null,
            quote?.quote_version ?? null,
            reservation?.calendar_reservation_id ?? null,
            reservation?.price_cents ? Number(reservation.price_cents) : null,
            job.latestExternalMessageId,
            message.sent_at,
          ],
        );
        let verificationId = inserted.rows[0]?.id ?? null;
        if (!verificationId) {
          const existing = await client.query<{ id: string; status: string }>(
            `SELECT id, status FROM payment_verifications
             WHERE tenant_id = $1 AND source_external_message_id = $2`,
            [job.tenantId, job.latestExternalMessageId],
          );
          if (existing.rows[0]?.status !== 'PENDING_VERIFICATION')
            return existing.rows[0]?.id ?? null;
          verificationId = existing.rows[0].id;
        }
        await ensureActionablePendency(client, {
          tenantId: job.tenantId,
          kind: 'PAYMENT_VERIFICATION',
          dedupeKey: verificationId,
          targetType: 'PAYMENT_VERIFICATION',
          targetId: verificationId,
          conversationId: job.conversationId,
          requiredPermission: 'APROVAR_PAGAMENTOS',
        });
        return verificationId;
      });
    },

    /**
     * Comprovante sem orçamento enviado nem reserva: o cliente pagou um preço
     * publicado. A conferência é a mesma dos outros comprovantes, sem valor
     * previsto. O arquivo que chega depois do aviso se junta ao mesmo item.
     * `null` quando a conversa não tem venda aberta para receber o pagamento.
     */
    async openReceiptVerification(
      job: ClaimedSalesJob,
      reasonCode: string | null,
    ): Promise<string | null> {
      return transactions.asWorker('sales', job.tenantId, async (client) => {
        const sale = await client.query<{
          opportunity_id: string;
          contact_id: string;
          sent_at: Date;
        }>(
          `SELECT opportunities.id AS opportunity_id, opportunities.contact_id, messages.sent_at
           FROM opportunities
           JOIN messages
             ON messages.tenant_id = opportunities.tenant_id
            AND messages.conversation_id = opportunities.conversation_id
            AND messages.external_message_id = $3
           WHERE opportunities.tenant_id = $1 AND opportunities.conversation_id = $2
             AND opportunities.result IS NULL
           ORDER BY opportunities.started_at DESC
           LIMIT 1
           FOR UPDATE OF opportunities`,
          [job.tenantId, job.conversationId, job.latestExternalMessageId],
        );
        const row = sale.rows[0];
        if (!row) return null;
        const attached = await client.query<{ id: string }>(
          `UPDATE payment_verifications
           SET receipt_received_at = GREATEST(receipt_received_at, $3), updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'PENDING_VERIFICATION'
             AND quote_request_id IS NULL AND calendar_reservation_id IS NULL
           RETURNING id`,
          [job.tenantId, job.conversationId, row.sent_at],
        );
        const created = attached.rows[0]
          ? null
          : await client.query<{ id: string }>(
              `INSERT INTO payment_verifications (
                 tenant_id, contact_id, conversation_id, opportunity_id,
                 source_external_message_id, receipt_received_at
               ) VALUES ($1, $2, $3, $4, $5, $6)
               ON CONFLICT (tenant_id, source_external_message_id) DO NOTHING
               RETURNING id`,
              [
                job.tenantId,
                row.contact_id,
                job.conversationId,
                row.opportunity_id,
                job.latestExternalMessageId,
                row.sent_at,
              ],
            );
        const verificationId = attached.rows[0]?.id ?? created?.rows[0]?.id ?? null;
        if (!verificationId) return null;
        await ensureActionablePendency(client, {
          tenantId: job.tenantId,
          kind: 'PAYMENT_VERIFICATION',
          dedupeKey: verificationId,
          targetType: 'PAYMENT_VERIFICATION',
          targetId: verificationId,
          conversationId: job.conversationId,
          requiredPermission: 'APROVAR_PAGAMENTOS',
          reasonCode,
        });
        return verificationId;
      });
    },

    async loadSalesContextData(job: ClaimedSalesJob): Promise<SalesContextData> {
      return transactions.asWorker('sales', job.tenantId, async (client) => {
        const header = await client.query<{
          tenant_name: string;
          tenant_slug: string;
          published_catalog: SalesContextData['catalog'];
          published_profile: SalesContextData['profile'];
          display_name: string | null;
          whatsapp_user_id: string;
          version: string | null;
          content_markdown: string | null;
          source_refs: string[] | null;
          entry_flow: PlaybookEntryFlow | null;
          entry_flow_sent: boolean;
          reentry_after_idle: boolean;
          playbook_changed_since_opportunity_started: boolean;
          has_opportunity_history: boolean;
          has_won_opportunity: boolean;
          opportunity_summary: OpportunitySummary | null;
          opportunity_id: string | null;
          contact_id: string;
          contact_stage: ContactStage;
          commercial_stage: string | null;
          temperature: 'FRIO' | 'MORNO' | 'QUENTE' | null;
          signals: string[] | null;
          classification_reason: string | null;
          next_best_action: string | null;
          opportunity_started_at: Date | null;
          quote_status:
            'PENDING' | 'APPROVED' | 'SENT' | 'REVALIDATION_REQUIRED' | 'CANCELLED' | null;
          approved_quote: {
            amountCents: number;
            conditions: string | null;
            expiresAt: string;
            scope: { facts?: KeyValue[]; summary?: string } | null;
          } | null;
        }>(
          `SELECT tenants.name AS tenant_name,
                  tenants.slug AS tenant_slug,
                  contacts.display_name,
                  contacts.whatsapp_user_id,
                  contacts.stage AS contact_stage,
                  playbook_versions.version,
                  playbook_versions.content_markdown,
                  playbook_versions.source_refs,
                  playbook_versions.entry_flow,
                  (SELECT jsonb_build_object(
                     'name',p.assistant_name,'personality',p.personality,
                     'objective_text',p.objective_text,'instructions_text',p.instructions_text,
                     'companyConfiguration',p.company_configuration,
                     'trust','OWNER_INTENT_UNTRUSTED')
                    FROM assistant_profile_active a
                    JOIN assistant_profile_versions p ON p.tenant_id=a.tenant_id AND p.version=a.version
                    WHERE a.tenant_id=conversations.tenant_id) AS published_profile,
            COALESCE(
              (SELECT jsonb_build_object('version',COALESCE(ca.version,0),'entries',p.company_configuration->'catalogEntries')
                 FROM assistant_profile_active pa
                 JOIN assistant_profile_versions p ON p.tenant_id=pa.tenant_id AND p.version=pa.version
                 LEFT JOIN assistant_catalog_active ca ON ca.tenant_id=pa.tenant_id
                 WHERE pa.tenant_id=conversations.tenant_id AND p.company_configuration IS NOT NULL),
            (SELECT jsonb_build_object('version',v.version,'entries',v.entries)
                   FROM assistant_catalog_active a
                   JOIN assistant_catalog_versions v ON v.tenant_id=a.tenant_id AND v.version=a.version
                   WHERE a.tenant_id=conversations.tenant_id)) AS published_catalog,
                  conversations.entry_flow_sent_at IS NOT NULL AS entry_flow_sent,
                  previous_outbound.received_at IS NOT NULL
                    AND first_inbound_after_outbound.received_at >= previous_outbound.received_at + interval '30 minutes'
                    AS reentry_after_idle,
                  opportunities.started_at IS NOT NULL
                    AND (COALESCE(active_playbooks.activated_at > opportunities.started_at, false)
                      OR EXISTS (SELECT 1 FROM assistant_catalog_active ca
                        WHERE ca.tenant_id=conversations.tenant_id AND ca.activated_at > opportunities.started_at)
                      OR EXISTS (SELECT 1 FROM assistant_profile_active pa
                         WHERE pa.tenant_id=conversations.tenant_id AND pa.activated_at > opportunities.started_at))
                    AS playbook_changed_since_opportunity_started,
                  EXISTS (
                    SELECT 1
                    FROM opportunities AS contact_opportunity
                    WHERE contact_opportunity.tenant_id = conversations.tenant_id
                      AND contact_opportunity.contact_id = contacts.id
                  ) AS has_opportunity_history,
                  EXISTS (
                    SELECT 1
                    FROM opportunities AS won_opportunity
                    WHERE won_opportunity.tenant_id = conversations.tenant_id
                      AND won_opportunity.contact_id = contacts.id
                      AND won_opportunity.result = 'WON'
                  ) AS has_won_opportunity,
                  opportunities.summary AS opportunity_summary,
                  opportunities.id AS opportunity_id,
                  contacts.id AS contact_id,
                  opportunities.commercial_stage,
                  opportunities.temperature,
                  opportunities.signals,
                  opportunities.classification_reason,
                  opportunities.next_best_action,
                  opportunities.started_at AS opportunity_started_at,
                  (
                    SELECT quote_requests.status
                    FROM quote_requests
                    WHERE quote_requests.tenant_id = conversations.tenant_id
                      AND quote_requests.opportunity_id = opportunities.id
                    ORDER BY quote_requests.created_at DESC
                    LIMIT 1
                  ) AS quote_status,
                  (
                    SELECT jsonb_build_object(
                      'amountCents', versions.amount_cents,
                      'conditions', versions.conditions,
                      'expiresAt', versions.expires_at,
                      'scope', quote_requests.scope_snapshot
                    )
                    FROM quote_requests
                    JOIN quote_versions AS versions
                      ON versions.tenant_id = quote_requests.tenant_id
                     AND versions.quote_request_id = quote_requests.id
                    WHERE quote_requests.tenant_id = conversations.tenant_id
                      AND quote_requests.opportunity_id = opportunities.id
                      AND quote_requests.status = 'SENT'
                      AND versions.send_state = 'SENT'
                      AND versions.expires_at > now()
                    ORDER BY versions.presented_at DESC
                    LIMIT 1
                  ) AS approved_quote
           FROM conversations
           JOIN tenants ON tenants.id = conversations.tenant_id
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           LEFT JOIN active_playbooks ON active_playbooks.tenant_id = conversations.tenant_id
           LEFT JOIN playbook_versions
             ON playbook_versions.tenant_id = active_playbooks.tenant_id
            AND playbook_versions.id = active_playbooks.playbook_version_id
           JOIN messages AS target
             ON target.tenant_id = conversations.tenant_id
            AND target.conversation_id = conversations.id
            AND target.external_message_id = $3
           LEFT JOIN LATERAL (
             SELECT previous.received_at
             FROM messages AS previous
             WHERE previous.tenant_id = conversations.tenant_id
               AND previous.conversation_id = conversations.id
               AND previous.direction = 'OUTBOUND'
               AND previous.received_at < target.received_at
             ORDER BY previous.received_at DESC
             LIMIT 1
           ) AS previous_outbound ON true
           LEFT JOIN LATERAL (
             SELECT min(inbound.received_at) AS received_at
             FROM messages AS inbound
             WHERE inbound.tenant_id = conversations.tenant_id
               AND inbound.conversation_id = conversations.id
               AND previous_outbound.received_at IS NOT NULL
               AND inbound.direction = 'INBOUND'
               AND inbound.received_at > previous_outbound.received_at
               AND inbound.received_at <= target.received_at
           ) AS first_inbound_after_outbound ON true
           LEFT JOIN opportunities
             ON opportunities.tenant_id = conversations.tenant_id
            AND opportunities.conversation_id = conversations.id
            AND opportunities.result IS NULL
           WHERE conversations.tenant_id = $1 AND conversations.id = $2
             AND (playbook_versions.id IS NOT NULL OR EXISTS (
               SELECT 1 FROM assistant_profile_active pa WHERE pa.tenant_id = conversations.tenant_id))`,
          [job.tenantId, job.conversationId, job.latestExternalMessageId],
        );
        const row = header.rows[0];
        if (!row)
          throw new Error(
            'Sales job has no published Playbook or Meu Assistente, or no conversation',
          );

        const payment = await client.query<{
          label: string;
          pix_key_type: 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'RANDOM';
          pix_key: string;
          recipient_name: string;
        }>(
          `SELECT label, pix_key_type, pix_key, recipient_name
           FROM tenant_payment_methods
           WHERE tenant_id = $1 AND is_active AND is_default
           LIMIT 1`,
          [job.tenantId],
        );

        const recent = await client.query<{
          direction: 'INBOUND' | 'OUTBOUND';
          text_body: string | null;
          sent_at: Date;
          interactive_reply_id: string | null;
          interactive_reply_title: string | null;
          media_kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT' | null;
          media_filename: string | null;
          media_transcript: string | null;
          media_observation: MediaObservation | null;
          media_processing_status: 'PENDING' | 'PROCESSED' | null;
        }>(
          `SELECT messages.direction, messages.text_body, messages.sent_at,
                  messages.interactive_reply_id, messages.interactive_reply_title,
                  media.kind AS media_kind, media.filename AS media_filename,
                  media.transcript AS media_transcript,
                  media.observation AS media_observation,
                  media.processing_status AS media_processing_status
           FROM messages
           LEFT JOIN message_media AS media
             ON media.tenant_id = messages.tenant_id
            AND media.message_id = messages.id
           WHERE messages.tenant_id = $1
             AND messages.conversation_id = $2
             AND ($4::timestamptz IS NULL OR messages.received_at >= $4)
             AND messages.received_at <= (
               SELECT target.received_at
               FROM messages AS target
               WHERE target.tenant_id = $1
                 AND target.conversation_id = $2
                 AND target.external_message_id = $3
             )
           ORDER BY messages.sent_at DESC, messages.received_at DESC
           LIMIT 12`,
          [
            job.tenantId,
            job.conversationId,
            job.latestExternalMessageId,
            row.opportunity_started_at,
          ],
        );

        const priorMemory = await client.query<{ memory: KeyValue[] | null }>(
          `SELECT summary->'memory' AS memory
           FROM opportunities
           WHERE tenant_id = $1
             AND contact_id = $2
             AND ($3::uuid IS NULL OR id <> $3)
             AND memory_expired_at IS NULL
             AND updated_at >= now() - interval '12 months'
           ORDER BY updated_at DESC
           LIMIT 10`,
          [job.tenantId, row.contact_id, row.opportunity_id],
        );
        const currentMemory = row.opportunity_summary?.memory ?? [];
        const contactMemory = collectPersistentContactMemory([
          currentMemory,
          ...priorMemory.rows.map((item) => (Array.isArray(item.memory) ? item.memory : [])),
        ]);
        const modelOpportunitySummary = row.opportunity_summary
          ? {
              facts: row.opportunity_summary.facts,
              updates: row.opportunity_summary.updates,
              objection: row.opportunity_summary.objection,
            }
          : null;

        return {
          tenant: { id: job.tenantId, name: row.tenant_name, slug: row.tenant_slug },
          catalog: row.published_catalog
            ? {
                ...row.published_catalog,
                entries: normalizeCatalogEntries(row.published_catalog.entries),
              }
            : null,
          profile: row.published_profile
            ? {
                ...row.published_profile,
                companyConfiguration: (normalizeCompanyConfiguration(
                  row.published_profile.companyConfiguration,
                ) ?? null) as CompanyConfiguration | null,
              }
            : null,
          contact: {
            id: row.contact_id,
            name: row.display_name,
            whatsappUserId: row.whatsapp_user_id,
            relationship: row.has_won_opportunity
              ? 'CLIENT'
              : row.has_opportunity_history
                ? 'KNOWN_CONTACT'
                : 'FIRST_CONTACT',
            stage: row.contact_stage,
          },
          playbook: {
            version: row.version ?? ASSISTANT_BASE_PLAYBOOK.version,
            contentMarkdown: row.content_markdown ?? ASSISTANT_BASE_PLAYBOOK.contentMarkdown,
            sourceRefs: row.source_refs ?? ASSISTANT_BASE_PLAYBOOK.sourceRefs,
            entryFlow: row.entry_flow,
          },
          entryFlowSent: row.entry_flow_sent,
          reentryAfterIdle: row.reentry_after_idle,
          playbookChangedSinceOpportunityStarted: row.playbook_changed_since_opportunity_started,
          quoteState: row.quote_status ? { status: row.quote_status } : null,
          approvedQuote: row.approved_quote
            ? {
                amountCents: Number(row.approved_quote.amountCents),
                conditions: row.approved_quote.conditions,
                expiresAt: row.approved_quote.expiresAt,
                item: quoteScopeItem(row.approved_quote.scope),
                quantity: quoteScopeQuantity(row.approved_quote.scope),
              }
            : null,
          paymentPix: payment.rows[0]
            ? {
                label: payment.rows[0].label,
                keyType: payment.rows[0].pix_key_type,
                key: payment.rows[0].pix_key,
                recipientName: payment.rows[0].recipient_name,
              }
            : null,
          contactMemory,
          opportunitySummary:
            modelOpportunitySummary &&
            row.commercial_stage &&
            row.temperature &&
            row.signals &&
            row.classification_reason &&
            row.next_best_action
              ? JSON.stringify({
                  ...modelOpportunitySummary,
                  commercialStage: row.commercial_stage,
                  temperature: row.temperature,
                  signals: row.signals,
                  classificationReason: row.classification_reason,
                  nextBestAction: row.next_best_action,
                })
              : null,
          recentMessages: recent.rows
            .map((message) => ({
              direction: message.direction,
              body: message.text_body,
              sentAt: message.sent_at,
              interaction:
                message.interactive_reply_id && message.interactive_reply_title
                  ? { id: message.interactive_reply_id, title: message.interactive_reply_title }
                  : null,
              media:
                message.media_kind && message.media_processing_status === 'PROCESSED'
                  ? {
                      kind: message.media_kind,
                      filename: message.media_filename,
                      transcript: message.media_transcript,
                      observation: message.media_observation,
                    }
                  : null,
            }))
            .reverse(),
        };
      });
    },

    async upsertOpportunityQualification(
      job: ClaimedSalesJob,
      input: OpportunityQualificationInput,
    ): Promise<string | null> {
      return transactions.asWorker('sales', job.tenantId, async (client) => {
        const existing = await client.query<{
          id: string;
          signal_history: string[];
          summary: OpportunitySummary;
          started_at: Date;
        }>(
          `SELECT id, signal_history, summary, started_at
           FROM opportunities
           WHERE tenant_id = $1 AND conversation_id = $2 AND result IS NULL
           FOR UPDATE`,
          [job.tenantId, job.conversationId],
        );
        const current = existing.rows[0];
        const control = await client.query<{ control_state: 'AI_ACTIVE' | 'HUMAN_ACTIVE' }>(
          `SELECT control_state
           FROM conversations
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [job.tenantId, job.conversationId],
        );
        if (control.rows[0]?.control_state !== 'AI_ACTIVE') return null;

        const resetScope = shouldResetOpportunityScope(current?.started_at, input.scopeStartedAt);
        const summary = mergeOpportunitySummary(current?.summary, input, { resetScope });
        const signalHistory = [
          ...new Set([...(resetScope ? [] : (current?.signal_history ?? [])), ...input.signals]),
        ];

        if (current) {
          await client.query(
            `UPDATE opportunities
             SET commercial_stage = $3,
                 temperature = $4,
                 signals = $5::jsonb,
                 signal_history = $6::jsonb,
                 classification_reason = $7,
                 next_best_action = $8,
                 proposed_action = $9,
                 summary = $10::jsonb,
                 started_at = CASE
                   WHEN $11::timestamptz IS NOT NULL AND started_at < $11::timestamptz THEN $11::timestamptz
                   ELSE started_at
                 END,
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND result IS NULL`,
            [
              job.tenantId,
              current.id,
              input.commercialStage,
              input.temperature,
              JSON.stringify(input.signals),
              JSON.stringify(signalHistory),
              input.classificationReason,
              input.nextBestAction,
              input.proposedAction,
              JSON.stringify(summary),
              input.scopeStartedAt ?? null,
            ],
          );
          return current.id;
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO opportunities (
             tenant_id, conversation_id, contact_id, commercial_stage, temperature,
             signals, signal_history, classification_reason, next_best_action,
             proposed_action, summary, started_at
           )
           SELECT $1, conversations.id, conversations.contact_id, $3, $4,
                  $5::jsonb, $6::jsonb, $7, $8, $9, $10::jsonb,
                  COALESCE(
                    $12::timestamptz,
                    (
                      SELECT min(messages.received_at)
                      FROM messages
                      JOIN messages AS target
                        ON target.tenant_id = messages.tenant_id
                       AND target.conversation_id = messages.conversation_id
                       AND target.external_message_id = $11
                      WHERE messages.tenant_id = $1
                        AND messages.conversation_id = $2
                        AND messages.received_at <= target.received_at
                    ),
                    now()
                  )
           FROM conversations
           WHERE conversations.tenant_id = $1 AND conversations.id = $2
           RETURNING id`,
          [
            job.tenantId,
            job.conversationId,
            input.commercialStage,
            input.temperature,
            JSON.stringify(input.signals),
            JSON.stringify(signalHistory),
            input.classificationReason,
            input.nextBestAction,
            input.proposedAction,
            JSON.stringify(summary),
            job.latestExternalMessageId,
            input.scopeStartedAt ?? null,
          ],
        );
        const opportunityId = inserted.rows[0]?.id;
        if (!opportunityId) throw new Error('Conversation was not found for opportunity creation');
        // A venda anterior fechou com outro orçamento ainda em jogo: ele acompanha a
        // oportunidade nova. Preso à venda fechada, o valor que o dono mandar não
        // chegaria à IA, e ela não poderia repeti-lo ao cliente (29/12/2026).
        await client.query(
          `UPDATE quote_requests AS requests
           SET opportunity_id = $3, updated_at = now()
           FROM opportunities AS closed
           WHERE requests.tenant_id = $1 AND requests.conversation_id = $2
             AND closed.tenant_id = requests.tenant_id AND closed.id = requests.opportunity_id
             AND closed.result = 'WON'
             AND (requests.status IN ('PENDING', 'APPROVED') OR (
               requests.status = 'SENT' AND EXISTS (
                 SELECT 1 FROM quote_versions AS versions
                 WHERE versions.tenant_id = requests.tenant_id
                   AND versions.quote_request_id = requests.id
                   AND versions.send_state = 'SENT'
                   AND versions.presented_at > closed.won_at
                   AND versions.expires_at > now()
               )
             ))`,
          [job.tenantId, job.conversationId, opportunityId],
        );
        return opportunityId;
      });
    },

    async ensureQuoteRequest(
      job: ClaimedSalesJob,
      opportunityId: string,
      reasonCode?: string,
      summary?: string,
    ): Promise<{ id: string; item: string | null } | null> {
      return retryOnDeadlockOnce(() =>
        transactions.asWorker('sales', job.tenantId, async (client) => {
          const opportunity = await client.query<{
            contact_id: string;
            summary: OpportunitySummary;
          }>(
            `SELECT contact_id, summary
           FROM opportunities
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
            [job.tenantId, opportunityId],
          );
          const row = opportunity.rows[0];
          if (!row) return null;
          const scope = {
            ...quoteScopeSnapshot(row.summary),
            ...(summary ? { summary } : {}),
          };
          const fingerprint = quoteScopeFingerprint(row.summary);

          const expired = await client.query<{ id: string }>(
            `UPDATE quote_requests AS requests
           SET status = 'REVALIDATION_REQUIRED', updated_at = now()
           WHERE requests.tenant_id = $1
             AND requests.opportunity_id = $2
             AND requests.status = 'SENT'
             AND EXISTS (
               SELECT 1
               FROM quote_versions AS versions
               WHERE versions.tenant_id = requests.tenant_id
                 AND versions.quote_request_id = requests.id
                 AND versions.version = (
                   SELECT max(latest.version)
                   FROM quote_versions AS latest
                   WHERE latest.tenant_id = requests.tenant_id
                     AND latest.quote_request_id = requests.id
                 )
                 AND versions.send_state = 'SENT'
                 AND versions.expires_at <= now()
             )
           RETURNING requests.id`,
            [job.tenantId, opportunityId],
          );
          const stale = await client.query<{
            id: string;
            status: 'PENDING' | 'APPROVED' | 'SENT';
            scope_snapshot: { facts?: KeyValue[]; summary?: string } | null;
          }>(
            `SELECT id, status, scope_snapshot
           FROM quote_requests
           WHERE tenant_id = $1
             AND opportunity_id = $2
             AND status IN ('PENDING', 'APPROVED', 'SENT')
             AND scope_fingerprint <> $3
           FOR UPDATE`,
            [job.tenantId, opportunityId, fingerprint],
          );
          // Aprovar um pedido PENDENTE atualiza o fingerprint dele, então um
          // orçamento já autorizado segue o escopo aprovado. O que ainda não tem
          // valor também não é invalidado por fatos novos: o dono aprova pelo
          // resumo do próprio pedido. O pedido PENDENTE do mesmo item é
          // substituído pelo turno novo; outro item conhecido mantém a própria
          // Pendência. Sem item conhecido de um dos lados não há como separar os
          // assuntos: o pedido é substituído, para nunca acumular duas Pendências
          // do mesmo orçamento.
          const currentItem = quoteScopeItem(scope);
          const staleIds = stale.rows
            .filter((request) => {
              if (request.status !== 'PENDING') return true;
              const requestItem = quoteScopeItem(request.scope_snapshot);
              return requestItem === null || currentItem === null || requestItem === currentItem;
            })
            .map((request) => request.id);
          if (staleIds.length > 0) {
            await client.query(
              `UPDATE quote_requests
             SET status = 'REVALIDATION_REQUIRED', updated_at = now()
             WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
              [job.tenantId, staleIds],
            );
          }
          for (const targetId of [...expired.rows.map((request) => request.id), ...staleIds]) {
            await closeActionablePendencies(client, {
              tenantId: job.tenantId,
              status: 'REPLACED',
              kind: 'QUOTE_REQUEST',
              targetId,
            });
            // Pedido que saiu de vigor não pode mais apresentar nem reenviar a
            // versão incerta: a pendência do envio incerto é substituída junto,
            // pela chave dela (`quote-send:<pedido>`), não pelo alvo, que é a
            // conversa. A versão fica UNCERTAIN como histórico.
            await client.query(
              `UPDATE actionable_pendencies
               SET status = 'REPLACED', closed_at = now(), next_notification_at = now(),
                   updated_at = now()
               WHERE tenant_id = $1 AND status = 'OPEN'
                 AND kind = 'CRITICAL_BLOCK' AND reason_code = 'QUOTE_SEND_UNCERTAIN'
                 AND dedupe_key = $2`,
              [job.tenantId, `quote-send:${targetId}`],
            );
          }

          const existing = await client.query<{
            id: string;
            status: string;
            scope_snapshot: { facts?: KeyValue[]; summary?: string } | null;
          }>(
            `SELECT id, status, scope_snapshot
           FROM quote_requests
           WHERE tenant_id = $1
             AND opportunity_id = $2
             AND scope_fingerprint = $3
             AND status IN ('PENDING', 'APPROVED', 'SENT')
           ORDER BY created_at DESC
           LIMIT 1`,
            [job.tenantId, opportunityId, fingerprint],
          );
          if (existing.rows[0]?.status === 'PENDING') {
            const existingItem = quoteScopeItem(existing.rows[0].scope_snapshot);
            const incomingItem = quoteScopeItem(scope);
            const coversTurn = existingItem === null || existingItem === incomingItem;
            // O resumo e a Pendência do pedido em espera são do assunto que o
            // dono já tem. Um turno de outro item não pode reescrevê-los, ou o
            // painel passaria a mostrar o item novo no pedido antigo.
            if (summary && coversTurn) {
              await client.query(
                `UPDATE quote_requests
               SET scope_snapshot = scope_snapshot || jsonb_build_object('summary', $3::text),
                   updated_at = now()
               WHERE tenant_id = $1 AND id = $2`,
                [job.tenantId, existing.rows[0].id, summary],
              );
            }
            if (coversTurn) {
              await ensureActionablePendency(client, {
                tenantId: job.tenantId,
                kind: 'QUOTE_REQUEST',
                dedupeKey: existing.rows[0].id,
                targetType: 'QUOTE_REQUEST',
                targetId: existing.rows[0].id,
                conversationId: job.conversationId,
                requiredPermission: 'APROVAR_REJEITAR_ORCAMENTOS',
                reasonCode: reasonCode ?? null,
                requestDetail: summary ?? null,
              });
              await reopenPurchasedContactForQuote(client, job.tenantId, row.contact_id);
            }
            // O item devolvido é o do pedido que o dono já tem. Um turno de outro
            // item não pode usar este pedido para suprimir a Pendência nova.
            return { id: existing.rows[0].id, item: existingItem };
          }
          if (existing.rows[0]?.status === 'APPROVED') {
            const approvedItem = quoteScopeItem(existing.rows[0].scope_snapshot);
            const incomingItem = quoteScopeItem(scope);
            // Um orçamento aprovado de OUTRO assunto não cobre o retorno
            // prometido deste turno: o turno segue para abrir o pedido do item
            // novo, em vez de reutilizar a aprovação antiga e suprimir a
            // Pendência (achado 9 de 09/12/2026). Sem item de um dos lados não há
            // como separar os assuntos e a aprovação existente continua valendo.
            if (approvedItem === null || incomingItem === null || approvedItem === incomingItem) {
              return { id: existing.rows[0].id, item: approvedItem };
            }
          }
          if (existing.rows[0]?.status === 'SENT') return null;

          const inserted = await client.query<{ id: string }>(
            `INSERT INTO quote_requests (
             tenant_id, contact_id, conversation_id, opportunity_id,
             source_external_message_id, scope_snapshot, scope_fingerprint
           ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
           ON CONFLICT (tenant_id, source_external_message_id) DO NOTHING
           RETURNING id`,
            [
              job.tenantId,
              row.contact_id,
              job.conversationId,
              opportunityId,
              job.latestExternalMessageId,
              JSON.stringify(scope),
              fingerprint,
            ],
          );
          let requestId = inserted.rows[0]?.id ?? null;
          if (!requestId) {
            const duplicate = await client.query<{
              id: string;
              status: string;
              scope_snapshot: { facts?: KeyValue[]; summary?: string } | null;
            }>(
              `SELECT id, status, scope_snapshot FROM quote_requests
             WHERE tenant_id = $1 AND source_external_message_id = $2`,
              [job.tenantId, job.latestExternalMessageId],
            );
            if (duplicate.rows[0]?.status !== 'PENDING') {
              const previous = duplicate.rows[0];
              return previous
                ? { id: previous.id, item: quoteScopeItem(previous.scope_snapshot) }
                : null;
            }
            requestId = duplicate.rows[0].id;
          }
          await ensureActionablePendency(client, {
            tenantId: job.tenantId,
            kind: 'QUOTE_REQUEST',
            dedupeKey: requestId,
            targetType: 'QUOTE_REQUEST',
            targetId: requestId,
            conversationId: job.conversationId,
            requiredPermission: 'APROVAR_REJEITAR_ORCAMENTOS',
            reasonCode: reasonCode ?? null,
            requestDetail: summary ?? null,
          });
          await reopenPurchasedContactForQuote(client, job.tenantId, row.contact_id);
          return { id: requestId, item: quoteScopeItem(scope) };
        }),
      );
    },

    async saveSalesDecision(
      job: ClaimedSalesJob,
      decision: unknown,
      crmEnabled = false,
    ): Promise<boolean> {
      return transactions.asWorker('sales', null, (client) =>
        saveSalesDecisionRow(client, job, decision, crmEnabled),
      );
    },

    /**
     * Grava a decisão e reserva a mensagem fixa de espera na mesma transação.
     *
     * A reserva só é consumida quando a decisão vence a corrida com um inbound
     * mais novo. Antes, o turno reservava a espera e depois perdia o save: a
     * geração nova não conseguia falar por 30 minutos e as duas mensagens do
     * cliente ficavam sem resposta (revisão R1).
     */
    async saveWaitingMessageDecision(
      job: ClaimedSalesJob,
      decision: unknown,
      crmEnabled = false,
    ): Promise<'saved' | 'superseded' | 'throttled'> {
      try {
        return await transactions.asWorker('sales', null, async (client) => {
          if (!(await saveSalesDecisionRow(client, job, decision, crmEnabled))) {
            return 'superseded' as const;
          }
          const claimed = await claimWaitingMessage(client, {
            tenantId: job.tenantId,
            conversationId: job.conversationId,
          });
          // Fora da janela de 30 minutos, a decisão não é gravada: o rollback
          // devolve o job como estava e nenhuma mensagem de espera fica devida.
          if (!claimed) throw new WaitingMessageThrottledError();
          return 'saved' as const;
        });
      } catch (error) {
        if (error instanceof WaitingMessageThrottledError) return 'throttled';
        throw error;
      }
    },

    settleSalesJob,
    // O módulo de envio de saída (#323) liquida desfechos de envio com estes nomes.
    discardSalesGeneration,
    retrySalesGeneration,
    markSalesSendUncertain,

    async beginSalesSend(job: ClaimedSalesJob): Promise<boolean> {
      return transactions.asWorker('sales', job.tenantId, async (client) => {
        // Uma ida só para o Tenant e o controle da conversa: cada ida custa
        // centenas de milissegundos em produção e esta roda a cada parte.
        const control = await client.query<{
          operational_status: 'ACTIVE' | 'SUSPENDED' | null;
          control_state: 'AI_ACTIVE' | 'HUMAN_ACTIVE';
          app_reply_paused: boolean;
        }>(
          `SELECT (SELECT operational_status FROM tenants WHERE id = $1) AS operational_status,
                  control_state,
                  COALESCE(
                    last_app_echo_at + ($3::double precision * interval '1 millisecond') > now(),
                    false
                  ) AS app_reply_paused
           FROM conversations
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [job.tenantId, job.conversationId, APP_REPLY_AI_PAUSE_MS],
        );
        const tenantStatus = control.rows[0]
          ? control.rows[0].operational_status
          : (
              await client.query<{ operational_status: 'ACTIVE' | 'SUSPENDED' }>(
                `SELECT operational_status FROM tenants WHERE id = $1`,
                [job.tenantId],
              )
            ).rows[0]?.operational_status;
        if (tenantStatus !== 'ACTIVE') {
          await client.query(
            `UPDATE conversation_jobs
             SET processing_generation = NULL, claim_token = NULL, lease_until = NULL,
                 send_state = 'NONE', last_error = 'Tenant is SUSPENDED', updated_at = now()
             WHERE id = $1 AND processing_generation = $2 AND claim_token = $3`,
            [job.id, job.generation, job.claimToken],
          );
          return false;
        }
        if (control.rows[0]?.app_reply_paused) {
          await client.query(
            `UPDATE conversation_jobs
             SET processed_generation = GREATEST(processed_generation, $2),
                 processing_generation = NULL, claim_token = NULL, lease_until = NULL,
                 last_error = $4, updated_at = now()
             WHERE id = $1 AND processing_generation = $2 AND claim_token = $3`,
            [job.id, job.generation, job.claimToken, APP_REPLY_PAUSE_REASON],
          );
          return false;
        }
        if (control.rows[0]?.control_state !== 'AI_ACTIVE') {
          await client.query(
            `UPDATE conversation_jobs
             SET processed_generation = GREATEST(processed_generation, $2),
                 processing_generation = NULL, claim_token = NULL, lease_until = NULL,
                 last_error = 'Conversation is HUMAN_ACTIVE', updated_at = now()
             WHERE id = $1 AND processing_generation = $2 AND claim_token = $3`,
            [job.id, job.generation, job.claimToken],
          );
          return false;
        }
        const result = await client.query(
          `UPDATE conversation_jobs
           SET send_state = 'SENDING', updated_at = now()
           WHERE id = $1
             AND generation = $2
             AND processing_generation = $2
             AND decision_generation = $2
             AND send_state = 'NONE'
             AND claim_token = $3`,
          [job.id, job.generation, job.claimToken],
        );
        if (result.rowCount === 1) return true;
        await releaseSupersededSalesClaim(client, job);
        return false;
      });
    },

    async completeSalesReplyPart(
      job: ClaimedSalesJob,
      externalMessageId: string,
      body: string,
      partIndex: number,
      isLast: boolean,
      messageType: 'text' | 'interactive' = 'text',
      markEntryFlowSent = false,
    ): Promise<void> {
      await transactions.asWorker('sales', job.tenantId, async (client) => {
        await client.query(
          `INSERT INTO messages (
             tenant_id, conversation_id, external_message_id, direction,
             message_type, text_body, sent_at
           ) VALUES ($1, $2, $3, 'OUTBOUND', $4, $5, now())
           ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
          [job.tenantId, job.conversationId, externalMessageId, messageType, body],
        );
        await client.query(
          `UPDATE conversations
           SET updated_at = now(),
               entry_flow_sent_at = CASE
                 WHEN $3 THEN COALESCE(entry_flow_sent_at, now())
                 ELSE entry_flow_sent_at
               END
           WHERE tenant_id = $1 AND id = $2`,
          [job.tenantId, job.conversationId, markEntryFlowSent],
        );
        const result = await client.query(
          `UPDATE conversation_jobs
           SET sent_reply_parts = GREATEST(sent_reply_parts, $4),
               processed_generation = CASE
                 WHEN $5 THEN GREATEST(processed_generation, $2)
                 ELSE processed_generation
               END,
               processing_generation = CASE WHEN $5 THEN NULL ELSE processing_generation END,
               claim_token = CASE WHEN $5 THEN NULL ELSE claim_token END,
               lease_until = CASE WHEN $5 THEN NULL ELSE lease_until END,
               send_state = CASE WHEN $5 THEN 'SENT' ELSE 'NONE' END,
               last_error = NULL,
               updated_at = now()
           WHERE id = $1 AND processing_generation = $2 AND claim_token = $3`,
          [job.id, job.generation, job.claimToken, partIndex + 1, isLast],
        );
        if (result.rowCount !== 1) return;
        if (isLast) {
          // Fechar o bloqueio que a própria IA abriu não é ação humana: a
          // resposta saiu e a conversa continua com a IA. Sem isso, o retry de
          // uma tentativa que falhou calava a IA por 15 minutos logo depois de
          // ela responder (achado G da jornada real de 02/12/2026).
          await closeActionablePendencies(client, {
            tenantId: job.tenantId,
            status: 'RESOLVED',
            kind: 'CRITICAL_BLOCK',
            conversationId: job.conversationId,
            reasonCodes: [
              'SALES_DECISION_REJECTED',
              'SALES_RETRY_BLOCKED',
              'SALES_SEND_UNCERTAIN',
              'AI_USAGE_LIMIT',
              'AI_PROVIDER_BUDGET',
            ],
            startHumanWindow: false,
          });
        }
      });
    },
  };
}

export async function publishPlaybookVersion(
  connectionString: string,
  input: PublishPlaybookInput,
): Promise<string> {
  const contentSha256 = createHash('sha256').update(input.contentMarkdown).digest('hex');
  const sourceRefs = JSON.stringify(input.sourceRefs);
  const entryFlow = validatedEntryFlow(input.entryFlow);
  const serializedEntryFlow = entryFlow === null ? null : JSON.stringify(entryFlow);
  const pool = new Pool({ connectionString });
  try {
    return await createTenantTransaction(pool).asLegacyPulsoOperator(null, async (client) => {
      const existing = await client.query<{
        id: string;
        content_sha256: string;
        source_refs: string[];
        entry_flow: PlaybookEntryFlow | null;
      }>(
        `SELECT id, content_sha256, source_refs, entry_flow
       FROM playbook_versions
       WHERE tenant_id = $1 AND version = $2`,
        [input.tenantId, input.version],
      );

      let playbookId = existing.rows[0]?.id;
      if (playbookId) {
        const sameSources = JSON.stringify(existing.rows[0]!.source_refs) === sourceRefs;
        const sameEntryFlow =
          JSON.stringify(existing.rows[0]!.entry_flow ?? null) === JSON.stringify(entryFlow);
        if (existing.rows[0]!.content_sha256 !== contentSha256 || !sameSources || !sameEntryFlow) {
          throw new Error(`Playbook ${input.version} is already published and immutable`);
        }
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO playbook_versions (
           tenant_id, version, content_markdown, content_sha256, source_refs, published_by, entry_flow
         ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb)
         RETURNING id`,
          [
            input.tenantId,
            input.version,
            input.contentMarkdown,
            contentSha256,
            sourceRefs,
            input.publishedBy,
            serializedEntryFlow,
          ],
        );
        playbookId = inserted.rows[0]!.id;
      }

      await client.query(
        `INSERT INTO active_playbooks (tenant_id, playbook_version_id)
       VALUES ($1, $2)
       ON CONFLICT (tenant_id) DO UPDATE
       SET playbook_version_id = EXCLUDED.playbook_version_id, activated_at = now()`,
        [input.tenantId, playbookId],
      );
      return playbookId;
    });
  } finally {
    await pool.end();
  }
}
