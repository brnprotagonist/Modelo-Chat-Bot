# Cenário JG-001 — Configurador e Clientes por horário

Um horário de um serviço é ocupado por UMA reserva, venha 1 pessoa ou 30. O
número de pessoas de uma turma, aula ou grupo fica só na conversa e nunca vira
`Clientes por horário` (a capacidade da agenda).

| Fala do dono                         | Clientes por horário esperado |
| ------------------------------------ | ----------------------------- |
| "meu treinamento atende 15 pessoas por turma" | continua 1 (`agendaCapacity` null) |
| "tenho 3 boxes de lavagem"           | 3                             |

Execução: o probe group `configurator-agenda` de `apps/api/src/evals.ts`
roda `pnpm evals` sobre `apps/api/tests/assistant-configurator-agenda.test.ts`
(cenário JG-001 e o caso dos 3 boxes, com o modelo do configurador simulado)
e `apps/api/tests/assistant-configurator.test.ts` (a instrução enviada ao
modelo contém a regra das 15 pessoas e o exemplo dos 3 boxes).
