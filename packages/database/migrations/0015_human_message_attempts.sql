CREATE TABLE human_message_attempts (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  actor_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'SENDING'
    CHECK (status IN ('SENDING', 'SENT', 'UNCERTAIN', 'FAILED')),
  external_message_id text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id, idempotency_key),
  FOREIGN KEY (tenant_id, conversation_id)
    REFERENCES conversations(tenant_id, id)
    ON DELETE CASCADE
);

ALTER TABLE human_message_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE human_message_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY human_message_attempts_actor_all ON human_message_attempts
  FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND (
      EXISTS (
        SELECT 1 FROM memberships
        WHERE memberships.tenant_id = human_message_attempts.tenant_id
          AND memberships.auth_subject = current_setting('app.auth_subject', true)
          AND memberships.is_active
      )
      OR app_platform_supports_tenant(tenant_id)
    )
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND actor_auth_subject = current_setting('app.auth_subject', true)
    AND (
      EXISTS (
        SELECT 1 FROM memberships
        WHERE memberships.tenant_id = human_message_attempts.tenant_id
          AND memberships.auth_subject = current_setting('app.auth_subject', true)
          AND memberships.is_active
      )
      OR app_platform_supports_tenant(tenant_id)
    )
  );
