-- Conexão do Google Agenda por empresa (#437). O refresh token fica cifrado
-- pela API; o painel nunca recebe o segredo, só e-mail, estado e data.
CREATE TABLE tenant_google_calendar_connections (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  account_email text
    CHECK (account_email IS NULL OR length(btrim(account_email)) BETWEEN 3 AND 320),
  refresh_token_ciphertext text,
  scopes text[] NOT NULL DEFAULT '{}',
  connected_at timestamptz,
  disconnected_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (refresh_token_ciphertext IS NULL OR connected_at IS NOT NULL),
  CHECK (disconnected_at IS NULL OR refresh_token_ciphertext IS NULL)
);

ALTER TABLE tenant_google_calendar_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_google_calendar_connections FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_google_calendar_connections_member_read
  ON tenant_google_calendar_connections
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_google_calendar_connections.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

CREATE POLICY tenant_google_calendar_connections_owner_insert
  ON tenant_google_calendar_connections
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_google_calendar_connections.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

CREATE POLICY tenant_google_calendar_connections_owner_update
  ON tenant_google_calendar_connections
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_google_calendar_connections.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_google_calendar_connections.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

-- O `state` do OAuth é assinado pela API e aponta para esta linha pelo hash do
-- nonce. O `code_verifier` do PKCE fica só no servidor até a volta do Google.
-- `browser_token_hash` prende o fluxo ao navegador que o iniciou: o valor
-- aleatório vai num cookie HttpOnly e o banco guarda só o SHA-256 dele.
CREATE TABLE google_calendar_oauth_states (
  nonce_hash text PRIMARY KEY CHECK (nonce_hash ~ '^[a-f0-9]{64}$'),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  auth_subject text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE CASCADE,
  browser_token_hash text NOT NULL CHECK (browser_token_hash ~ '^[a-f0-9]{64}$'),
  code_verifier text NOT NULL
    CHECK (length(code_verifier) BETWEEN 43 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE INDEX google_calendar_oauth_states_tenant_idx
  ON google_calendar_oauth_states (tenant_id, expires_at);

ALTER TABLE google_calendar_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_calendar_oauth_states FORCE ROW LEVEL SECURITY;

CREATE POLICY google_calendar_oauth_states_owner_read
  ON google_calendar_oauth_states
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_oauth_states.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

CREATE POLICY google_calendar_oauth_states_owner_insert
  ON google_calendar_oauth_states
  FOR INSERT WITH CHECK (
    auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_oauth_states.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

CREATE POLICY google_calendar_oauth_states_owner_update
  ON google_calendar_oauth_states
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_oauth_states.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_oauth_states.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

CREATE POLICY google_calendar_oauth_states_owner_delete
  ON google_calendar_oauth_states
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_oauth_states.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );
