-- Cada Pendencia guarda a mensagem do cliente e o assunto que a abriram
-- (jornada real de 02/12/2026, achado C). Antes, o pop-up "Clientes esperando
-- voce" mostrava a ultima mensagem da conversa em todos os itens, inclusive
-- depois de uma cobranca, e o orcamento herdava o resumo de outro assunto.
-- Aditivo e nulo para as Pendencias antigas: a leitura cai na ultima mensagem.
ALTER TABLE actionable_pendencies
  ADD COLUMN request_text text,
  ADD COLUMN request_detail text;
