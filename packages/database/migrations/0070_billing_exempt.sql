-- Isenção de cobrança por empresa ("teste grátis sem prazo").
--
-- Só o PLATFORM_ADMIN liga e desliga a isenção, pelo painel de administração.
-- A RLS de `tenants` é por linha: o Proprietário atualiza a própria empresa
-- para renomeá-la, então a coluna precisa de proteção própria. O gatilho
-- recusa a mudança fora do principal de catálogo da plataforma; a única
-- exceção é o papel administrativo que roda migration e bootstrap (dono da
-- tabela), que já pode tudo no banco.
ALTER TABLE tenants
  ADD COLUMN billing_exempt boolean NOT NULL DEFAULT false,
  ADD COLUMN billing_exempt_changed_at timestamptz,
  ADD COLUMN billing_exempt_changed_by text REFERENCES admin_identities(auth_subject)
    ON DELETE RESTRICT;

CREATE FUNCTION protect_tenant_billing_exemption() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    changed := NEW.billing_exempt
      OR NEW.billing_exempt_changed_at IS NOT NULL
      OR NEW.billing_exempt_changed_by IS NOT NULL;
  ELSE
    changed := NEW.billing_exempt IS DISTINCT FROM OLD.billing_exempt
      OR NEW.billing_exempt_changed_at IS DISTINCT FROM OLD.billing_exempt_changed_at
      OR NEW.billing_exempt_changed_by IS DISTINCT FROM OLD.billing_exempt_changed_by;
  END IF;
  IF changed
     AND NOT app_platform_catalog()
     AND NOT has_table_privilege(current_user, 'tenants', 'TRIGGER') THEN
    RAISE EXCEPTION 'billing exemption is platform-admin only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tenants_billing_exemption_guard
  BEFORE INSERT OR UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION protect_tenant_billing_exemption();

-- A auditoria da isenção usa o mesmo log das ações de plataforma. Cada
-- mudança real grava uma linha; repetir o valor atual não grava nada.
CREATE POLICY audit_events_platform_catalog_billing_exemption_insert ON audit_events
  FOR INSERT
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND app_platform_catalog()
    AND action IN ('tenant.billing_exemption.enabled', 'tenant.billing_exemption.disabled')
    AND target_type = 'TENANT'
    AND target_id = tenant_id
    AND actor_scope = 'PLATFORM'
  );

-- Integrante do tenant e suporte da plataforma não forjam a linha de isenção.
ALTER POLICY audit_events_member_insert ON audit_events
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND action NOT IN (
      'TENANT_SUSPENDED',
      'TENANT_REACTIVATED',
      'tenant.billing_exemption.enabled',
      'tenant.billing_exemption.disabled'
    )
    AND EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = audit_events.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
  );

ALTER POLICY audit_events_platform_support_insert ON audit_events
  WITH CHECK (
    actor_auth_subject = current_setting('app.auth_subject', true)
    AND action NOT IN (
      'TENANT_SUSPENDED',
      'TENANT_REACTIVATED',
      'tenant.billing_exemption.enabled',
      'tenant.billing_exemption.disabled'
    )
    AND app_platform_supports_tenant(tenant_id)
  );
