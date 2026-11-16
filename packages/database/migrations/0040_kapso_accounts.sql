-- Reserva de contas Kapso: o PLATFORM_ADMIN cadastra contas e cada empresa usa
-- no máximo uma. A API key e o segredo do webhook ficam cifrados; o banco só
-- guarda o texto cifrado e os 4 últimos caracteres para identificação.
CREATE TABLE kapso_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  api_key_ciphertext text NOT NULL CHECK (length(api_key_ciphertext) BETWEEN 1 AND 2048),
  api_key_last4 text NOT NULL CHECK (api_key_last4 ~ '^[A-Za-z0-9_-]{4}$'),
  webhook_secret_ciphertext text NOT NULL
    CHECK (length(webhook_secret_ciphertext) BETWEEN 1 AND 2048),
  kapso_project_id text,
  kapso_webhook_id text,
  status text NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'in_use', 'disabled')),
  tenant_id uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  phone_number_id text,
  reserved_at timestamptz,
  released_at timestamptz,
  created_by_auth_subject text NOT NULL
    REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'in_use') = (tenant_id IS NOT NULL)),
  CHECK (phone_number_id IS NULL OR status = 'in_use'),
  CHECK (status <> 'in_use' OR reserved_at IS NOT NULL)
);

-- Uma empresa nunca segura duas contas em uso ao mesmo tempo; a conta é uma
-- linha única, então não há como pertencer a duas empresas.
CREATE UNIQUE INDEX kapso_accounts_one_in_use_per_tenant_idx
  ON kapso_accounts (tenant_id)
  WHERE status = 'in_use';

CREATE UNIQUE INDEX kapso_accounts_phone_number_idx
  ON kapso_accounts (phone_number_id)
  WHERE phone_number_id IS NOT NULL;

CREATE INDEX kapso_accounts_available_idx
  ON kapso_accounts (created_at, id)
  WHERE status = 'available';

ALTER TABLE kapso_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE kapso_accounts FORCE ROW LEVEL SECURITY;

-- O catálogo da plataforma cadastra, lista, desativa e libera contas.
CREATE POLICY kapso_accounts_platform_catalog_all ON kapso_accounts
  FOR ALL
  USING (app_platform_catalog())
  WITH CHECK (app_platform_catalog());

-- A empresa lê só o próprio vínculo, nunca a conta de outra.
CREATE POLICY kapso_accounts_tenant_read ON kapso_accounts
  FOR SELECT
  USING (
    tenant_id IS NOT NULL
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = kapso_accounts.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
  );

-- Reserva e liberação rodam no worker interno depois da checagem de
-- autorização do ator. O worker enxerga contas disponíveis e o próprio vínculo,
-- e só pode gravar o próprio tenant ou devolver a conta para a reserva.
CREATE POLICY kapso_accounts_worker_read ON kapso_accounts
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'kapso'
    AND (
      status = 'available'
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

CREATE POLICY kapso_accounts_worker_update ON kapso_accounts
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'kapso'
    AND (
      status = 'available'
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'kapso'
    AND (
      tenant_id IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );
