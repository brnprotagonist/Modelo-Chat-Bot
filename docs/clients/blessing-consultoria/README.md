# Blessing Consultoria — Client Evals e bateria

`CLIENT-EVALS.json` guarda os 16 clientes da bateria da Blessing (issue #465).
Cada turno tem a mensagem do cliente e a decisão stub da única chamada de IA do
turno. O runner passa pelo worker comercial real, sem rede e sem chave de API.

## Dados de fixture

Os valores do bloco `fixture` são **dados da avaliação**, não a política real da
Blessing:

- catálogo: `Treinamento`, R$ 150,00 por curso completo, 1 dia;
- política comercial: desconto de até 5% no Pix, sem parcelamento e sem sinal;
- agenda: reserva com Pix e prazo de 30 minutos;
- Pix: chave de teste `+5513991597588`.

A política comercial real ainda não foi configurada pela dona. Quando ela
responder no Meu Assistente, este bloco deve ser trocado pelo valor real antes de
qualquer conclusão comercial sobre desconto ou condição.

As metas por negócio (≥ 90% das mensagens respondidas sem o dono, 0 valor ou
condição inventada, 0 "avisei a equipe") são as mesmas da bateria da tapeçaria e
estão em `apps/api/tests/bateria-clientes.test.ts`.
