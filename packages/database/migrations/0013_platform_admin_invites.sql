ALTER TABLE tenants
  ADD COLUMN operational_status text NOT NULL DEFAULT 'ACTIVE'
  CHECK (operational_status IN ('ACTIVE', 'SUSPENDED'));

CREATE TABLE platform_admins (
  auth_subject text PRIMARY KEY REFERENCES admin_identities(auth_subject) ON DELETE CASCADE,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX platform_admins_single_active_idx
  ON platform_admins ((1))
  WHERE is_active;

CREATE UNIQUE INDEX memberships_one_active_tenant_per_identity_idx
  ON memberships (auth_subject)
  WHERE is_active;

CREATE UNIQUE INDEX memberships_one_active_owner_per_tenant_idx
  ON memberships (tenant_id)
  WHERE is_active AND role = 'OWNER';

CREATE TABLE tenant_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email text NOT NULL,
  invitee_name text,
  role text NOT NULL CHECK (role IN ('OWNER', 'MEMBER')),
  permissions text[] NOT NULL DEFAULT ARRAY[]::text[],
  token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED')),
  delivery_status text NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING', 'SENT', 'FAILED')),
  invited_by_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  last_sent_at timestamptz,
  accepted_at timestamptz,
  accepted_by_auth_subject text REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (role = 'MEMBER' OR cardinality(permissions) = 0),
  CHECK (
    permissions <@ ARRAY[
      'ASSUMIR_CHAT',
      'APROVAR_PAGAMENTOS',
      'VISUALIZAR_ORCAMENTOS',
      'APROVAR_REJEITAR_ORCAMENTOS',
      'GERENCIAR_EQUIPE'
    ]::text[]
  )
);

CREATE UNIQUE INDEX tenant_invitations_one_pending_email_idx
  ON tenant_invitations (tenant_id, lower(email))
  WHERE status = 'PENDING';

ALTER TABLE audit_events
  ADD COLUMN actor_scope text NOT NULL DEFAULT 'TENANT'
  CHECK (actor_scope IN ('TENANT', 'PLATFORM'));

CREATE FUNCTION app_is_platform_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM platform_admins
    WHERE auth_subject = current_setting('app.auth_subject', true)
      AND is_active
  );
$$;

CREATE FUNCTION app_platform_catalog() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.platform_catalog', true) = 'true'
    AND app_is_platform_admin();
$$;

