-- Saúde real do canal WhatsApp (#400). O probe da Kapso grava o último estado
-- observado e os eventos de ciclo de vida marcam queda e reconexão.
-- `disconnected_at` continua valendo como queda; só um evento de reconexão o
-- limpa. `health_status` NULL significa canal ainda não verificado.
ALTER TABLE whatsapp_integrations
  ADD COLUMN health_status text
    CHECK (health_status IS NULL OR health_status IN ('connected', 'attention', 'disconnected')),
  ADD COLUMN health_checks jsonb,
  ADD COLUMN health_checked_at timestamptz,
  ADD COLUMN health_reason_code text,
  ADD COLUMN health_source_event text,
  ADD COLUMN last_app_echo_at timestamptz,
  ADD COLUMN echo_reminder_sent_at timestamptz;

-- Estado degradado também gera alerta operacional; o envio de e-mail de um
-- alerta aberto pode se repetir a cada 24 h e precisa do próprio carimbo.
ALTER TABLE operational_alerts
  DROP CONSTRAINT operational_alerts_kind_check,
  ADD CONSTRAINT operational_alerts_kind_check CHECK (kind IN (
    'connection_down',
    'connection_attention',
    'number_message_limit',
    'account_message_limit',
    'account_message_limit_reached',
    'reserve_low',
    'reserve_empty'
  )),
  ADD COLUMN last_notified_at timestamptz;

-- O worker de alertas roda o probe de saúde e atualiza só a empresa fixada em
-- `app.tenant_id`; a leitura global já existe em 0045.
CREATE POLICY whatsapp_integrations_alerts_health_update ON whatsapp_integrations
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'alerts'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- O worker Kapso já atualiza a integração da empresa em 0048; falta ler as
-- colunas de saúde da própria empresa ao registrar eco e ciclo de vida.
CREATE POLICY whatsapp_integrations_kapso_health_read ON whatsapp_integrations
  FOR SELECT
  USING (
    current_setting('app.worker', true) = 'kapso'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
