-- A contagem de 800 do bot exclui os envios humanos, de orcamento e de recusa
-- de pagamento. O worker de alertas le so as linhas da empresa fixada em
-- app.tenant_id, como nas demais consultas do worker em 0045.
CREATE POLICY human_message_attempts_alerts_read ON human_message_attempts
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY quote_versions_alerts_read ON quote_versions
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY payment_verifications_alerts_read ON payment_verifications
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
