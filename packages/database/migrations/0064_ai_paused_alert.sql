-- O portão da cobrança pausa a IA sem avisar o dono (jornada real de 01/12/2026,
-- achado #1). O alerta é da empresa, não da conversa: enquanto o portão
-- bloquear existe um, e ele some quando o portão libera de novo. Nenhuma
-- Pendência e nenhuma mensagem ao cliente: a pausa continua silenciosa para
-- quem está esperando (decisão de 16/11/2026).
ALTER TABLE operational_alerts
  DROP CONSTRAINT operational_alerts_kind_check,
  ADD CONSTRAINT operational_alerts_kind_check CHECK (kind IN (
    'connection_down',
    'connection_attention',
    'number_message_limit',
    'account_message_limit',
    'account_message_limit_reached',
    'reserve_low',
    'reserve_empty',
    'ai_paused'
  ));
