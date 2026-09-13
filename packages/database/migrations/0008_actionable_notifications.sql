CREATE TABLE actionable_pendencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (
    kind IN ('QUOTE_REQUEST', 'PAYMENT_VERIFICATION', 'HUMAN_REQUEST', 'CRITICAL_BLOCK')
  ),
  dedupe_key text NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  conversation_id uuid,
  required_permission text NOT NULL CHECK (
    required_permission IN ('APROVAR_REJEITAR_ORCAMENTOS', 'APROVAR_PAGAMENTOS', 'ASSUMIR_CHAT')
  ),
  reason_code text,
  status text NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'RESOLVED', 'ASSUMED', 'REPLACED')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  notification_sequence integer NOT NULL DEFAULT 0 CHECK (notification_sequence >= 0),
  next_notification_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, conversation_id)
    REFERENCES conversations(tenant_id, id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX actionable_pendencies_open_dedupe_idx
  ON actionable_pendencies (tenant_id, kind, dedupe_key)
  WHERE status = 'OPEN';

CREATE INDEX actionable_pendencies_due_idx
  ON actionable_pendencies (next_notification_at, opened_at)
  WHERE status = 'OPEN';

CREATE TABLE notification_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  pendency_id uuid NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  recipient_auth_subject text NOT NULL,
  status text NOT NULL DEFAULT 'SENDING'
    CHECK (status IN ('SENDING', 'SENT', 'FAILED')),
  attempted_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  error text,
  UNIQUE (tenant_id, pendency_id, sequence, recipient_auth_subject),
  FOREIGN KEY (tenant_id, pendency_id)
    REFERENCES actionable_pendencies(tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX notification_attempts_pendency_idx
  ON notification_attempts (tenant_id, pendency_id, sequence);

ALTER TABLE actionable_pendencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE actionable_pendencies FORCE ROW LEVEL SECURITY;
CREATE POLICY actionable_pendencies_worker_all ON actionable_pendencies
  FOR ALL
  USING (current_setting('app.worker', true) IN ('sales', 'notifications'))
  WITH CHECK (current_setting('app.worker', true) IN ('sales', 'notifications'));
CREATE POLICY actionable_pendencies_member_read ON actionable_pendencies
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM memberships
      WHERE memberships.tenant_id = actionable_pendencies.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1
            FROM membership_permissions
            WHERE membership_permissions.tenant_id = actionable_pendencies.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = actionable_pendencies.required_permission
          )
        )
    )
  );

ALTER TABLE notification_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY notification_attempts_worker_all ON notification_attempts
  FOR ALL
  USING (current_setting('app.worker', true) = 'notifications')
  WITH CHECK (current_setting('app.worker', true) = 'notifications');
CREATE POLICY notification_attempts_member_read ON notification_attempts
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM actionable_pendencies
      WHERE actionable_pendencies.tenant_id = notification_attempts.tenant_id
        AND actionable_pendencies.id = notification_attempts.pendency_id
    )
  );

CREATE POLICY memberships_notification_worker_select ON memberships
  FOR SELECT USING (
    current_setting('app.worker', true) = 'notifications'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY membership_permissions_notification_worker_select ON membership_permissions
  FOR SELECT USING (
    current_setting('app.worker', true) = 'notifications'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
