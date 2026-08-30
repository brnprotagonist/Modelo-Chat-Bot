ALTER TABLE messages
  ADD COLUMN content_expired_at timestamptz;

ALTER TABLE message_media
  ADD COLUMN raw_delete_requested_at timestamptz,
  ADD COLUMN content_expired_at timestamptz;

ALTER TABLE contacts
  ADD COLUMN anonymized_at timestamptz;

ALTER TABLE opportunities
  ADD COLUMN memory_expired_at timestamptz;

ALTER TABLE audit_events
  ADD COLUMN correlation_id text,
  ADD COLUMN expired_at timestamptz,
  ALTER COLUMN actor_auth_subject DROP NOT NULL;

CREATE INDEX messages_content_retention_idx
  ON messages (received_at)
  WHERE content_expired_at IS NULL;

CREATE INDEX contacts_memory_retention_idx
  ON contacts (updated_at)
  WHERE anonymized_at IS NULL;

CREATE INDEX audit_events_retention_idx
  ON audit_events (created_at)
  WHERE expired_at IS NULL;

CREATE TABLE privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  request_type text NOT NULL CHECK (request_type IN ('ACCESS', 'CORRECTION', 'DELETION')),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RESOLVED')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by_auth_subject text REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  resolution_summary text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts(tenant_id, id) ON DELETE RESTRICT,
  CHECK (
    (status = 'PENDING' AND resolved_at IS NULL AND resolved_by_auth_subject IS NULL AND resolution_summary IS NULL)
    OR
    (status = 'RESOLVED' AND resolved_at IS NOT NULL AND resolved_by_auth_subject IS NOT NULL AND resolution_summary IS NOT NULL)
  )
);

CREATE INDEX privacy_requests_contact_idx
  ON privacy_requests (tenant_id, contact_id, requested_at DESC);
ALTER TABLE privacy_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy_requests FORCE ROW LEVEL SECURITY;

CREATE POLICY privacy_requests_owner_read ON privacy_requests
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = privacy_requests.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

CREATE POLICY privacy_requests_owner_insert ON privacy_requests
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = privacy_requests.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

CREATE POLICY privacy_requests_owner_update ON privacy_requests
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = privacy_requests.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  )
  WITH CHECK (
    resolved_by_auth_subject IS NULL
    OR resolved_by_auth_subject = current_setting('app.auth_subject', true)
  );

ALTER POLICY audit_events_member_read ON audit_events
  USING (
    expired_at IS NULL
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = audit_events.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
  );

ALTER POLICY audit_events_member_insert ON audit_events
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = audit_events.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
  );

CREATE POLICY conversations_lifecycle_read ON conversations
  FOR SELECT
  USING (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY messages_lifecycle_all ON messages
  FOR ALL
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY message_media_lifecycle_all ON message_media
  FOR ALL
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY contacts_lifecycle_all ON contacts
  FOR ALL
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY opportunities_lifecycle_all ON opportunities
  FOR ALL
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY quote_requests_lifecycle_all ON quote_requests
  FOR ALL
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY quote_versions_lifecycle_all ON quote_versions
  FOR ALL
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY payment_verifications_lifecycle_all ON payment_verifications
  FOR ALL
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');

CREATE POLICY audit_events_lifecycle_all ON audit_events
  FOR ALL
  USING (current_setting('app.worker', true) = 'lifecycle')
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle');
