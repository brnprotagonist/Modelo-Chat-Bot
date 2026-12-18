import type { Page } from '@playwright/test';
import type { Pool } from 'pg';

/** Política comercial completa usada pelos cenários de cadastro do e2e. */
export const e2eCommercialPolicy = {
  discount: { offered: true, maxPercentPix: 5 },
  installments: { offered: true, maxInstallments: 3, withInterest: false },
  deposit: { required: false, percent: null },
};

/**
 * Configuração completa do Meu Assistente do tenant compartilhado do e2e.
 * O portão `ASSISTANT_INCOMPLETE` lê só o perfil publicado, então quem publica
 * um perfil sem esta configuração pausa a IA para as specs seguintes.
 */
export const e2eCompleteCompanyConfiguration = {
  businessSummary: 'Tapeçaria residencial em São Paulo.',
  pricingPolicy: 'QUOTE_REQUIRED' as const,
  requiredCustomerData: 'Nome, tipo de móvel e bairro.',
  handoffRules: 'Chamar uma pessoa para condições fora da política comercial.',
  catalogEntries: [] as unknown[],
  commercialPolicy: e2eCommercialPolicy,
};

/** Configuração publicável no tenant compartilhado, completa ou com perguntas em aberto. */
export type SharedAssistantCompanyConfiguration = Omit<
  typeof e2eCompleteCompanyConfiguration,
  'commercialPolicy'
> & {
  commercialPolicy: {
    discount: { offered: boolean; maxPercentPix: number | null } | null;
    installments: {
      offered: boolean;
      maxInstallments: number | null;
      withInterest: boolean | null;
    } | null;
    deposit: { required: boolean; percent: number | null } | null;
  };
};

/**
 * Publica uma versão nova do perfil do tenant compartilhado trocando só a
 * `companyConfiguration` e a ativa. Serve para duas necessidades opostas do
 * mesmo tenant: o portão do Meu Assistente exige a configuração completa,
 * enquanto a publicação isolada de catálogo só é aceita sem configuração
 * integrada (`hasIntegratedPublishedProfile`).
 */
export async function publishSharedAssistantConfiguration(
  pool: Pool,
  tenantId: string,
  companyConfiguration: SharedAssistantCompanyConfiguration | null,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `WITH active AS (
         SELECT p.* FROM assistant_profile_active a
         JOIN assistant_profile_versions p ON p.tenant_id=a.tenant_id AND p.version=a.version
         WHERE a.tenant_id = $1
       ), next AS (
         SELECT COALESCE(max(version), 0) + 1 AS version
         FROM assistant_profile_versions WHERE tenant_id = $1
       )
       INSERT INTO assistant_profile_versions
         (tenant_id, version, draft_revision, assistant_name, personality, objective_text,
          instructions_text, company_configuration, published_by_auth_subject)
       SELECT $1, next.version, active.draft_revision, active.assistant_name,
              active.personality, active.objective_text, active.instructions_text,
              $2::jsonb, active.published_by_auth_subject
       FROM active, next`,
      [tenantId, companyConfiguration === null ? null : JSON.stringify(companyConfiguration)],
    );
    await client.query(
      `UPDATE assistant_profile_active
       SET version = (SELECT max(version) FROM assistant_profile_versions WHERE tenant_id = $1),
           activated_at = now()
       WHERE tenant_id = $1`,
      [tenantId],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

type AssistantDraft = {
  assistantName: string;
  personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
  objectiveText: string;
  instructionsText: string | null;
  companyConfiguration: {
    businessSummary?: string | null;
    pricingPolicy?: 'PENDING' | 'QUOTE_REQUIRED' | 'FIXED' | null;
    requiredCustomerData?: string | null;
    handoffRules?: string | null;
    catalogEntries?: unknown[] | null;
    commercialPolicy?: typeof e2eCommercialPolicy | null;
  } | null;
  revision: number;
};

/**
 * Responde as perguntas obrigatórias do Meu Assistente para a empresa criada
 * pelo cadastro. Os cenários que só exercitam publicação/ativação usam isto no
 * lugar da conversa; o cenário dedicado da configuradora responde pelas
 * mensagens normais.
 */
export async function completeMandatoryAssistantQuestions(
  page: Page,
  apiUrl = 'http://localhost:3001',
) {
  const endpoint = `${apiUrl}/api/settings/assistant`;
  const current = (await (await page.request.get(endpoint)).json()) as {
    draft: AssistantDraft | null;
  };
  if (!current.draft) throw new Error('draft missing before answering the mandatory questions');
  const previous = current.draft.companyConfiguration;
  const previousPolicy = previous?.commercialPolicy;
  const companyConfiguration = {
    businessSummary: previous?.businessSummary || 'Atendimento da empresa.',
    pricingPolicy:
      previous?.pricingPolicy && previous.pricingPolicy !== 'PENDING'
        ? previous.pricingPolicy
        : ('QUOTE_REQUIRED' as const),
    requiredCustomerData: previous?.requiredCustomerData || 'Nome e telefone.',
    handoffRules:
      previous?.handoffRules || 'Chamar uma pessoa para condições fora da política comercial.',
    catalogEntries: previous?.catalogEntries ?? [],
    commercialPolicy:
      previousPolicy?.discount && previousPolicy.installments && previousPolicy.deposit
        ? previousPolicy
        : e2eCommercialPolicy,
  };
  const response = await page.request.put(endpoint, {
    data: {
      assistantName: current.draft.assistantName,
      personality: current.draft.personality,
      objectiveText: current.draft.objectiveText,
      instructionsText: current.draft.instructionsText ?? '',
      companyConfiguration,
      revision: current.draft.revision,
    },
  });
  if (!response.ok()) {
    throw new Error(`answering the mandatory questions failed with ${response.status()}`);
  }
  await page.reload();
}