CREATE FUNCTION app_platform_supports_tenant(target_tenant_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.platform_support', true) = 'true'
    AND NULLIF(current_setting('app.tenant_id', true), '')::uuid = target_tenant_id
    AND app_is_platform_admin();
$$;

CREATE FUNCTION stamp_audit_actor_scope() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.platform_support', true) = 'true'
     OR current_setting('app.platform_catalog', true) = 'true' THEN
    NEW.actor_scope := 'PLATFORM';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER audit_events_actor_scope
BEFORE INSERT ON audit_events
FOR EACH ROW EXECUTE FUNCTION stamp_audit_actor_scope();

ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_admins FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_admin_self_read ON platform_admins
  FOR SELECT USING (
    auth_subject = current_setting('app.auth_subject', true)
  );
CREATE POLICY platform_admin_operator_all ON platform_admins
  FOR ALL
  USING (current_setting('app.operator', true) = 'pulso')
  WITH CHECK (current_setting('app.operator', true) = 'pulso');

ALTER POLICY contacts_read ON contacts
  USING (
    (
      current_setting('app.worker', true) IN ('ingest', 'sales', 'media', 'notifications', 'lifecycle')
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = contacts.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

ALTER POLICY contacts_ingest ON contacts
  WITH CHECK (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

ALTER POLICY contacts_ingest_update ON contacts
  USING (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

ALTER POLICY conversations_read ON conversations
  USING (
    (
      current_setting('app.worker', true) IN ('ingest', 'sales', 'media', 'notifications', 'lifecycle')
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = conversations.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

ALTER POLICY conversations_ingest ON conversations
  WITH CHECK (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

ALTER POLICY conversations_ingest_update ON conversations
  USING (
    (
      current_setting('app.worker', true) = 'ingest'
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = conversations.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = conversations.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission IN (
                'ASSUMIR_CHAT',
                'APROVAR_REJEITAR_ORCAMENTOS'
              )
              AND membership_permissions.is_active
          )
        )
    )
    OR app_platform_supports_tenant(tenant_id)
  )
  WITH CHECK (
    (
      current_setting('app.worker', true) = 'ingest'
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = conversations.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = conversations.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission IN (
                'ASSUMIR_CHAT',
                'APROVAR_REJEITAR_ORCAMENTOS'
              )
              AND membership_permissions.is_active
          )
        )
    )
    OR app_platform_supports_tenant(tenant_id)
  );

ALTER POLICY messages_read ON messages
  USING (
    (
      current_setting('app.worker', true) IN ('ingest', 'sales', 'media', 'notifications', 'lifecycle')
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = messages.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

ALTER POLICY messages_ingest ON messages
  WITH CHECK (
    (
      current_setting('app.worker', true) = 'ingest'
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = messages.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = messages.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission IN (
                'ASSUMIR_CHAT',
                'APROVAR_REJEITAR_ORCAMENTOS'
              )
              AND membership_permissions.is_active
          )
        )
    )
    OR app_platform_supports_tenant(tenant_id)
  );

ALTER POLICY playbook_versions_tenant_read ON playbook_versions
  USING (
    (
      current_setting('app.worker', true) IN ('sales', 'ingest')
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = playbook_versions.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

ALTER POLICY active_playbooks_tenant_read ON active_playbooks
  USING (
    (
      current_setting('app.worker', true) IN ('sales', 'ingest')
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = active_playbooks.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

ALTER POLICY message_media_ingest ON message_media
  WITH CHECK (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY tenants_platform_catalog_read ON tenants FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY tenants_platform_catalog_insert ON tenants FOR INSERT
  WITH CHECK (app_platform_catalog());
CREATE POLICY tenants_platform_catalog_update ON tenants FOR UPDATE
  USING (app_platform_catalog()) WITH CHECK (app_platform_catalog());
CREATE POLICY tenants_platform_support_read ON tenants FOR SELECT
  USING (app_platform_supports_tenant(id));
CREATE POLICY tenants_invitation_read ON tenants FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE tenant_invitations.tenant_id = tenants.id
        AND tenant_invitations.token_sha256 = current_setting('app.invite_token_sha256', true)
    )
  );

CREATE POLICY admin_identities_platform_catalog_read ON admin_identities FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY admin_identities_platform_support_read ON admin_identities FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.auth_subject = admin_identities.auth_subject
        AND memberships.is_active
        AND app_platform_supports_tenant(memberships.tenant_id)
    )
  );

CREATE POLICY memberships_platform_catalog_read ON memberships FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY memberships_platform_support_read ON memberships FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY memberships_platform_support_insert ON memberships FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY memberships_platform_support_update ON memberships FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY membership_permissions_platform_support_read ON membership_permissions FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY membership_permissions_platform_support_insert ON membership_permissions FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY membership_permissions_platform_support_update ON membership_permissions FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY whatsapp_integrations_platform_catalog_read ON whatsapp_integrations FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY whatsapp_integrations_platform_support_read ON whatsapp_integrations FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));

CREATE POLICY contacts_platform_support_update ON contacts FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY messages_platform_support_insert ON messages FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY playbook_versions_platform_catalog_read ON playbook_versions FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY active_playbooks_platform_catalog_read ON active_playbooks FOR SELECT
  USING (app_platform_catalog());

CREATE POLICY audit_events_platform_support_read ON audit_events FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY audit_events_platform_support_insert ON audit_events FOR INSERT
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND app_platform_supports_tenant(tenant_id)
  );

CREATE POLICY opportunities_platform_support_read ON opportunities FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY opportunities_platform_support_insert ON opportunities FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY opportunities_platform_support_update ON opportunities FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY quote_requests_platform_support_read ON quote_requests FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY quote_requests_platform_support_update ON quote_requests FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY quote_versions_platform_support_read ON quote_versions FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY quote_versions_platform_support_insert ON quote_versions FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY quote_versions_platform_support_update ON quote_versions FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY payment_verifications_platform_support_read ON payment_verifications FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY payment_verifications_platform_support_update ON payment_verifications FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY actionable_pendencies_platform_support_read ON actionable_pendencies FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY notification_attempts_platform_support_read ON notification_attempts FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY message_media_platform_support_read ON message_media FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));

