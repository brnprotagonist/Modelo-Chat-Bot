ALTER TABLE opportunities
  DROP CONSTRAINT opportunities_tenant_id_conversation_id_key;

ALTER TABLE opportunities
  ADD COLUMN started_at timestamptz;

UPDATE opportunities
SET started_at = COALESCE(
  (
    SELECT min(messages.received_at)
    FROM messages
    WHERE messages.tenant_id = opportunities.tenant_id
      AND messages.conversation_id = opportunities.conversation_id
  ),
  opportunities.created_at
);

ALTER TABLE opportunities
  ALTER COLUMN started_at SET NOT NULL,
  ALTER COLUMN started_at SET DEFAULT now();

ALTER TABLE opportunities
  ADD COLUMN lost_reason text CHECK (
    lost_reason IN (
      'PRICE',
      'TIMING_POSTPONED',
      'COMPETITOR',
      'TRUST',
      'FINANCIAL_CONSTRAINT',
      'NO_FIT',
      'NO_RESPONSE',
      'OTHER'
    )
  ),
  ADD COLUMN lost_note text,
  ADD COLUMN lost_at timestamptz,
  ADD COLUMN lost_by_auth_subject text REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  ADD CONSTRAINT opportunities_lost_fields_check CHECK (
    (
      result = 'LOST'
      AND lost_reason IS NOT NULL
      AND lost_at IS NOT NULL
      AND lost_by_auth_subject IS NOT NULL
      AND (lost_reason <> 'OTHER' OR NULLIF(BTRIM(lost_note), '') IS NOT NULL)
    )
    OR (
      result IS DISTINCT FROM 'LOST'
      AND lost_reason IS NULL
      AND lost_note IS NULL
      AND lost_at IS NULL
      AND lost_by_auth_subject IS NULL
    )
  );

CREATE UNIQUE INDEX opportunities_one_open_per_conversation_idx
  ON opportunities (tenant_id, conversation_id)
  WHERE result IS NULL;

CREATE INDEX opportunities_contact_history_idx
  ON opportunities (tenant_id, contact_id, created_at DESC);

CREATE POLICY opportunities_owner_insert ON opportunities
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = opportunities.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
    )
  );

CREATE POLICY opportunities_owner_update ON opportunities
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = opportunities.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = opportunities.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
    )
  );

ALTER TABLE quote_requests DROP CONSTRAINT quote_requests_status_check;
ALTER TABLE quote_requests
  ADD CONSTRAINT quote_requests_status_check CHECK (
    status IN ('PENDING', 'APPROVED', 'SENT', 'REVALIDATION_REQUIRED', 'CANCELLED')
  );
