-- Suspender e reativar uma empresa é autoridade do PLATFORM_ADMIN sob o
-- principal de catálogo da plataforma. A auditoria dessas duas ações precisa
-- ser aceita nesse mesmo principal, e só para elas: o catálogo não ganha
-- INSERT livre em audit_events.
CREATE POLICY audit_events_platform_catalog_tenant_status_insert ON audit_events
  FOR INSERT
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND app_platform_catalog()
    AND action IN ('TENANT_SUSPENDED', 'TENANT_REACTIVATED')
    AND target_type = 'TENANT'
    AND target_id = tenant_id
    AND actor_scope = 'PLATFORM'
  );

-- Evento de plataforma não é forjado por integrante do tenant, mesmo no
-- próprio tenant: as linhas de suspensão/reativação são exclusivas da
-- autoridade que realmente muda operational_status.
ALTER POLICY audit_events_member_insert ON audit_events
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND action NOT IN ('TENANT_SUSPENDED', 'TENANT_REACTIVATED')
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = audit_events.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
  );

-- O suporte da plataforma age dentro do tenant, mas não suspende nem reativa:
-- ele também não grava essas linhas.
ALTER POLICY audit_events_platform_support_insert ON audit_events
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND action NOT IN ('TENANT_SUSPENDED', 'TENANT_REACTIVATED')
    AND app_platform_supports_tenant(tenant_id)
  );
