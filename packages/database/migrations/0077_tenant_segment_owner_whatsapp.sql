-- Criação de empresa pela Administração: segmento e WhatsApp do dono.
--
-- Segmento é texto livre, só informativo, no máximo 60 caracteres; vazio
-- vira NULL na escrita. WhatsApp do dono é contato manual do administrador,
-- gravado já normalizado (`+<dígitos>`); a Pulso nunca envia mensagem para
-- ele. A escolha de cobrança da criação não pede coluna nova: teste usa
-- `trial_eligible` (0076) e isenção usa `billing_exempt*` (0070).
ALTER TABLE tenants
  ADD COLUMN segment text
    CONSTRAINT tenants_segment_length_check
    CHECK (segment IS NULL OR length(segment) <= 60),
  ADD COLUMN owner_whatsapp text;
