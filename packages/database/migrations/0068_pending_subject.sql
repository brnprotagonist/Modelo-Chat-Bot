-- Pergunta em espera (#459): uma Pendencia aberta deixa de silenciar a IA.
-- O silencio passa a depender de control_state e do seu motivo:
--   * HUMAN_ACTIVITY: janela de 15 minutos apos uma acao humana;
--   * HUMAN_TAKEOVER: alguem assumiu a conversa ate Devolver para a IA.
-- `last_waiting_message_at` guarda a ultima mensagem fixa de espera enviada ao
-- cliente, limitada a uma a cada 30 minutos por conversa.
ALTER TABLE conversations
  ADD COLUMN control_mode text NOT NULL DEFAULT 'AI'
    CHECK (control_mode IN ('AI', 'HUMAN_ACTIVITY', 'HUMAN_TAKEOVER')),
  ADD COLUMN last_waiting_message_at timestamptz;

-- Conversas ja em HUMAN_ACTIVE com dono explicito vieram de Assumir conversa;
-- as demais eram a janela de 15 minutos apos uma acao humana.
UPDATE conversations
SET control_mode = CASE
  WHEN human_owner_auth_subject IS NULL THEN 'HUMAN_ACTIVITY'
  ELSE 'HUMAN_TAKEOVER'
END
WHERE control_state = 'HUMAN_ACTIVE';
