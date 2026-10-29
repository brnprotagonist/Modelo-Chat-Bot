-- Follows published assistant migrations through 0027. Existing tenants keep their behavior.
ALTER TABLE tenants ADD COLUMN onboarding_ai_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE conversations ADD COLUMN app_takeover_active boolean NOT NULL DEFAULT false;
ALTER TABLE messages ADD COLUMN origin text CHECK (origin IS NULL OR origin = 'WHATSAPP_APP');
CREATE TABLE company_onboarding (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  connection_state text NOT NULL DEFAULT 'NOT_CONNECTED'
    CHECK (connection_state IN ('NOT_CONNECTED', 'CONNECTING', 'CONNECTED', 'NEEDS_ATTENTION')),
  nonce_sha256 text,
  nonce_auth_subject text REFERENCES admin_identities(auth_subject),
  nonce_expires_at timestamptz,
  phone_number_id text,
  display_phone_number text,
  waba_id text,
  credential_ciphertext text,
  ai_enabled boolean NOT NULL DEFAULT false,
  activated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE company_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_onboarding FORCE ROW LEVEL SECURITY;
CREATE POLICY company_onboarding_member_read ON company_onboarding FOR SELECT USING (
  EXISTS (SELECT 1 FROM memberships WHERE memberships.tenant_id = company_onboarding.tenant_id
    AND auth_subject = current_setting('app.auth_subject', true) AND is_active)
  OR (current_setting('app.worker', true) IN ('sales', 'ingest', 'lifecycle')
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  OR app_platform_supports_tenant(tenant_id)
);
CREATE POLICY company_onboarding_owner_all ON company_onboarding FOR ALL USING (
  EXISTS (SELECT 1 FROM memberships WHERE memberships.tenant_id = company_onboarding.tenant_id
    AND auth_subject = current_setting('app.auth_subject', true) AND role = 'OWNER' AND is_active)
) WITH CHECK (
  EXISTS (SELECT 1 FROM memberships WHERE memberships.tenant_id = company_onboarding.tenant_id
    AND auth_subject = current_setting('app.auth_subject', true) AND role = 'OWNER' AND is_active)
);
CREATE POLICY tenants_self_provision_insert ON tenants FOR INSERT WITH CHECK (
  id = NULLIF(current_setting('app.provision_tenant_id', true), '')::uuid
  AND current_setting('app.auth_subject', true) <> ''
);
CREATE POLICY memberships_self_provision_insert ON memberships FOR INSERT WITH CHECK (
  tenant_id = NULLIF(current_setting('app.provision_tenant_id', true), '')::uuid
  AND auth_subject = current_setting('app.auth_subject', true) AND role = 'OWNER' AND is_active
);
CREATE POLICY memberships_self_provision_history_read ON memberships FOR SELECT USING (
  auth_subject = current_setting('app.auth_subject', true)
  AND current_setting('app.self_provision', true) = 'true'
);
CREATE POLICY tenants_onboarding_owner_update ON tenants FOR UPDATE USING (
  EXISTS (SELECT 1 FROM memberships WHERE tenant_id = tenants.id
    AND auth_subject = current_setting('app.auth_subject', true) AND role = 'OWNER' AND is_active)
) WITH CHECK (
  EXISTS (SELECT 1 FROM memberships WHERE tenant_id = tenants.id
    AND auth_subject = current_setting('app.auth_subject', true) AND role = 'OWNER' AND is_active)
);
CREATE POLICY invitations_self_provision_read ON tenant_invitations FOR SELECT USING (
  lower(email) = lower(current_setting('app.auth_email', true))
  AND current_setting('app.auth_subject', true) <> ''
);
CREATE POLICY whatsapp_integrations_owner_insert ON whatsapp_integrations FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM memberships WHERE memberships.tenant_id = whatsapp_integrations.tenant_id
    AND auth_subject = current_setting('app.auth_subject', true) AND role = 'OWNER' AND is_active)
);
CREATE POLICY whatsapp_integrations_owner_update ON whatsapp_integrations FOR UPDATE USING (
  EXISTS (SELECT 1 FROM memberships WHERE memberships.tenant_id = whatsapp_integrations.tenant_id
    AND auth_subject = current_setting('app.auth_subject', true) AND role = 'OWNER' AND is_active)
) WITH CHECK (
  EXISTS (SELECT 1 FROM memberships WHERE memberships.tenant_id = whatsapp_integrations.tenant_id
    AND auth_subject = current_setting('app.auth_subject', true) AND role = 'OWNER' AND is_active)
);
