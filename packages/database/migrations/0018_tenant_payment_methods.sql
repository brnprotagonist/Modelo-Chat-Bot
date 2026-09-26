CREATE TABLE tenant_payment_methods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  method text NOT NULL DEFAULT 'PIX' CHECK (method = 'PIX'),
  label text NOT NULL,
  pix_key_type text NOT NULL CHECK (pix_key_type IN ('CPF', 'CNPJ', 'EMAIL', 'PHONE', 'RANDOM')),
  pix_key text NOT NULL,
  recipient_name text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, pix_key)
);

CREATE UNIQUE INDEX tenant_payment_methods_one_default_idx
  ON tenant_payment_methods (tenant_id)
  WHERE is_default AND is_active;

CREATE INDEX tenant_payment_methods_tenant_idx
  ON tenant_payment_methods (tenant_id, is_active, created_at);

ALTER TABLE tenant_payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_payment_methods FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_payment_methods_owner_read ON tenant_payment_methods
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_payment_methods.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
    OR (
      current_setting('app.worker', true) = 'sales'
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

CREATE POLICY tenant_payment_methods_owner_insert ON tenant_payment_methods
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_payment_methods.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

CREATE POLICY tenant_payment_methods_owner_update ON tenant_payment_methods
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_payment_methods.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_payment_methods.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );
