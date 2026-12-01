-- Handoff aberto por uma decisão rejeitada guarda a regra que barrou a
-- resposta e o texto recusado. São campos internos para o dono entender por que
-- a IA parou, não para o cliente. Aditivo: nada muda para as Pendências que não
-- vieram de rejeição.
ALTER TABLE actionable_pendencies
  ADD COLUMN rejection_rule text,
  ADD COLUMN rejected_text text;
