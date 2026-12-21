import { randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  billingAllowsAi,
  billingTrial,
  subscriptionPeriodAllowsAi,
  type BillingTrial,
  type SubscriptionState,
} from './billing.js';
import { normalizeCompanyConfiguration, type CompanyConfiguration } from './assistant.js';
import { whatsappConnectedSql } from './kapso-connection.js';
import type { ActorScope } from './principal.js';
import { createTenantTransaction, isOwner } from './tenant-transaction.js';

export type SetupStep =
  | 'explain'
  | 'test'
  | 'publish'
  | 'subscribe_connect'
  | 'enable_ai'
  | 'first_conversation'
  | 'done';

export const TESTED_QUESTIONS_REQUIRED = 3;

export type SetupFacts = {
  assistantExplained: boolean;
  assistantPublished: boolean;
  /** Perguntas respondidas com sucesso no simulador, contadas até o teto de 3. */
  questionsTested: number;
  simulatorTested: boolean;
  subscriptionActive: boolean;
  subscriptionAllowsAi: boolean;
  trial: BillingTrial;
  whatsappConnected: boolean;
  aiEnabled: boolean;
  firstConversation: boolean;
};

/**
 * Perguntas obrigatórias do Meu Assistente. A ordem é a ordem em que a
 * configuradora pergunta e a chave é a mesma de `missingFields`.
 */
export const mandatoryAssistantQuestionKeys = [
  'identity',
  'business',
  'objective',
  'personality',
  'pricing',
  'customerData',
  'handoff',
  'discount',
  'installments',
  'deposit',
] as const;
export type AssistantQuestionKey = (typeof mandatoryAssistantQuestionKeys)[number];

export type AssistantGateFacts = {
  companyName: string | null;
  assistantName: string | null;
  objectiveText: string | null;
  configuration: CompanyConfiguration | null;
};

/**
 * Lista as perguntas obrigatórias do Meu Assistente ainda em aberto para os
 * fatos que a IA vai receber (rascunho ou perfil publicado). Fonte única do
 * portão de ativação: a rota de ligar/pausar usa a mesma função no runtime.
 */
export function missingMandatoryAssistantQuestions(
  facts: AssistantGateFacts,
): AssistantQuestionKey[] {
  const configuration = facts.configuration;
  const pricing = configuration?.pricingPolicy;
  const policy = configuration?.commercialPolicy ?? null;
  const installments = policy?.installments ?? null;
  const missing: AssistantQuestionKey[] = [];
  if (!facts.assistantName?.trim() || !facts.companyName?.trim()) missing.push('identity');
  if (!configuration?.businessSummary?.trim()) missing.push('business');
  if (!facts.objectiveText?.trim()) missing.push('objective');
  // Personalidade tem um padrão aprovado; nunca fica em aberto.
  if (
    !pricing ||
    pricing === 'PENDING' ||
    (pricing === 'FIXED' &&
      !(configuration?.catalogEntries ?? []).some((entry) => entry.priceCents !== null))
  )
    missing.push('pricing');
  if (!configuration?.requiredCustomerData?.trim()) missing.push('customerData');
  if (!configuration?.handoffRules?.trim()) missing.push('handoff');
  if (!policy?.discount) missing.push('discount');
  if (!installments || (installments.offered && installments.maxInstallments === null))
    missing.push('installments');
  if (!policy?.deposit) missing.push('deposit');
  return missing;
}

/**
 * Etapa 1 ("Explicar o negócio") concluída: nenhuma pergunta obrigatória em
 * aberto sobre a fonte que o Meu Assistente mostra — o rascunho, ou o perfil
 * publicado quando ainda não há rascunho (mesma precedência da rota de
 * configurações do assistente). É o mesmo critério que a tela de etapas do
 * Meu Assistente aplica sobre `missingAssistantQuestions`; existir rascunho,
 * sozinho, não conclui a etapa.
 */
