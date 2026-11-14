-- Cadastro público e Assistente de configuração.
-- A empresa criada pelo cadastro guarda a identidade que a criou: o índice
-- único garante uma empresa por identidade, mesmo com clique duplo.
ALTER TABLE tenants
  ADD COLUMN created_by_auth_subject text,
  ADD COLUMN ai_enabled_at timestamptz;

CREATE UNIQUE INDEX tenants_one_signup_company_per_identity_idx
  ON tenants (created_by_auth_subject)
  WHERE created_by_auth_subject IS NOT NULL;

CREATE POLICY tenants_signup_insert ON tenants FOR INSERT WITH CHECK (
  current_setting('app.company_signup', true) = 'true'
  AND created_by_auth_subject = NULLIF(current_setting('app.auth_subject', true), '')
  AND operational_status = 'ACTIVE'
  AND NOT ai_enabled
);

CREATE POLICY tenants_signup_read ON tenants FOR SELECT USING (
  current_setting('app.company_signup', true) = 'true'
  AND created_by_auth_subject = NULLIF(current_setting('app.auth_subject', true), '')
);

CREATE POLICY memberships_signup_insert ON memberships FOR INSERT WITH CHECK (
  current_setting('app.company_signup', true) = 'true'
  AND auth_subject = NULLIF(current_setting('app.auth_subject', true), '')
  AND role = 'OWNER'
  AND is_active
  AND EXISTS (
    SELECT 1 FROM tenants
    WHERE tenants.id = memberships.tenant_id
      AND tenants.created_by_auth_subject = memberships.auth_subject
  )
);

-- Só o OWNER liga a IA da própria empresa. O backend confere os requisitos
-- antes; a política impede que a linha saia com a IA desligada por este caminho.
CREATE POLICY tenants_owner_enable_ai ON tenants FOR UPDATE USING (
  id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND operational_status = 'ACTIVE'
  AND EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.tenant_id = tenants.id
      AND m.auth_subject = current_setting('app.auth_subject', true)
      AND m.role = 'OWNER' AND m.is_active
  )
) WITH CHECK (
  id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND operational_status = 'ACTIVE'
  AND ai_enabled
  AND ai_enabled_at IS NOT NULL
);

-- "Testou no simulador" não tinha registro durável: `last_outcome` muda a
-- cada execução. O gatilho guarda o primeiro sucesso sem mudar o simulador.
ALTER TABLE assistant_simulation_usage ADD COLUMN first_success_at timestamptz;

UPDATE assistant_simulation_usage
SET first_success_at = updated_at
WHERE last_outcome = 'SUCCESS';

CREATE FUNCTION assistant_simulation_mark_first_success() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.last_outcome = 'SUCCESS' AND NEW.first_success_at IS NULL THEN
    NEW.first_success_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER assistant_simulation_first_success
  BEFORE INSERT OR UPDATE ON assistant_simulation_usage
  FOR EACH ROW EXECUTE FUNCTION assistant_simulation_mark_first_success();
