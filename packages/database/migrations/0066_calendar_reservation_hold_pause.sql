-- Comprovante recebido pausa o prazo da reserva provisória (#462). A reserva
-- fica segura até a decisão do dono; "Pagamento não identificado" retoma o
-- prazo com 30 minutos e a varredura volta a expirar normalmente.
ALTER TABLE calendar_reservations
  ADD COLUMN hold_paused_at timestamptz;

COMMENT ON COLUMN calendar_reservations.hold_paused_at IS
  'Quando um comprovante pausou o prazo do Pix; a reserva só expira depois que o dono decide e o prazo é retomado.';
