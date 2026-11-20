-- Tentativas de conexão do WhatsApp que voltaram com `status=failure` (#396).
-- A Kapso não documenta os parâmetros da volta com falha, então a API guarda os
-- recebidos depois de sanitizá-los (sem token, telefone, e-mail ou sessão) para
-- que a administração da plataforma acompanhe e ajude a empresa.
CREATE TABLE whatsapp_connection_failures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  reason text CHECK (
    reason IS NULL OR reason IN ('portfolio_limit', 'number_registered', 'restricted_account')
  ),
  params jsonb NOT NULL CHECK (jsonb_typeof(params) = 'object'),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX whatsapp_connection_failures_tenant_created_idx
  ON whatsapp_connection_failures (tenant_id, created_at DESC);
CREATE INDEX whatsapp_connection_failures_created_idx
  ON whatsapp_connection_failures (created_at DESC);

ALTER TABLE whatsapp_connection_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_connection_failures FORCE ROW LEVEL SECURITY;

-- Só o Proprietário do Tenant registra a própria falha; o corpo da requisição
-- nunca escolhe a empresa, que vem da sessão.
CREATE POLICY whatsapp_connection_failures_tenant_insert ON whatsapp_connection_failures
  FOR INSERT
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = whatsapp_connection_failures.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

-- A leitura da própria empresa existe só para a checagem de idempotência do
-- registro; nenhuma rota devolve falhas para o Tenant.
CREATE POLICY whatsapp_connection_failures_tenant_read_own ON whatsapp_connection_failures
  FOR SELECT
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = whatsapp_connection_failures.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

-- Nenhum Tenant lê as falhas de outra empresa: a lista completa é exclusiva
-- da administração da plataforma.
CREATE POLICY whatsapp_connection_failures_platform_read ON whatsapp_connection_failures
  FOR SELECT
  USING (app_platform_catalog());
