-- One tenant session independent of the publishable draft. Usage survives resets.
CREATE TABLE assistant_configurator_sessions (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  session jsonb,
  usage jsonb NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  quota_day date NOT NULL DEFAULT CURRENT_DATE,
  message_attempts integer NOT NULL DEFAULT 0,
  audio_attempts integer NOT NULL DEFAULT 0,
  session_attempts integer NOT NULL DEFAULT 0,
  reserved_micro_usd integer NOT NULL DEFAULT 0,
  active_run uuid,
  lease_until timestamptz,
  last_attempt_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (octet_length(session::text) <= 200000),
  CHECK (message_attempts >= 0 AND audio_attempts >= 0 AND session_attempts >= 0 AND reserved_micro_usd >= 0)
);
ALTER TABLE assistant_configurator_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_configurator_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY assistant_configurator_owner ON assistant_configurator_sessions FOR ALL USING (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = assistant_configurator_sessions.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.role = 'OWNER' AND memberships.is_active
      AND tenants.operational_status = 'ACTIVE'
  )
) WITH CHECK (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = assistant_configurator_sessions.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.role = 'OWNER' AND memberships.is_active
      AND tenants.operational_status = 'ACTIVE'
  )
);
CREATE POLICY assistant_configurator_lifecycle_read ON assistant_configurator_sessions FOR SELECT
  USING (current_setting('app.worker', true) = 'lifecycle');
CREATE POLICY assistant_configurator_lifecycle_expire ON assistant_configurator_sessions FOR UPDATE
  USING (current_setting('app.worker', true) = 'lifecycle' AND expires_at < now())
  WITH CHECK (current_setting('app.worker', true) = 'lifecycle' AND session IS NULL);
