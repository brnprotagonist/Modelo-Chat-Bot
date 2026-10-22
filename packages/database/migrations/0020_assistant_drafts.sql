-- Drafts are intentionally separate from published playbooks and sales workers.
CREATE TABLE assistant_drafts (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'DRAFT' CHECK (state = 'DRAFT'),
  assistant_name text NOT NULL CHECK (char_length(btrim(assistant_name)) BETWEEN 1 AND 60),
  personality text NOT NULL CHECK (personality IN (
    'FRIENDLY_CLOSE', 'PROFESSIONAL_DIRECT', 'CASUAL_WELCOMING'
  )),
  objective_text text NOT NULL CHECK (char_length(btrim(objective_text)) BETWEEN 1 AND 2000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_by_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE assistant_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_drafts FORCE ROW LEVEL SECURITY;

CREATE POLICY assistant_draft_member_read ON assistant_drafts FOR SELECT USING (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM memberships
    WHERE memberships.tenant_id = assistant_drafts.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.is_active
  )
);

CREATE POLICY assistant_draft_owner_insert ON assistant_drafts FOR INSERT WITH CHECK (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND updated_by_auth_subject = current_setting('app.auth_subject', true)
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = assistant_drafts.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.is_active AND memberships.role = 'OWNER'
      AND tenants.operational_status = 'ACTIVE'
  )
);

CREATE POLICY assistant_draft_owner_update ON assistant_drafts FOR UPDATE USING (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = assistant_drafts.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.is_active AND memberships.role = 'OWNER'
      AND tenants.operational_status = 'ACTIVE'
  )
) WITH CHECK (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND updated_by_auth_subject = current_setting('app.auth_subject', true)
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = assistant_drafts.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.is_active AND memberships.role = 'OWNER'
      AND tenants.operational_status = 'ACTIVE'
  )
);
