-- Teste grátis de 7 dias para a empresa do cadastro público, contado da
-- primeira vez que ela liga a IA. Empresas fora do cadastro não têm teste.
ALTER TABLE tenants ADD COLUMN trial_started_at timestamptz;

UPDATE tenants
SET trial_started_at = ai_enabled_at
WHERE created_by_auth_subject IS NOT NULL AND ai_enabled_at IS NOT NULL;

-- O portão da IA roda no worker `billing` e lê a empresa fixada em
-- app.tenant_id, como as demais consultas do worker em 0041.
CREATE POLICY tenants_billing_trial_read ON tenants
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'billing'
    AND id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