export function assistantExplainedDone(facts: AssistantGateFacts): boolean {
  return missingMandatoryAssistantQuestions(facts).length === 0;
}

export type SetupProgress = {
  /** Empresa criada pelo cadastro público; só ela abre o Assistente de configuração. */
  selfService: boolean;
  /** Direito aos 7 dias de teste, inclusive para empresa de convite com teste. */
  trialEligible: boolean;
  step: SetupStep;
  facts: SetupFacts;
  billingEnabled: boolean;
  /** Perguntas obrigatórias do Meu Assistente que impedem ligar a IA. */
  missingAssistantQuestions: AssistantQuestionKey[];
};

export type EnableAiRefusal =
  | 'assistant_not_published'
  | 'assistant_not_tested'
  | 'assistant_incomplete'
  | 'subscription_required'
  | 'whatsapp_not_connected';

export function setupStepFromFacts(facts: SetupFacts, billingEnabled = false): SetupStep {
  if (!facts.assistantExplained) return 'explain';
  if (facts.questionsTested < TESTED_QUESTIONS_REQUIRED) return 'test';
  if (!facts.assistantPublished) return 'publish';
  // O passo do WhatsApp é o fato da conexão. A assinatura só faz parte dele
  // quando a cobrança está ligada, porque aí o passo é "Assinar e conectar".
  if (!facts.whatsappConnected) return 'subscribe_connect';
  if (billingEnabled && !facts.subscriptionAllowsAi) return 'subscribe_connect';
  if (!facts.aiEnabled) return 'enable_ai';
  if (!facts.firstConversation) return 'first_conversation';
  return 'done';
}

export function enableAiRefusal(facts: SetupFacts): EnableAiRefusal | null {
  if (!facts.assistantPublished) return 'assistant_not_published';
  if (facts.questionsTested < TESTED_QUESTIONS_REQUIRED) return 'assistant_not_tested';
  if (!facts.subscriptionAllowsAi) return 'subscription_required';
  if (!facts.whatsappConnected) return 'whatsapp_not_connected';
  return null;
}

function companySlug(name: string) {
  const base =
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'empresa';
  return `${base}-${randomBytes(4).toString('hex')}`;
}

