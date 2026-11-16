-- Alertas operacionais: conexão caída, limites mensais de mensagens e reserva
-- de contas. A chave única (kind, scope, period, occurrence) garante um alerta
-- por ocorrência e por mês, mesmo com o worker rodando várias vezes.
CREATE TABLE operational_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN (
    'connection_down',
    'number_message_limit',
    'account_message_limit',
    'account_message_limit_reached',
    'reserve_low',
    'reserve_empty'
  )),
  scope text NOT NULL CHECK (length(btrim(scope)) BETWEEN 1 AND 200),
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  kapso_account_id uuid REFERENCES kapso_accounts(id) ON DELETE CASCADE,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  occurrence text NOT NULL CHECK (length(btrim(occurrence)) BETWEEN 1 AND 200),
  message text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 500),
  action_url text CHECK (action_url IS NULL OR length(action_url) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  emailed_at timestamptz,
  resolved_at timestamptz
);

CREATE UNIQUE INDEX operational_alerts_occurrence_idx
  ON operational_alerts (kind, scope, period, occurrence);

CREATE INDEX operational_alerts_pending_email_idx
  ON operational_alerts (created_at)
  WHERE emailed_at IS NULL;

CREATE INDEX operational_alerts_tenant_active_idx
  ON operational_alerts (tenant_id, created_at DESC)
  WHERE resolved_at IS NULL;

ALTER TABLE operational_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE operational_alerts FORCE ROW LEVEL SECURITY;

-- O worker de alertas e o receptor de projeto gravam alertas. O worker de
-- vendas lê só o bloqueio da própria empresa.
CREATE POLICY operational_alerts_worker_all ON operational_alerts
  FOR ALL
  USING (current_setting('app.worker', true) IN ('alerts', 'onboarding'))
  WITH CHECK (current_setting('app.worker', true) IN ('alerts', 'onboarding'));

CREATE POLICY operational_alerts_sales_read ON operational_alerts
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- A empresa lê só os próprios alertas ativos.
CREATE POLICY operational_alerts_tenant_read ON operational_alerts
  FOR SELECT
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = operational_alerts.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
  );

-- O PLATFORM_ADMIN lê os alertas sem empresa (limites de conta e reserva).
CREATE POLICY operational_alerts_platform_read ON operational_alerts
  FOR SELECT
  USING (tenant_id IS NULL AND app_platform_catalog());

-- A conexão caída é marcada na integração; reconectar limpa a marca.
ALTER TABLE whatsapp_integrations ADD COLUMN disconnected_at timestamptz;

-- O worker de alertas conta mensagens da empresa sob o próprio principal.
CREATE POLICY messages_alerts_read ON messages
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- O worker lê contas em uso e a reserva para calcular os limites do mês.
CREATE POLICY kapso_accounts_alerts_read ON kapso_accounts
  FOR SELECT
  USING (current_setting('app.worker', true) = 'alerts');

-- O worker lê o nome da empresa e os números integrados sem tenant fixo.
CREATE POLICY tenants_alerts_read ON tenants
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

CREATE POLICY whatsapp_integrations_alerts_read ON whatsapp_integrations
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

-- O worker conta mensagens por número através da conversa.
CREATE POLICY conversations_alerts_read ON conversations
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- O worker resolve o e-mail do Proprietário da empresa.
CREATE POLICY memberships_alerts_owner_read ON memberships
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND memberships.role = 'OWNER'
    AND memberships.is_active
    AND memberships.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY admin_identities_alerts_owner_read ON admin_identities
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.auth_subject = admin_identities.auth_subject
        AND memberships.role = 'OWNER'
        AND memberships.is_active
        AND memberships.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );
