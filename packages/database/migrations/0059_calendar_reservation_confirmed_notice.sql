-- Confirmação do pagamento da reserva (#442). `customer_confirmed_notified_at`
-- é a trava de idempotência do aviso de confirmação: clique duplo ou retry não
-- manda a mensagem duas vezes. `google_event_confirmed_at` marca o evento que
-- já recebeu o resumo "✅ Confirmado"; NULL depois de uma falha do Google fica
-- para a varredura tentar de novo.
ALTER TABLE calendar_reservations
  ADD COLUMN customer_confirmed_notified_at timestamptz,
  ADD COLUMN google_event_confirmed_at timestamptz;

COMMENT ON COLUMN calendar_reservations.customer_confirmed_notified_at IS
  'Quando o cliente recebeu o aviso de reserva confirmada; NULL enquanto não saiu.';
COMMENT ON COLUMN calendar_reservations.google_event_confirmed_at IS
  'Quando o evento no Google recebeu o resumo de confirmado; NULL pede retry.';
