-- Avisos ao proprietário enviados pela Administração da plataforma.
--
-- Cada envio real (POST /api/platform/tenants/:tenantId/owner-notice) grava
-- uma linha aqui e a auditoria `platform.owner_notice.sent` em audit_events,
-- na mesma transação, ANTES de o e-mail sair pelo Resend, como `PENDING`:
-- a chave é o `requestId` que o painel gera ao abrir o modal, e repetir o
-- mesmo pedido depois do envio responde o mesmo resultado sem reenviar.
-- Depois que o e-mail sai a linha vira `SENT`; se o envio falha, a auditoria
-- é apagada e a linha vira `FAILED`, fora da lista do painel. A tabela guarda
-- só o trecho inicial do texto: a auditoria não tem coluna de corpo, então é
-- daqui que o painel lê os últimos 5 avisos (data e começo do texto). Leitura
-- e escrita são exclusivas do catálogo da plataforma.
CREATE TABLE tenant_owner_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sent_by text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  recipient_email text NOT NULL,
  body_excerpt text NOT NULL,
  request_id uuid NOT NULL,
  send_status text NOT NULL DEFAULT 'PENDING'
    CHECK (send_status IN ('PENDING', 'SENT', 'FAILED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tenant_owner_notices_tenant_request_unique UNIQUE (tenant_id, request_id)
);

CREATE INDEX tenant_owner_notices_tenant_created_idx
  ON tenant_owner_notices (tenant_id, created_at DESC);

ALTER TABLE tenant_owner_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_owner_notices FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_owner_notices_platform_read ON tenant_owner_notices
  FOR SELECT
  USING (app_platform_catalog());

CREATE POLICY tenant_owner_notices_platform_insert ON tenant_owner_notices
  FOR INSERT
  WITH CHECK (
    app_platform_catalog()
    AND sent_by = current_setting('app.auth_subject', true)
  );

CREATE POLICY tenant_owner_notices_platform_update ON tenant_owner_notices
  FOR UPDATE
  USING (app_platform_catalog())
  WITH CHECK (app_platform_catalog());

-- Falha do envio: a auditoria do aviso ainda não enviado é apagada pelo
-- catálogo da plataforma, na mesma transação que marca a linha `FAILED`.
CREATE POLICY audit_events_platform_catalog_owner_notice_delete ON audit_events
  FOR DELETE
  USING (
    app_platform_catalog()
    AND action = 'platform.owner_notice.sent'
    AND target_type = 'TENANT'
  );

-- A auditoria do aviso usa o mesmo log das ações de plataforma, aceita só no
-- principal de catálogo e só para esta ação (molde da 0039/0070).
CREATE POLICY audit_events_platform_catalog_owner_notice_insert ON audit_events
  FOR INSERT
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND app_platform_catalog()
    AND action IN ('platform.owner_notice.sent')
    AND target_type = 'TENANT'
    AND target_id = tenant_id
    AND actor_scope = 'PLATFORM'
  );

-- Integrante do tenant e suporte da plataforma não forjam a linha do aviso.
ALTER POLICY audit_events_member_insert ON audit_events
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND action NOT IN (
      'TENANT_SUSPENDED',
      'TENANT_REACTIVATED',
      'tenant.billing_exemption.enabled',
      'tenant.billing_exemption.disabled',
      'platform.owner_notice.sent'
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
      'platform.owner_notice.sent'
    )
    AND app_platform_supports_tenant(tenant_id)
  );
