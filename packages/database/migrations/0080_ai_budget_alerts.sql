-- Avisos do teto mensal de IA por empresa: aos 80% um e-mail à plataforma
-- (uma vez por empresa por mês) e, no teto, a faixa do dono e o push único.
-- O `syncAiBudgetAlerts` roda sob o worker `alerts` com o tenant fixado na
-- transação: as políticas abaixo deixam esse worker ler só o gasto e o teto
-- da própria empresa, nunca o de outro tenant. A Pendência do push entra em
-- transação própria do worker `notifications`, que já tem a sua política.
ALTER TABLE operational_alerts
  DROP CONSTRAINT operational_alerts_kind_check,
  ADD CONSTRAINT operational_alerts_kind_check CHECK (kind IN (
    'connection_down',
    'connection_attention',
    'number_message_limit',
    'account_message_limit',
    'account_message_limit_reached',
    'reserve_low',
    'reserve_empty',
    'ai_paused',
    'ai_budget_warn80',
    'ai_budget_limit'
  ));

CREATE POLICY ai_usage_calls_alerts_read ON ai_usage_calls
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY ai_usage_policies_alerts_read ON ai_usage_policies
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY platform_settings_alerts_read ON platform_settings
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND key = 'ai_default_cap_micro_usd'
  );
