-- "Pergunta sem resposta" é uma Pendência leve: avisa o dono e não cala a IA
-- (decisão do Brian em 01/12/2026, issue #458). As demais Pendências seguem
-- com o mesmo comportamento; o CHECK só ganha o novo tipo.
ALTER TABLE actionable_pendencies
  DROP CONSTRAINT actionable_pendencies_kind_check,
  ADD CONSTRAINT actionable_pendencies_kind_check CHECK (kind IN (
    'QUOTE_REQUEST',
    'PAYMENT_VERIFICATION',
    'HUMAN_REQUEST',
    'CRITICAL_BLOCK',
    'UNANSWERED_QUESTION'
  ));
