-- Perfil da empresa: endereço, telefone e horário de atendimento. O horário
-- só informa no painel; ele não entra no Context Pack nem em prompt.
CREATE TABLE tenant_company_profiles (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  address text NOT NULL DEFAULT '' CHECK (length(address) <= 300),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  business_hours jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(business_hours) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tenant_company_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_company_profiles FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_company_profiles_member_read ON tenant_company_profiles
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_company_profiles.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

CREATE POLICY tenant_company_profiles_owner_insert ON tenant_company_profiles
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_company_profiles.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

CREATE POLICY tenant_company_profiles_owner_update ON tenant_company_profiles
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_company_profiles.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_company_profiles.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

-- O Proprietário renomeia a própria empresa pela aba Dados.
CREATE POLICY tenants_owner_profile_update ON tenants
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenants.id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenants.id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );
