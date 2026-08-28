ALTER TABLE conversations
  ADD COLUMN control_state text NOT NULL DEFAULT 'AI_ACTIVE'
    CHECK (control_state IN ('AI_ACTIVE', 'HUMAN_ACTIVE')),
  ADD COLUMN human_owner_auth_subject text REFERENCES admin_identities(auth_subject) ON DELETE SET NULL,
  ADD COLUMN control_updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN phone_number_id text;

UPDATE conversations
SET phone_number_id = source.phone_number_id
FROM (
  SELECT DISTINCT ON (tenant_id, conversation_id)
         tenant_id, conversation_id, phone_number_id
  FROM conversation_jobs
  ORDER BY tenant_id, conversation_id, updated_at DESC
) AS source
WHERE conversations.tenant_id = source.tenant_id
  AND conversations.id = source.conversation_id;

UPDATE conversations
SET phone_number_id = only_integration.phone_number_id
FROM (
  SELECT tenant_id, min(phone_number_id) AS phone_number_id
  FROM whatsapp_integrations
  GROUP BY tenant_id
  HAVING count(*) = 1
) AS only_integration
WHERE conversations.tenant_id = only_integration.tenant_id
  AND conversations.phone_number_id IS NULL;

ALTER TABLE conversations
  ADD CONSTRAINT conversations_whatsapp_integration_fk
  FOREIGN KEY (tenant_id, phone_number_id)
  REFERENCES whatsapp_integrations(tenant_id, phone_number_id)
  ON DELETE RESTRICT;

CREATE TABLE membership_permissions (
  tenant_id uuid NOT NULL,
  auth_subject text NOT NULL,
  permission text NOT NULL CHECK (
    permission IN (
      'ASSUMIR_CHAT',
      'APROVAR_PAGAMENTOS',
      'VISUALIZAR_ORCAMENTOS',
      'APROVAR_REJEITAR_ORCAMENTOS',
      'GERENCIAR_EQUIPE'
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, auth_subject, permission),
  FOREIGN KEY (tenant_id, auth_subject)
    REFERENCES memberships(tenant_id, auth_subject)
    ON DELETE CASCADE
);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_target_idx
  ON audit_events (tenant_id, target_type, target_id, created_at DESC);

ALTER TABLE membership_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_permissions_self_read ON membership_permissions
  FOR SELECT USING (auth_subject = current_setting('app.auth_subject', true));

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_events_member_read ON audit_events
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = audit_events.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
    )
  );
CREATE POLICY audit_events_member_insert ON audit_events
  FOR INSERT WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = audit_events.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
    )
  );
