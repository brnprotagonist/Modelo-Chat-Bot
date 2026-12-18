-- Cobrança derivada no servidor: elegibilidade ao teste grátis e tolerância
-- pós-isenção.
--
-- `trial_eligible` é o fato explícito de a empresa ter direito aos 7 dias de
-- teste (cadastro público e, depois, convite com teste). O backfill preserva
-- o comportamento atual: quem nasceu do cadastro público continua elegível.
-- `billing_exempt_grace_ends_at` é a janela de 5 dias aberta ao remover a
-- isenção: durante ela a IA continua liberada; ao isentar de novo, limpa.
ALTER TABLE tenants
  ADD COLUMN trial_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN billing_exempt_grace_ends_at timestamptz;

UPDATE tenants
SET trial_eligible = true
WHERE created_by_auth_subject IS NOT NULL;

-- A janela pós-isenção recebe a mesma guarda da isenção: só o catálogo da
-- plataforma mexe nela, senão o dono da empresa poderia zerá-la (ou
-- inventá-la) pela policy de update da própria empresa (`0070`).
-- A lista da plataforma deriva o estado da cobrança lendo a assinatura de
-- todas as empresas; sem esta policy o LEFT JOIN enxergaria zero linhas sob
-- o papel restrito do catálogo (molde da 0071).
CREATE POLICY billing_subscriptions_platform_read ON billing_subscriptions
  FOR SELECT
  USING (app_platform_catalog());

CREATE OR REPLACE FUNCTION protect_tenant_billing_exemption() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    changed := NEW.billing_exempt
      OR NEW.billing_exempt_changed_at IS NOT NULL
      OR NEW.billing_exempt_changed_by IS NOT NULL
      OR NEW.billing_exempt_grace_ends_at IS NOT NULL;
  ELSE
    changed := NEW.billing_exempt IS DISTINCT FROM OLD.billing_exempt
      OR NEW.billing_exempt_changed_at IS DISTINCT FROM OLD.billing_exempt_changed_at
      OR NEW.billing_exempt_changed_by IS DISTINCT FROM OLD.billing_exempt_changed_by
      OR NEW.billing_exempt_grace_ends_at IS DISTINCT FROM OLD.billing_exempt_grace_ends_at;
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
