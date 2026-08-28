CREATE TABLE admin_identities (
  auth_subject text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenants (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  auth_subject text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('OWNER', 'MEMBER')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, auth_subject)
);

CREATE INDEX memberships_auth_subject_idx ON memberships(auth_subject);

ALTER TABLE admin_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_identity_self ON admin_identities
  FOR SELECT
  USING (auth_subject = current_setting('app.auth_subject', true));

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_self ON memberships
  FOR SELECT
  USING (auth_subject = current_setting('app.auth_subject', true));

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_membership_select ON tenants
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM memberships
      WHERE memberships.tenant_id = tenants.id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
    )
  );
