-- Canal por empresa: o worker de notifica��es precisa achar o n�mero e a
-- chave da Kapso s� da empresa dona da notifica��o. A leitura do n�mero pelo
-- webhook continua usando a pol�tica existente por `app.phone_number_id`.
CREATE POLICY whatsapp_integrations_notifications_read ON whatsapp_integrations
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'notifications'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY kapso_accounts_notifications_read ON kapso_accounts
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'notifications'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
