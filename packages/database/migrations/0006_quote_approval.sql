CREATE TABLE quote_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  opportunity_id uuid NOT NULL,
  source_external_message_id text NOT NULL,
  scope_snapshot jsonb NOT NULL CHECK (jsonb_typeof(scope_snapshot) = 'object'),
  scope_fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'SENT', 'REVALIDATION_REQUIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_external_message_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, opportunity_id) REFERENCES opportunities(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, source_external_message_id)
    REFERENCES messages(tenant_id, external_message_id)
    ON DELETE RESTRICT
);

CREATE INDEX quote_requests_pending_idx
  ON quote_requests (tenant_id, status, created_at)
  WHERE status = 'PENDING';

CREATE TABLE quote_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  quote_request_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  value_type text NOT NULL CHECK (value_type IN ('ESTIMATE', 'FINAL')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  conditions text,
  approved_by_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  approved_at timestamptz NOT NULL DEFAULT now(),
  send_state text NOT NULL DEFAULT 'SENDING' CHECK (send_state IN ('SENDING', 'SENT', 'UNCERTAIN')),
  external_message_id text,
  presented_at timestamptz,
  expires_at timestamptz,
  UNIQUE (tenant_id, quote_request_id, version),
  FOREIGN KEY (tenant_id, quote_request_id)
    REFERENCES quote_requests(tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX quote_versions_request_idx
  ON quote_versions (tenant_id, quote_request_id, version DESC);

ALTER TABLE quote_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE quote_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY quote_requests_worker_all ON quote_requests
  FOR ALL
  USING (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
CREATE POLICY quote_requests_authorized_read ON quote_requests
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = quote_requests.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = quote_requests.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission IN (
                'VISUALIZAR_ORCAMENTOS', 'APROVAR_REJEITAR_ORCAMENTOS'
              )
          )
        )
    )
  );
CREATE POLICY quote_requests_authorized_update ON quote_requests
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = quote_requests.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = quote_requests.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_REJEITAR_ORCAMENTOS'
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = quote_requests.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = quote_requests.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_REJEITAR_ORCAMENTOS'
          )
        )
    )
  );

ALTER TABLE quote_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE quote_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY quote_versions_authorized_read ON quote_versions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = quote_versions.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = quote_versions.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission IN (
                'VISUALIZAR_ORCAMENTOS', 'APROVAR_REJEITAR_ORCAMENTOS'
              )
          )
        )
    )
  );
CREATE POLICY quote_versions_authorized_insert ON quote_versions
  FOR INSERT WITH CHECK (
    approved_by_auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = quote_versions.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = quote_versions.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_REJEITAR_ORCAMENTOS'
          )
        )
    )
  );
CREATE POLICY quote_versions_authorized_update ON quote_versions
  FOR UPDATE
  USING (
    approved_by_auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = quote_versions.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = quote_versions.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_REJEITAR_ORCAMENTOS'
          )
        )
    )
  )
  WITH CHECK (
    approved_by_auth_subject = current_setting('app.auth_subject', true)
  );
