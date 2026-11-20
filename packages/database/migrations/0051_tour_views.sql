-- Tour guiado do painel: "já viu" por usuário e tela (#390).
-- A chave é (tenant, usuário, tela); a RLS impede que um tenant leia ou grave
-- o estado de outro e que um integrante veja a marcação de outro integrante.
CREATE TABLE tour_views (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  auth_subject text NOT NULL,
  screen text NOT NULL CHECK (screen IN ('hoje', 'conversas', 'crm', 'assistente', 'perfil')),
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, auth_subject, screen)
);

ALTER TABLE tour_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE tour_views FORCE ROW LEVEL SECURITY;
CREATE POLICY tour_views_own ON tour_views FOR ALL USING (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND auth_subject = current_setting('app.auth_subject', true)
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = tour_views.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.is_active
      AND tenants.operational_status = 'ACTIVE'
  )
) WITH CHECK (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND auth_subject = current_setting('app.auth_subject', true)
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = tour_views.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.is_active
      AND tenants.operational_status = 'ACTIVE'
  )
);
