ALTER TABLE contacts
  ADD COLUMN relationship text NOT NULL DEFAULT 'LEAD'
    CHECK (relationship IN ('LEAD', 'CUSTOMER'));

ALTER TABLE opportunities
  ADD COLUMN result text CHECK (result IN ('WON', 'LOST')),
  ADD COLUMN won_at timestamptz,
  ADD COLUMN won_by_auth_subject text REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT;

CREATE TABLE payment_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  opportunity_id uuid NOT NULL,
  quote_request_id uuid NOT NULL,
  quote_version integer NOT NULL,
  source_external_message_id text NOT NULL,
  expected_amount_cents bigint CHECK (expected_amount_cents > 0),
  payment_purpose text NOT NULL DEFAULT 'CLOSE_POLICY',
  status text NOT NULL DEFAULT 'PENDING_VERIFICATION'
    CHECK (status IN ('PENDING_VERIFICATION', 'CONFIRMED', 'AMOUNT_MISMATCH', 'NOT_FOUND', 'CANCELLED')),
  confirmed_amount_cents bigint CHECK (confirmed_amount_cents > 0),
  verified_by_auth_subject text REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  verified_at timestamptz,
  decision_note text,
  receipt_received_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_external_message_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, opportunity_id) REFERENCES opportunities(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, quote_request_id, quote_version)
    REFERENCES quote_versions(tenant_id, quote_request_id, version)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, source_external_message_id)
    REFERENCES messages(tenant_id, external_message_id)
    ON DELETE RESTRICT
);

CREATE INDEX payment_verifications_pending_idx
  ON payment_verifications (tenant_id, status, receipt_received_at)
  WHERE status = 'PENDING_VERIFICATION';

CREATE POLICY quote_requests_payment_read ON quote_requests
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
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
          )
        )
    )
  );

CREATE POLICY quote_versions_payment_read ON quote_versions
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
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
          )
        )
    )
  );

ALTER TABLE payment_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_verifications FORCE ROW LEVEL SECURITY;

CREATE POLICY payment_verifications_worker_all ON payment_verifications
  FOR ALL
  USING (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY payment_verifications_authorized_read ON payment_verifications
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = payment_verifications.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = payment_verifications.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
          )
        )
    )
  );

CREATE POLICY payment_verifications_authorized_update ON payment_verifications
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = payment_verifications.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = payment_verifications.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
          )
        )
    )
  )
  WITH CHECK (
    verified_by_auth_subject IS NULL
    OR verified_by_auth_subject = current_setting('app.auth_subject', true)
  );

CREATE POLICY contacts_payment_update ON contacts
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = contacts.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = contacts.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
          )
        )
    )
  );

CREATE POLICY opportunities_payment_update ON opportunities
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = opportunities.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = opportunities.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
          )
        )
    )
  );

CREATE POLICY conversations_payment_update ON conversations
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = conversations.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = conversations.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
          )
        )
    )
  );