async function readProgress(
  client: PoolClient,
  tenantId: string,
  now: Date,
  billingEnabled: boolean,
): Promise<SetupProgress | null> {
  const result = await client.query<{
    ai_enabled: boolean;
    self_service: boolean;
    name: string;
    billing_exempt: boolean;
    trial_eligible: boolean;
    billing_exempt_grace_ends_at: Date | null;
    subscription_cancel_at_period_end: boolean | null;
    trial_started_at: Date | null;
    published: boolean;
    tested: number;
    connected: boolean;
    first_conversation: boolean;
    subscription_status: SubscriptionState | null;
    current_period_end: Date | null;
    assistant_name: string | null;
    objective_text: string | null;
    company_configuration: CompanyConfiguration | null;
    has_draft: boolean;
    draft_assistant_name: string | null;
    draft_objective_text: string | null;
    draft_company_configuration: CompanyConfiguration | null;
  }>(
    `SELECT t.ai_enabled,
            t.created_by_auth_subject IS NOT NULL AS self_service,
            t.name,
            t.billing_exempt,
            (t.trial_eligible OR t.created_by_auth_subject IS NOT NULL) AS trial_eligible,
            t.billing_exempt_grace_ends_at,
            b.cancel_at_period_end AS subscription_cancel_at_period_end,
            t.trial_started_at,
            EXISTS (SELECT 1 FROM assistant_profile_active a WHERE a.tenant_id = t.id) AS published,
            GREATEST(
              (
                SELECT count(*)::int FROM (
                  SELECT 1 FROM audit_events e
                  WHERE e.tenant_id = t.id AND e.action = 'ASSISTANT_SIMULATION_SUCCESS'
                  LIMIT 3
                ) successes
              ),
              CASE
                WHEN EXISTS (
                  SELECT 1 FROM assistant_simulation_usage s
                  WHERE s.tenant_id = t.id AND s.first_success_at IS NOT NULL
                ) THEN 1
                ELSE 0
              END
            ) AS tested,
            EXISTS (
              SELECT 1 FROM whatsapp_integrations w
              WHERE w.tenant_id = t.id AND ${whatsappConnectedSql('w')}
            ) AS connected,
            EXISTS (SELECT 1 FROM messages m WHERE m.tenant_id = t.id LIMIT 1) AS first_conversation,
            b.status AS subscription_status,
            b.current_period_end,
            p.assistant_name,
            p.objective_text,
            p.company_configuration,
            (d.tenant_id IS NOT NULL) AS has_draft,
            d.assistant_name AS draft_assistant_name,
            d.objective_text AS draft_objective_text,
            d.company_configuration AS draft_company_configuration
     FROM tenants t
     LEFT JOIN billing_subscriptions b ON b.tenant_id = t.id
     LEFT JOIN assistant_profile_active pa ON pa.tenant_id = t.id
     LEFT JOIN assistant_profile_versions p ON p.tenant_id = pa.tenant_id AND p.version = pa.version
     LEFT JOIN assistant_drafts d ON d.tenant_id = t.id
     WHERE t.id = $1`,
    [tenantId],
  );
  const row = result.rows[0];
  if (!row) return null;
  const status = row.subscription_status;
  const access = {
    selfService: row.self_service,
    billingExempt: row.billing_exempt,
    trialEligible: row.trial_eligible,
    billingExemptGraceEndsAt: row.billing_exempt_grace_ends_at,
    trialStartedAt: row.trial_started_at,
    status,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.subscription_cancel_at_period_end ?? false,
  };
  // Mesma regra do worker (`subscriptionAllowsAi`): fora do cadastro público,
  // empresa sem assinatura continua liberada. Sem isso o painel dizia "IA
  // pausada" para o piloto, que o worker atende normalmente.
  const legacyAllowsAi =
    status === null || subscriptionPeriodAllowsAi(status, row.current_period_end, now);
  // Fonte da Etapa 1: o rascunho manda; sem rascunho, o perfil publicado. É a
  // mesma precedência da lista `missingAssistantQuestions` que a tela do Meu
  // Assistente lê, então os dois lugares concluem a etapa juntos.
  const explainFacts: AssistantGateFacts = {
    companyName: row.name,
    assistantName: row.has_draft ? row.draft_assistant_name : row.assistant_name,
    objectiveText: row.has_draft ? row.draft_objective_text : row.objective_text,
    configuration: normalizeCompanyConfiguration(
      row.has_draft ? row.draft_company_configuration : row.company_configuration,
    ) as CompanyConfiguration | null,
  };
  const facts: SetupFacts = {
    assistantExplained: assistantExplainedDone(explainFacts),
    assistantPublished: row.published,
    questionsTested: row.tested,
    simulatorTested: row.tested > 0,
    subscriptionActive: status === 'active',
    subscriptionAllowsAi: billingAllowsAi(access, now, legacyAllowsAi),
    trial: billingTrial(row.trial_started_at, now, row.billing_exempt),
    whatsappConnected: row.connected,
    aiEnabled: row.ai_enabled,
    firstConversation: row.first_conversation,
  };
  return {
    selfService: row.self_service,
    trialEligible: row.trial_eligible,
    step: setupStepFromFacts(facts, billingEnabled),
    facts,
    billingEnabled,
    missingAssistantQuestions: missingMandatoryAssistantQuestions({
      companyName: row.name,
      assistantName: row.assistant_name,
      objectiveText: row.objective_text,
      configuration: normalizeCompanyConfiguration(
        row.company_configuration,
      ) as CompanyConfiguration | null,
    }),
  };
}

