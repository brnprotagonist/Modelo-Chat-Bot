-- E-mails de acesso do Neon Auth saem pela API e pelo Resend. O event_id do
-- webhook é a chave de idempotência: a mesma entrega nunca gera dois e-mails.
CREATE TABLE neon_auth_email_events (
  event_id uuid PRIMARY KEY,
  event_type text NOT NULL CHECK (length(btrim(event_type)) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE neon_auth_email_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE neon_auth_email_events FORCE ROW LEVEL SECURITY;

CREATE POLICY neon_auth_email_events_worker_all ON neon_auth_email_events
  FOR ALL
  USING (current_setting('app.worker', true) = 'access_emails')
  WITH CHECK (current_setting('app.worker', true) = 'access_emails');
