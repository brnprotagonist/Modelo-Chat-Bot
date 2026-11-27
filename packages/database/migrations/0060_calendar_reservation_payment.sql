-- Pagamento confirmado de uma reserva da agenda (#442). `payment_confirmed_at`
-- é gravado na mesma transação da decisão de pagamento: a partir daí a vaga
-- não expira mais e a confirmação no Google pode ser retomada pela varredura.
ALTER TABLE calendar_reservations
  ADD COLUMN payment_confirmed_at timestamptz;

COMMENT ON COLUMN calendar_reservations.payment_confirmed_at IS
  'Quando o pagamento da reserva foi confirmado; a vaga fica presa e a confirmação no Google pode ser retomada.';

CREATE INDEX calendar_reservations_payment_confirmed_idx
  ON calendar_reservations (starts_at)
  WHERE payment_confirmed_at IS NOT NULL;
