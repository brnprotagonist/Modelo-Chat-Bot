-- Immutable owner-approved catalog snapshots, distinct from the protected Playbook.
CREATE TABLE assistant_catalog_versions (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 version integer NOT NULL CHECK (version > 0),
 entries jsonb NOT NULL CHECK (jsonb_typeof(entries)='array'),
 published_by_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject),
 published_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id, version)
);
CREATE TABLE assistant_catalog_active (
 tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 version integer NOT NULL,
 activated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (tenant_id,version) REFERENCES assistant_catalog_versions(tenant_id,version)
);
ALTER TABLE assistant_catalog_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_catalog_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE assistant_catalog_active ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_catalog_active FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_versions_member_read ON assistant_catalog_versions FOR SELECT USING (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id=assistant_catalog_versions.tenant_id
 AND m.auth_subject=current_setting('app.auth_subject',true) AND m.is_active)
);
CREATE POLICY catalog_versions_owner_insert ON assistant_catalog_versions FOR INSERT WITH CHECK (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND published_by_auth_subject=current_setting('app.auth_subject',true)
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_catalog_versions.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')
);
CREATE POLICY catalog_active_member_read ON assistant_catalog_active FOR SELECT USING (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id=assistant_catalog_active.tenant_id
 AND m.auth_subject=current_setting('app.auth_subject',true) AND m.is_active)
);
CREATE POLICY catalog_active_owner_insert ON assistant_catalog_active FOR INSERT WITH CHECK (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_catalog_active.tenant_id
 AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')
);
CREATE POLICY catalog_active_owner_update ON assistant_catalog_active FOR UPDATE USING (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_catalog_active.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')
) WITH CHECK (
 tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_catalog_active.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')
);

CREATE POLICY catalog_versions_worker_read ON assistant_catalog_versions FOR SELECT USING (
 tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND current_setting('app.worker',true)='sales'
);
CREATE POLICY catalog_active_worker_read ON assistant_catalog_active FOR SELECT USING (
 tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND current_setting('app.worker',true)='sales'
);
