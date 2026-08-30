ALTER TABLE memberships
  ADD COLUMN is_active boolean NOT NULL DEFAULT true;

ALTER TABLE membership_permissions
  ADD COLUMN is_active boolean NOT NULL DEFAULT true;

ALTER POLICY membership_self ON memberships
  USING (
    auth_subject = current_setting('app.auth_subject', true)
    AND is_active
  );

ALTER POLICY membership_permissions_self_read ON membership_permissions
  USING (
    auth_subject = current_setting('app.auth_subject', true)
    AND is_active
  );

CREATE POLICY admin_identity_self_insert ON admin_identities
  FOR INSERT WITH CHECK (auth_subject = current_setting('app.auth_subject', true));
CREATE POLICY admin_identity_self_update ON admin_identities
  FOR UPDATE
  USING (auth_subject = current_setting('app.auth_subject', true))
  WITH CHECK (auth_subject = current_setting('app.auth_subject', true));
CREATE POLICY admin_identity_team_read ON admin_identities
  FOR SELECT USING (
    current_setting('app.team_manager', true) = 'true'
    AND (
      lower(email) = lower(current_setting('app.target_email', true))
      OR EXISTS (
        SELECT 1 FROM memberships
        WHERE memberships.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND memberships.auth_subject = admin_identities.auth_subject
          AND memberships.is_active
      )
    )
  );

CREATE POLICY memberships_team_manager_read ON memberships
  FOR SELECT USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND is_active
  );
CREATE POLICY memberships_team_manager_target_read ON memberships
  FOR SELECT USING (
    current_setting('app.team_manager', true) = 'true'
    AND auth_subject = current_setting('app.target_auth_subject', true)
  );
CREATE POLICY memberships_team_manager_insert ON memberships
  FOR INSERT WITH CHECK (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
    AND is_active
  );
CREATE POLICY memberships_team_manager_update ON memberships
  FOR UPDATE
  USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
  );

CREATE POLICY membership_permissions_team_manager_read ON membership_permissions
  FOR SELECT USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND is_active
  );
CREATE POLICY membership_permissions_team_manager_insert ON membership_permissions
  FOR INSERT WITH CHECK (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND is_active
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = membership_permissions.tenant_id
        AND memberships.auth_subject = membership_permissions.auth_subject
        AND memberships.role = 'MEMBER'
        AND memberships.is_active
    )
  );
CREATE POLICY membership_permissions_team_manager_update ON membership_permissions
  FOR UPDATE
  USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = membership_permissions.tenant_id
        AND memberships.auth_subject = membership_permissions.auth_subject
        AND memberships.role = 'MEMBER'
        AND memberships.is_active
    )
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
