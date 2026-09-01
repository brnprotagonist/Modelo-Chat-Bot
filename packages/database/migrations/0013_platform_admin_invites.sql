CREATE TABLE platform_admins (
  auth_subject text PRIMARY KEY REFERENCES admin_identities(auth_subject) ON DELETE CASCADE,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
