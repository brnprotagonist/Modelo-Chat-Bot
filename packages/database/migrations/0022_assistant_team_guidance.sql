-- Guidance suggestions never enter the live agent without a reviewed publication.
CREATE TABLE assistant_guidance_suggestions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 authored_by_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject),
 instructions_text text NOT NULL CHECK (char_length(btrim(instructions_text)) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_guidance_suggestions_recent ON assistant_guidance_suggestions (tenant_id, created_at DESC);
ALTER TABLE assistant_guidance_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_guidance_suggestions FORCE ROW LEVEL SECURITY;
CREATE POLICY assistant_suggestions_read ON assistant_guidance_suggestions FOR SELECT USING (
 tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_guidance_suggestions.tenant_id
 AND m.auth_subject=current_setting('app.auth_subject',true) AND m.is_active
 AND t.operational_status='ACTIVE'
 AND (m.role='OWNER' OR authored_by_auth_subject=m.auth_subject))
);
CREATE POLICY assistant_suggestions_insert ON assistant_guidance_suggestions FOR INSERT WITH CHECK (
 tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
 AND authored_by_auth_subject=current_setting('app.auth_subject',true)
 AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=assistant_guidance_suggestions.tenant_id
 AND m.auth_subject=current_setting('app.auth_subject',true)
 AND m.is_active AND t.operational_status='ACTIVE')
);
