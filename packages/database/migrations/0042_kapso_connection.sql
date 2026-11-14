-- Conexão do WhatsApp pela Kapso. A conta reservada guarda o cliente Kapso
-- para que uma nova tentativa reutilize o mesmo cliente; a integração do
-- número guarda o segredo do webhook `kind: "meta"` cifrado pela API.
ALTER TABLE kapso_accounts
  ADD COLUMN kapso_customer_id text
    CHECK (kapso_customer_id IS NULL OR length(btrim(kapso_customer_id)) BETWEEN 1 AND 120);

ALTER TABLE whatsapp_integrations
  ADD COLUMN business_account_id text,
  ADD COLUMN display_phone_number text,
  ADD COLUMN provider text NOT NULL DEFAULT 'meta'
    CHECK (provider IN ('meta', 'kapso')),
  ADD COLUMN kapso_account_id uuid REFERENCES kapso_accounts(id) ON DELETE SET NULL,
  ADD COLUMN webhook_secret_ciphertext text,
  ADD COLUMN connected_at timestamptz;

-- Um número por Conta Kapso; tenants do Cloud API direto seguem com os campos
-- novos nulos e provider `meta`.
CREATE UNIQUE INDEX whatsapp_integrations_kapso_account_idx
  ON whatsapp_integrations (kapso_account_id)
  WHERE kapso_account_id IS NOT NULL;

ALTER TABLE whatsapp_integrations
  ADD CONSTRAINT whatsapp_integrations_kapso_fields_check CHECK (
    provider <> 'kapso'
    OR (kapso_account_id IS NOT NULL AND webhook_secret_ciphertext IS NOT NULL)
  );

-- A IA começa desligada em toda empresa nova. Empresas que já existiam
-- mantêm o comportamento atual, por isso o backfill para `true`.
ALTER TABLE tenants ADD COLUMN ai_enabled boolean NOT NULL DEFAULT false;
UPDATE tenants SET ai_enabled = true;

-- Idempotência dos webhooks de projeto da Kapso: a chave do evento é o
-- `X-Idempotency-Key` (ou o hash do corpo quando ele não vem). O payload bruto
-- nunca é persistido.
CREATE TABLE kapso_project_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kapso_account_id uuid NOT NULL REFERENCES kapso_accounts(id) ON DELETE CASCADE,
  event_key text NOT NULL CHECK (length(btrim(event_key)) BETWEEN 1 AND 200),
  event_type text NOT NULL CHECK (length(btrim(event_type)) BETWEEN 1 AND 120),
  phone_number_id text,
  processed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kapso_account_id, event_key)
);

ALTER TABLE kapso_project_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE kapso_project_webhook_events FORCE ROW LEVEL SECURITY;

CREATE POLICY kapso_project_webhook_events_onboarding_all ON kapso_project_webhook_events
  FOR ALL
  USING (current_setting('app.worker', true) = 'onboarding')
  WITH CHECK (current_setting('app.worker', true) = 'onboarding');

-- O receptor do webhook de projeto precisa achar a conta pelo `project.id` do
-- payload antes de validar a assinatura; o worker de onboarding é interno.
CREATE POLICY kapso_accounts_onboarding_read ON kapso_accounts
  FOR SELECT
  USING (current_setting('app.worker', true) = 'onboarding');

CREATE POLICY kapso_accounts_onboarding_update ON kapso_accounts
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'onboarding'
    AND status = 'in_use'
    AND tenant_id IS NOT NULL
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'onboarding'
    AND tenant_id IS NOT NULL
  );

-- A integração é gravada só para o tenant dono da conta reservada. A leitura
-- por `phone_number_id` já é permitida pela política existente, o que deixa o
-- worker detectar um número que pertença a outra empresa sem alterá-lo.
CREATE POLICY whatsapp_integrations_onboarding_read ON whatsapp_integrations
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'onboarding'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY whatsapp_integrations_onboarding_insert ON whatsapp_integrations
  FOR INSERT
  WITH CHECK (
    current_setting('app.worker', true) = 'onboarding'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND provider = 'kapso'
  );

CREATE POLICY whatsapp_integrations_onboarding_update ON whatsapp_integrations
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'onboarding'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'onboarding'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND provider = 'kapso'
  );