export function createSetupAssistantStore(pool: Pool, options: { billingEnabled?: boolean } = {}) {
  const transactions = createTenantTransaction(pool);
  const billingEnabled = options.billingEnabled ?? false;

  return {
    /**
     * Cria a empresa do cadastro público e torna a identidade seu OWNER.
     * Repetir devolve a empresa que a identidade já tem; nunca cria outra.
     */
    async createCompanyForIdentity(
      authSubject: string,
      name: string,
    ): Promise<{ status: 'created' | 'existing'; tenantId: string } | { status: 'conflict' }> {
      return transactions.asIdentity(authSubject, async (client) => {
        await client.query(`SELECT set_config('app.company_signup', 'true', true)`);
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          `company-signup:${authSubject}`,
        ]);
        const membership = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM memberships WHERE auth_subject = $1 AND is_active`,
          [authSubject],
        );
        if (membership.rows[0]) {
          return { status: 'existing' as const, tenantId: membership.rows[0].tenant_id };
        }
        const created = await client.query(
          `SELECT 1 FROM tenants WHERE created_by_auth_subject = $1`,
          [authSubject],
        );
        if (created.rowCount) return { status: 'conflict' as const };

        const tenantId = randomUUID();
        await client.query(
          `INSERT INTO tenants (id, slug, name, operational_status, created_by_auth_subject, trial_eligible)
           VALUES ($1, $2, $3, 'ACTIVE', $4, true)`,
          [tenantId, companySlug(name), name, authSubject],
        );
        await client.query(
          `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
           VALUES ($1, $2, 'OWNER', true)`,
          [tenantId, authSubject],
        );
        return { status: 'created' as const, tenantId };
      });
    },

    async getSetupProgress(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
      now: Date = new Date(),
    ): Promise<{ status: 'ok'; progress: SetupProgress } | { status: 'forbidden' }> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return { status: 'forbidden' as const };
        const progress = await readProgress(client, tenantId, now, billingEnabled);
        if (!progress) return { status: 'forbidden' as const };
        return { status: 'ok' as const, progress };
      });
    },

    /**
     * Liga a IA da empresa. A hora fica gravada: o worker só responde
     * mensagens que chegaram depois dela.
     */
    async enableTenantAi(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
      now: Date = new Date(),
    ): Promise<
      | { status: 'enabled' | 'already_enabled' }
      | { status: 'forbidden' }
      | { status: 'refused'; reason: EnableAiRefusal; missing?: AssistantQuestionKey[] }
    > {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (scope !== 'TENANT' || !(await isOwner(client, actor))) {
          return { status: 'forbidden' as const };
        }
        const progress = await readProgress(client, tenantId, now, billingEnabled);
        if (!progress) return { status: 'forbidden' as const };
        if (progress.facts.aiEnabled) return { status: 'already_enabled' as const };
        const reason = enableAiRefusal(progress.facts);
        if (reason) return { status: 'refused' as const, reason };
        if (progress.missingAssistantQuestions.length)
          return {
            status: 'refused' as const,
            reason: 'assistant_incomplete' as const,
            missing: progress.missingAssistantQuestions,
          };
        const updated = await client.query(
          `UPDATE tenants
           SET ai_enabled = true, ai_enabled_at = now(),
               trial_started_at = COALESCE(trial_started_at, $2)
           WHERE id = $1 AND NOT ai_enabled`,
          [tenantId, now],
        );
        if (updated.rowCount) return { status: 'enabled' as const };
        const current = await client.query<{ ai_enabled: boolean }>(
          `SELECT ai_enabled FROM tenants WHERE id = $1`,
          [tenantId],
        );
        // A RLS de empresa ativa barra o UPDATE de uma empresa suspensa.
        return current.rows[0]?.ai_enabled
          ? { status: 'already_enabled' as const }
          : { status: 'forbidden' as const };
      });
    },
  };
}

export type SetupAssistantStore = ReturnType<typeof createSetupAssistantStore>;
