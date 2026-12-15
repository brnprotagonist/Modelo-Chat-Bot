-- Assinatura mensal passa a ser cobrada pelo Asaas. As linhas antigas do
-- provedor anterior continuam válidas: nenhuma linha é apagada ou reescrita.
ALTER TABLE billing_subscriptions ALTER COLUMN provider SET DEFAULT 'asaas';
ALTER TABLE billing_subscriptions DROP CONSTRAINT IF EXISTS billing_subscriptions_provider_check;
ALTER TABLE billing_subscriptions
  ADD CONSTRAINT billing_subscriptions_provider_check
  CHECK (provider IN ('amplopay', 'asaas'));

ALTER TABLE billing_webhook_events ALTER COLUMN provider SET DEFAULT 'asaas';
ALTER TABLE billing_webhook_events DROP CONSTRAINT IF EXISTS billing_webhook_events_provider_check;
ALTER TABLE billing_webhook_events
  ADD CONSTRAINT billing_webhook_events_provider_check
  CHECK (provider IN ('amplopay', 'asaas'));
