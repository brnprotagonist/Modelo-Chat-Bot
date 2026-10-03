ALTER POLICY membership_permissions_team_manager_read ON membership_permissions
  USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

ALTER POLICY membership_permissions_team_manager_update ON membership_permissions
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
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = membership_permissions.tenant_id
        AND memberships.auth_subject = membership_permissions.auth_subject
        AND memberships.role = 'MEMBER'
        AND memberships.is_active
    )
  );