CREATE POLICY privacy_requests_platform_support_read ON privacy_requests FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY privacy_requests_platform_support_insert ON privacy_requests FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY privacy_requests_platform_support_update ON privacy_requests FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

ALTER TABLE tenant_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_invitations FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_invitations_platform_catalog_all ON tenant_invitations FOR ALL
  USING (app_platform_catalog()) WITH CHECK (app_platform_catalog());
CREATE POLICY tenant_invitations_platform_support_all ON tenant_invitations FOR ALL
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY tenant_invitations_team_manager_read ON tenant_invitations FOR SELECT
  USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
CREATE POLICY tenant_invitations_team_manager_insert ON tenant_invitations FOR INSERT
  WITH CHECK (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
  );
CREATE POLICY tenant_invitations_team_manager_update ON tenant_invitations FOR UPDATE
  USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
  )
  WITH CHECK (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
  );
CREATE POLICY tenant_invitations_token_read ON tenant_invitations FOR SELECT
  USING (token_sha256 = current_setting('app.invite_token_sha256', true));
CREATE POLICY tenant_invitations_token_update ON tenant_invitations FOR UPDATE
  USING (
    token_sha256 = current_setting('app.invite_token_sha256', true)
    AND current_setting('app.auth_subject', true) <> ''
  )
  WITH CHECK (
    token_sha256 = current_setting('app.invite_token_sha256', true)
    AND accepted_by_auth_subject = current_setting('app.auth_subject', true)
  );

CREATE POLICY memberships_invitation_insert ON memberships FOR INSERT
  WITH CHECK (
    auth_subject = current_setting('app.auth_subject', true)
    AND is_active
    AND EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE token_sha256 = current_setting('app.invite_token_sha256', true)
        AND tenant_invitations.tenant_id = memberships.tenant_id
        AND tenant_invitations.role = memberships.role
        AND lower(tenant_invitations.email) = lower(current_setting('app.auth_email', true))
        AND tenant_invitations.status = 'PENDING'
        AND tenant_invitations.expires_at > now()
    )
  );
CREATE POLICY memberships_invitation_update ON memberships FOR UPDATE
  USING (
    auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE token_sha256 = current_setting('app.invite_token_sha256', true)
        AND tenant_invitations.tenant_id = memberships.tenant_id
        AND tenant_invitations.role = memberships.role
        AND lower(tenant_invitations.email) = lower(current_setting('app.auth_email', true))
        AND tenant_invitations.status = 'PENDING'
        AND tenant_invitations.expires_at > now()
    )
  )
  WITH CHECK (
    auth_subject = current_setting('app.auth_subject', true)
    AND is_active
  );

CREATE POLICY membership_permissions_invitation_insert ON membership_permissions FOR INSERT
  WITH CHECK (
    auth_subject = current_setting('app.auth_subject', true)
    AND is_active
    AND EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE token_sha256 = current_setting('app.invite_token_sha256', true)
        AND tenant_invitations.tenant_id = membership_permissions.tenant_id
        AND tenant_invitations.role = 'MEMBER'
        AND membership_permissions.permission = ANY(tenant_invitations.permissions)
        AND lower(tenant_invitations.email) = lower(current_setting('app.auth_email', true))
        AND tenant_invitations.status = 'PENDING'
        AND tenant_invitations.expires_at > now()
    )
  );
CREATE POLICY membership_permissions_invitation_update ON membership_permissions FOR UPDATE
  USING (
    auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE token_sha256 = current_setting('app.invite_token_sha256', true)
        AND tenant_invitations.tenant_id = membership_permissions.tenant_id
        AND tenant_invitations.role = 'MEMBER'
        AND lower(tenant_invitations.email) = lower(current_setting('app.auth_email', true))
        AND tenant_invitations.status = 'PENDING'
        AND tenant_invitations.expires_at > now()
    )
  )
  WITH CHECK (auth_subject = current_setting('app.auth_subject', true));
