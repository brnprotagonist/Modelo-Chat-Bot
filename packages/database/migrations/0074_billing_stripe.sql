-- Assinatura mensal passa a ser cobrada pela Stripe. Produção está sem
-- linhas em billing_subscriptions (16/12/2026), então o provedor anterior
-- sai dos CHECKs e as colunas só do QR code Pix somem. Os identificadores
-- externos do provedor continuam, valendo para o Customer e a Subscription
-- da Stripe. `method` fica anulável: no Checkout da Stripe a forma de
-- pagamento (cartão ou Pix Automático) só é conhecida no primeiro invoice
-- pago.
ALTER TABLE billing_subscriptions ALTER COLUMN provider SET DEFAULT 'stripe';
ALTER TABLE billing_subscriptions DROP CONSTRAINT IF EXISTS billing_subscriptions_provider_check;
ALTER TABLE billing_subscriptions
  ADD CONSTRAINT billing_subscriptions_provider_check
  CHECK (provider = 'stripe');

ALTER TABLE billing_webhook_events ALTER COLUMN provider SET DEFAULT 'stripe';
ALTER TABLE billing_webhook_events DROP CONSTRAINT IF EXISTS billing_webhook_events_provider_check;
ALTER TABLE billing_webhook_events
  ADD CONSTRAINT billing_webhook_events_provider_check
  CHECK (provider = 'stripe');

ALTER TABLE billing_subscriptions DROP COLUMN IF EXISTS pix_code;
ALTER TABLE billing_subscriptions DROP COLUMN IF EXISTS pix_image;
ALTER TABLE billing_subscriptions ALTER COLUMN method DROP NOT NULL;
