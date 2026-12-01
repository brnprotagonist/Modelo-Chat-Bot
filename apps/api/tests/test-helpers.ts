import { createHmac } from 'node:crypto';
import type { Pool } from 'pg';
import type { buildApp } from '../src/app.js';

type TestApp = Awaited<ReturnType<typeof buildApp>>;

/**
 * Assina e envia webhooks da Meta para o app de teste.
 * Cada arquivo de teste usa um segredo próprio, por isso o helper recebe o segredo.
 */
export function webhookHelpers(appSecret: string) {
  function signature(body: string): string {
    return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
  }

  async function postWebhook(app: TestApp, body: string) {
    return app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
      payload: body,
    });
  }

  return { signature, postWebhook };
}

/**
 * Espera uma condição virar verdadeira, checando a cada `intervalMs`.
 * O timeout padrão vem do arquivo de teste, que já usava o seu próprio valor.
 */
export function createWaitFor(defaultTimeoutMs: number, intervalMs = 50) {
  return async function waitFor(
    predicate: () => boolean | Promise<boolean>,
    timeoutMs = defaultTimeoutMs,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!(await predicate())) {
      if (Date.now() >= deadline) throw new Error('condition was not reached before timeout');
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  };
}

/**
 * Política comercial completa usada pelos fixtures: desconto de 5% no Pix,
 * até 3 parcelas sem juros e sem sinal. O Meu Assistente só libera a IA com
 * estas três perguntas respondidas (#460).
 */
export const testCommercialPolicy = {
  discount: { offered: true, maxPercentPix: 5 },
  installments: { offered: true, maxInstallments: 3, withInterest: false },
  deposit: { required: false, percent: null },
} as const;

export const testAssistantConfiguration = {
  businessSummary: 'Atendimento da empresa para os testes.',
  pricingPolicy: 'QUOTE_REQUIRED' as const,
  requiredCustomerData: 'Nome e telefone.',
  handoffRules: 'Chamar uma pessoa para condições fora da política comercial.',
  catalogEntries: [],
  commercialPolicy: testCommercialPolicy,
};

/**
 * Publica um perfil completo do Meu Assistente para o tenant do teste. Sem
 * isso o portão de ativação pausa a IA (pergunta obrigatória em aberto), como
 * no runtime real.
 */
export async function seedCompleteAssistant(
  pool: Pool,
  tenantId: string,
  configuration: Record<string, unknown> = testAssistantConfiguration,
  authSubject = 'test-assistant-seed',
) {
  // Mantém o catálogo já publicado pela empresa: a configuração do Meu
  // Assistente é a fonte do catálogo no Context Pack e um catálogo vazio
  // esconderia os preços que o teste publicou separadamente.
  const catalog = await pool.query<{ entries: unknown }>(
    `SELECT v.entries
     FROM assistant_catalog_active a
     JOIN assistant_catalog_versions v ON v.tenant_id = a.tenant_id AND v.version = a.version
     WHERE a.tenant_id = $1`,
    [tenantId],
  );
  const entries = Array.isArray(catalog.rows[0]?.entries) ? catalog.rows[0]!.entries : [];
  const base = configuration as Record<string, unknown> & { catalogEntries?: unknown[] };
  const catalogEntries = base.catalogEntries?.length ? base.catalogEntries : entries;
  const companyConfiguration = {
    ...base,
    catalogEntries,
    pricingPolicy: catalogEntries.some(
      (entry) => (entry as { priceCents?: unknown }).priceCents != null,
    )
      ? 'FIXED'
      : (base.pricingPolicy ?? 'QUOTE_REQUIRED'),
  };
  await pool.query(
    `INSERT INTO admin_identities (auth_subject, email, display_name)
     VALUES ($1, 'assistant-seed@example.test', 'Seed Assistente')
     ON CONFLICT (auth_subject) DO NOTHING`,
    [authSubject],
  );
  await pool.query(
    `INSERT INTO assistant_profile_versions (
       tenant_id, version, draft_revision, assistant_name, personality, objective_text,
       instructions_text, company_configuration, published_by_auth_subject
     ) VALUES ($1, 1, 1, 'Assistente', 'FRIENDLY_CLOSE', 'Vender e atender bem.', '', $3::jsonb, $2)
     ON CONFLICT (tenant_id, version) DO UPDATE
       SET company_configuration = EXCLUDED.company_configuration`,
    [tenantId, authSubject, JSON.stringify(companyConfiguration)],
  );
  await pool.query(
    `INSERT INTO assistant_profile_active (tenant_id, version)
     VALUES ($1, 1)
     ON CONFLICT (tenant_id) DO UPDATE SET version = 1`,
    [tenantId],
  );
}
