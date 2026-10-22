-- Immutable owner-approved catalog snapshots, distinct from the protected Playbook.
CREATE TABLE assistant_profile_versions (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 version integer NOT NULL CHECK (version > 0),
 draft_revision integer NOT NULL CHECK(draft_revision>0),
 assistant_name text NOT NULL CHECK(length(assistant_name) BETWEEN 1 AND 60),
 personality text NOT NULL CHECK(personality IN ('FRIENDLY_CLOSE','PROFESSIONAL_DIRECT','CASUAL_WELCOMING')),
 objective_text text NOT NULL CHECK(length(objective_text) BETWEEN 1 AND 2000),
 instructions_text text NOT NULL DEFAULT '' CHECK(length(instructions_text)<=2000),
 published_by_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject),
 published_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id, version)
);
CREATE TABLE assistant_profile_active (
 tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 version integer NOT NULL,
 activated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (tenant_id,version) REFERENCES assistant_profile_versions(tenant_id,version)
);
ALTER TABLE assistant_profile_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_profile_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE assistant_profile_active ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_profile_active FORCE ROW LEVEL SECURITY;
CREATE POLICY profile_versions_member_read ON assistant_profile_versions FOR SELECT USING (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id=assistant_profile_versions.tenant_id
 AND m.auth_subject=current_setting('app.auth_subject',true) AND m.is_active)
);
CREATE POLICY profile_versions_owner_insert ON assistant_profile_versions FOR INSERT WITH CHECK (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND published_by_auth_subject=current_setting('app.auth_subject',true)
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_profile_versions.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')
);
CREATE POLICY profile_active_member_read ON assistant_profile_active FOR SELECT USING (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id=assistant_profile_active.tenant_id
 AND m.auth_subject=current_setting('app.auth_subject',true) AND m.is_active)
);
CREATE POLICY profile_active_owner_insert ON assistant_profile_active FOR INSERT WITH CHECK (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_profile_active.tenant_id
 AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')
);
CREATE POLICY profile_active_owner_update ON assistant_profile_active FOR UPDATE USING (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_profile_active.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')
) WITH CHECK (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_profile_active.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')
);

CREATE POLICY profile_versions_worker_read ON assistant_profile_versions FOR SELECT USING (
 tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND current_setting('app.worker',true)='sales'
);
CREATE POLICY profile_active_worker_read ON assistant_profile_active FOR SELECT USING (
 tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND current_setting('app.worker',true)='sales'
);
