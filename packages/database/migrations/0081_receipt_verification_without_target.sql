-- Todo comprovante abre uma verificação de pagamento, com ou sem orçamento e
-- reserva. Antes, quem pagava um preço publicado caía numa Pendência de texto,
-- sem o arquivo e sem "Confirmar pagamento". Sem orçamento nem reserva, a
-- verificação nasce sem valor previsto e o dono informa o valor recebido.
ALTER TABLE payment_verifications
  DROP CONSTRAINT payment_verifications_target_check,
  ADD COLUMN customer_notice_claimed_at timestamptz;

COMMENT ON COLUMN payment_verifications.customer_notice_claimed_at IS
  'Hora em que o único aviso "pagamento confirmado" ao cliente foi reivindicado.';

-- O dono das tabelas precisa ler e gravar todas as empresas só nesta migração.
ALTER TABLE payment_verifications NO FORCE ROW LEVEL SECURITY;
ALTER TABLE actionable_pendencies NO FORCE ROW LEVEL SECURITY;
ALTER TABLE opportunities NO FORCE ROW LEVEL SECURITY;
ALTER TABLE messages NO FORCE ROW LEVEL SECURITY;

-- Pagamento já confirmado não pode avisar o cliente de novo.
UPDATE payment_verifications
SET customer_notice_claimed_at = COALESCE(verified_at, updated_at)
WHERE status = 'CONFIRMED';

-- Comprovantes que já esperam o dono ganham a verificação e o botão.
WITH waiting AS (
  SELECT pendency.id AS pendency_id, pendency.tenant_id, pendency.conversation_id,
         opportunity.id AS opportunity_id, opportunity.contact_id,
         message.external_message_id, message.sent_at
  FROM actionable_pendencies AS pendency
  JOIN LATERAL (
    SELECT opportunities.id, opportunities.contact_id
    FROM opportunities
    WHERE opportunities.tenant_id = pendency.tenant_id
      AND opportunities.conversation_id = pendency.conversation_id
      AND opportunities.result IS NULL
    ORDER BY opportunities.started_at DESC
    LIMIT 1
  ) AS opportunity ON true
  JOIN LATERAL (
    SELECT messages.external_message_id, messages.sent_at
    FROM messages
    WHERE messages.tenant_id = pendency.tenant_id
      AND messages.conversation_id = pendency.conversation_id
      AND messages.direction = 'INBOUND'
      AND messages.sent_at <= pendency.opened_at
    ORDER BY messages.sent_at DESC
    LIMIT 1
  ) AS message ON true
  WHERE pendency.status = 'OPEN'
    AND pendency.kind = 'PAYMENT_VERIFICATION'
    AND pendency.target_type = 'CONVERSATION'
), created AS (
  INSERT INTO payment_verifications (
    tenant_id, contact_id, conversation_id, opportunity_id,
    source_external_message_id, receipt_received_at
  )
  SELECT tenant_id, contact_id, conversation_id, opportunity_id, external_message_id, sent_at
  FROM waiting
  ON CONFLICT (tenant_id, source_external_message_id) DO NOTHING
  RETURNING id, tenant_id, source_external_message_id
)
UPDATE actionable_pendencies AS pendency
SET target_type = 'PAYMENT_VERIFICATION',
    target_id = created.id,
    dedupe_key = created.id::text,
    updated_at = now()
FROM waiting
JOIN created
  ON created.tenant_id = waiting.tenant_id
 AND created.source_external_message_id = waiting.external_message_id
WHERE pendency.id = waiting.pendency_id;

ALTER TABLE payment_verifications FORCE ROW LEVEL SECURITY;
ALTER TABLE actionable_pendencies FORCE ROW LEVEL SECURITY;
ALTER TABLE opportunities FORCE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
