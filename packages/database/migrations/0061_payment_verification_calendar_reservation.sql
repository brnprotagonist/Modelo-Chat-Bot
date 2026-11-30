-- Comprovante de uma reserva da agenda abre "Confirmar pagamento" mesmo sem
-- orçamento. A verificação aponta para a reserva provisória e guarda o valor
-- do serviço no catálogo publicado em `expected_amount_cents`. Quando existe
-- orçamento SENT na conversa, ele continua sendo o alvo do pagamento.
ALTER TABLE calendar_reservations
  ADD CONSTRAINT calendar_reservations_tenant_id_key UNIQUE (tenant_id, id);

ALTER TABLE payment_verifications
  ALTER COLUMN quote_request_id DROP NOT NULL,
  ALTER COLUMN quote_version DROP NOT NULL,
  ADD COLUMN calendar_reservation_id uuid,
  ADD CONSTRAINT payment_verifications_calendar_reservation_fk
    FOREIGN KEY (tenant_id, calendar_reservation_id)
    REFERENCES calendar_reservations (tenant_id, id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT payment_verifications_target_check
    CHECK (quote_request_id IS NOT NULL OR calendar_reservation_id IS NOT NULL);

COMMENT ON COLUMN payment_verifications.calendar_reservation_id IS
  'Reserva provisória da agenda que originou o comprovante quando a conversa não tinha orçamento SENT.';

CREATE INDEX payment_verifications_calendar_reservation_idx
  ON payment_verifications (tenant_id, calendar_reservation_id)
  WHERE calendar_reservation_id IS NOT NULL;
