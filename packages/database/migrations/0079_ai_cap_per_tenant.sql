-- Teto mensal de IA por empresa, em micro-USD, no lugar do teto por número
-- de chamadas e do orçamento global (`AI_MONTHLY_BUDGET_USD`) da plataforma.
--
-- Cada empresa tem `monthly_cap_micro_usd`: NULL é sem teto, 0 é pausada de
-- imediato. Só o PLATFORM_ADMIN edita o teto (catálogo da plataforma);
-- a leitura do dono continua, mas a escrita dele sai: a política
-- `ai_usage_policies_owner` (FOR ALL) é removida e a leitura fica na
-- `ai_usage_policies_read`. O worker `ai_usage` continua criando a policy
-- preguiçosa de empresa nova, agora com o teto padrão corrente.
--
-- O teto padrão de empresa nova mora em `platform_settings`: ler é do
-- catálogo da plataforma e do worker `ai_usage` (que roda a inicialização
-- preguiçosa); escrever é só do catálogo. Editar o padrão não altera as
-- empresas existentes.
ALTER TABLE ai_usage_policies
  ADD COLUMN monthly_cap_micro_usd bigint CHECK (monthly_cap_micro_usd >= 0);

CREATE TABLE platform_settings (
  key text PRIMARY KEY,
  value_micro_usd bigint NOT NULL CHECK (value_micro_usd >= 0),
  updated_by text REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY platform_settings_catalog_all ON platform_settings
  FOR ALL
  USING (app_platform_catalog())
  WITH CHECK (app_platform_catalog());

CREATE POLICY platform_settings_ai_usage_read ON platform_settings
  FOR SELECT
  USING (current_setting('app.worker', true) = 'ai_usage');

-- US$ 10: o teto inicial de toda empresa nova.
INSERT INTO platform_settings (key, value_micro_usd)
VALUES ('ai_default_cap_micro_usd', 10000000);

-- Toda empresa existente ganha policy onde faltar, e quem tinha policy
-- aberta (teto NULL) passa a ter um teto. O valor leva o gasto do mês
-- corrente (balde de Brasília, chamadas não canceladas) somado ao padrão,
-- para o deploy em si não pausar nem avisar ninguém: quem já gastou mais
-- que o padrão ganha exatamente esse gasto mais o padrão de folga.
INSERT INTO ai_usage_policies (tenant_id, monthly_cap_micro_usd)
SELECT
  tenants.id,
  GREATEST(
    platform_settings.value_micro_usd,
    COALESCE((
      SELECT sum(calls.cost_micro_usd)::bigint FROM ai_usage_calls calls
      WHERE calls.tenant_id = tenants.id
        AND calls.period_start =
          date_trunc('month', transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date
        AND calls.status <> 'CANCELLED'
    ), 0) + platform_settings.value_micro_usd
  )
FROM tenants
CROSS JOIN platform_settings
WHERE platform_settings.key = 'ai_default_cap_micro_usd'
ON CONFLICT (tenant_id) DO NOTHING;

UPDATE ai_usage_policies
SET monthly_cap_micro_usd = GREATEST(
  platform_settings.value_micro_usd,
  COALESCE((
    SELECT sum(calls.cost_micro_usd)::bigint FROM ai_usage_calls calls
    WHERE calls.tenant_id = ai_usage_policies.tenant_id
      AND calls.period_start =
        date_trunc('month', transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date
      AND calls.status <> 'CANCELLED'
  ), 0) + platform_settings.value_micro_usd
)
FROM platform_settings
WHERE platform_settings.key = 'ai_default_cap_micro_usd'
  AND ai_usage_policies.monthly_cap_micro_usd IS NULL;

DROP POLICY ai_usage_policies_initialize ON ai_usage_policies;
ALTER TABLE ai_usage_policies DROP COLUMN monthly_call_limit;

-- A inicialização preguiçosa do worker só pode nascer com o teto padrão
-- corrente (ou sem teto, para o caso de a linha já existir aberta).
CREATE POLICY ai_usage_policies_initialize ON ai_usage_policies
  FOR INSERT
  WITH CHECK (
    current_setting('app.worker', true) = 'ai_usage'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND revision = 0
    AND (
      monthly_cap_micro_usd IS NULL
      OR monthly_cap_micro_usd = COALESCE(
        (SELECT value_micro_usd FROM platform_settings
         WHERE key = 'ai_default_cap_micro_usd'),
        -1
      )
    )
  );

-- Edição e leitura da plataforma pelo catálogo: o painel lista e edita o
-- teto de qualquer empresa sob `app_platform_catalog()`.
CREATE POLICY ai_usage_policies_platform_catalog ON ai_usage_policies
  FOR ALL
  USING (app_platform_catalog())
  WITH CHECK (app_platform_catalog());

-- O teto é editável só pela plataforma: o dono lê (política de leitura
-- acima), mas não escreve mais a própria policy.
DROP POLICY ai_usage_policies_owner ON ai_usage_policies;

-- Auditoria da edição (molde da 0070): cada mudança real grava uma linha,
-- aceita só no principal de catálogo e só para estas ações. A mudança do
-- teto padrão não tem empresa: `tenant_id` fica NULL e `target_id` é um
-- sentinela fixo, porque `audit_events` exige um UUID de alvo.
ALTER TABLE audit_events ALTER COLUMN tenant_id DROP NOT NULL;

CREATE POLICY audit_events_platform_catalog_ai_cap_insert ON audit_events
  FOR INSERT
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND app_platform_catalog()
    AND action IN ('tenant.ai_cap.changed')
    AND target_type = 'TENANT'
    AND target_id = tenant_id
    AND actor_scope = 'PLATFORM'
  );

CREATE POLICY audit_events_platform_catalog_ai_default_cap_insert ON audit_events
  FOR INSERT
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND app_platform_catalog()
    AND action IN ('platform.ai_default_cap.changed')
    AND target_type = 'PLATFORM_SETTING'
    AND tenant_id IS NULL
    AND actor_scope = 'PLATFORM'
  );

-- Integrante do tenant e suporte da plataforma não forjam estas linhas.
ALTER POLICY audit_events_member_insert ON audit_events
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND action NOT IN (
      'TENANT_SUSPENDED',
      'TENANT_REACTIVATED',
      'tenant.billing_exemption.enabled',
      'tenant.billing_exemption.disabled',
      'platform.owner_notice.sent',
      'tenant.ai_cap.changed',
      'platform.ai_default_cap.changed'
    )
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = audit_events.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
  );

ALTER POLICY audit_events_platform_support_insert ON audit_events
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND action NOT IN (
      'TENANT_SUSPENDED',
      'TENANT_REACTIVATED',
      'tenant.billing_exemption.enabled',
      'tenant.billing_exemption.disabled',
      'platform.owner_notice.sent',
      'tenant.ai_cap.changed',
      'platform.ai_default_cap.changed'
    )
    AND app_platform_supports_tenant(tenant_id)
  );
