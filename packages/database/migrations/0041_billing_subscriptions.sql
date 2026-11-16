-- Assinatura mensal da empresa cobrada pela AmploPay. Uma empresa tem no
-- máximo uma assinatura corrente; o histórico vive em audit_events e no
-- billing_webhook_events. Documento, telefone e nome do pagador não ficam
-- aqui: só os identificadores necessários para casar webhooks e renovar.
CREATE TABLE billing_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider text NOT NULL DEFAULT 'amplopay' CHECK (provider = 'amplopay'),
  method text NOT NULL CHECK (method IN ('pix', 'card')),
  status text NOT NULL CHECK (status IN ('pending', 'active', 'paused', 'canceled')),
  plan_id text NOT NULL CHECK (length(btrim(plan_id)) BETWEEN 1 AND 120),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  -- Identificador enviado à AmploPay e identificadores devolvidos por ela.
  provider_identifier text NOT NULL UNIQUE,
  external_subscription_id text UNIQUE,
  external_customer_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  cancel_alert_sent_at timestamptz,
  pix_code text,
  pix_image text,
  kapso_released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'active' OR current_period_end IS NOT NULL),
  CHECK (pix_code IS NULL OR method = 'pix'),
  CHECK (pix_image IS NULL OR method = 'pix')
);

CREATE UNIQUE INDEX billing_subscriptions_one_per_tenant_idx
  ON billing_subscriptions (tenant_id);

CREATE INDEX billing_subscriptions_release_pending_idx
  ON billing_subscriptions (updated_at)
  WHERE status = 'canceled' AND kapso_released_at IS NULL;

-- Cada evento processado guarda só a chave de idempotência e o tipo. O
-- payload bruto contém CPF/telefone do pagador e nunca é persistido.
CREATE TABLE billing_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'amplopay' CHECK (provider = 'amplopay'),
  event_key text NOT NULL,
  event_type text NOT NULL CHECK (length(btrim(event_type)) BETWEEN 1 AND 120),
  external_subscription_id text,
  processed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_key)
);

ALTER TABLE billing_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_subscriptions FORCE ROW LEVEL SECURITY;

-- O painel lê apenas a assinatura da própria empresa.
CREATE POLICY billing_subscriptions_tenant_read ON billing_subscriptions
  FOR SELECT
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = billing_subscriptions.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
  );

-- Criação, webhook e regras de tempo rodam no worker `billing` depois da
-- checagem de autorização do ator. Sem tenant fixado, o worker enxerga a
-- tabela inteira para varrer vencimentos; com tenant, só a própria linha.
CREATE POLICY billing_subscriptions_worker_select ON billing_subscriptions
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'billing'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

CREATE POLICY billing_subscriptions_worker_insert ON billing_subscriptions
  FOR INSERT
  WITH CHECK (
    current_setting('app.worker', true) = 'billing'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

CREATE POLICY billing_subscriptions_worker_update ON billing_subscriptions
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'billing'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'billing'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

ALTER TABLE billing_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_webhook_events FORCE ROW LEVEL SECURITY;

CREATE POLICY billing_webhook_events_worker_all ON billing_webhook_events
  FOR ALL
  USING (current_setting('app.worker', true) = 'billing')
  WITH CHECK (current_setting('app.worker', true) = 'billing');

-- A liberação da conta Kapso no cancelamento precisa do OWNER do tenant para
-- chamar a mesma função de liberação usada pelo painel. O worker só lê o
-- vínculo de proprietário da empresa que está processando.
CREATE POLICY memberships_billing_owner_read ON memberships
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'billing'
    AND memberships.role = 'OWNER'
    AND memberships.is_active
    AND memberships.tenant_id =
      NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
