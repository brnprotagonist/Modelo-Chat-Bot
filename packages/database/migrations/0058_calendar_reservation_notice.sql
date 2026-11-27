-- Aviso de expiração da reserva provisória (#440). O worker acorda a conversa
-- depois de expirar e registra aqui que o cliente foi avisado, ou por que o
-- aviso não saiu. A coluna é a trava de idempotência do aviso.
ALTER TABLE calendar_reservations
  ADD COLUMN customer_notified_at timestamptz,
  ADD COLUMN customer_notice_skipped_reason text;

COMMENT ON COLUMN calendar_reservations.customer_notified_at IS
  'Quando o worker avisou o cliente da expiração; NULL enquanto o aviso não saiu.';
COMMENT ON COLUMN calendar_reservations.customer_notice_skipped_reason IS
  'Motivo determinístico para não avisar, como janela_fechada.';
