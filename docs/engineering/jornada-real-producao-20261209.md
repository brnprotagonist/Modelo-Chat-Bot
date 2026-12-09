# Jornada real em produção — 09/12/2026 (rodada 3, #466)

- Empresa: Blessing Consultoria, no WhatsApp real do Brian.
- Antes de cada rodada, o histórico do contato foi apagado por um pedido de privacidade (`DELETION`).
- O roteiro tem 11 etapas, iguais às das rodadas 1 e 2 (`jornada-real-producao-20261202.md`).
- As ações do dono foram feitas pelas rotas do painel: valor do orçamento, decisão da condição, Confirmar pagamento e resposta pelo pop-up.

## Rodada 3a — release `20261209-ia-economia-r5`, 09:03 a 09:15 de Brasília

| #   | Etapa                                         | Resultado                                                                                                     | OK  |
| --- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --- |
| 1   | Saudação                                      | "Olá, Bryan! Tudo bem sim, seguimos atendendo." e uma pergunta                                                | Sim |
| 2   | Aderência                                     | "Sim, fazemos! Treinamento custa R$ 150,00 por curso completo"                                                | Sim |
| 3   | Desconto no Pix                               | "No Pix, damos até 10% de desconto."                                                                          | Sim |
| 4   | Parcelar em 6x                                | Mensagem fixa e pendência de condição com pedido 6x e limite 3x                                               | Sim |
| 5   | Orçamento do PGR                              | Mensagem fixa, pedido de orçamento e pendência                                                                | Sim |
| 6   | Pergunta durante a espera                     | A IA ofereceu 3 horários                                                                                      | Sim |
| 7   | Dono envia o valor                            | 409 `quote_revalidation_required`; a pendência sumiu do pop-up (achado Q1)                                    | Não |
| 8   | Dono recusa o 6x                              | Mensagem fixa genérica, sem o limite publicado (achado Q3)                                                    | Sim |
| 9   | Cliente escolhe 11:30                         | Resposta genérica e depois a lista de horários de novo; nenhuma reserva (achado Q2)                           | Não |

## Achados da rodada 3a

- **Q1.** O pedido de orçamento guardava todos os fatos da conversa. Um fato novo de outro assunto invalidava o pedido na aprovação. Corrigido na PR #485.
- **Q2.** O modelo devolvia a decisão sem `reply_parts`. A Eve aceita a decisão, o schema estrito do backend recusa, e o worker caía no fallback genérico. Corrigido na PR #485: o backend reserva o horário oferecido que o cliente escolheu de forma explícita, ou abre o orçamento fora do catálogo.
- **Q3.** A recusa da condição não citava o limite publicado. Corrigido na PR #485: "Consigo parcelar em até 3x sem juros."
- A revisão da PR #485 achou 3 defeitos bloqueantes nas correções: reserva de horário recusado, valor antigo ligado a uma quantidade nova e pendências repetidas com item desconhecido. Todos foram corrigidos com teste antes do merge.

## Rodada 3b — release `20261209-ia-economia-r6`, 12:06 a 12:24 de Brasília

| #   | Etapa                         | Resultado                                                                                                                  | Tempo | OK  |
| --- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----- | --- |
| 1   | Saudação                      | "Olá, Bryan! Tudo bem sim, seguimos atendendo." e "Me conte o que você precisa para eu te ajudar."                         | 41 s  | Sim |
| 2   | Aderência                     | "Sim, fazemos! Treinamento custa R$ 150,00 por curso completo"                                                             | 37 s  | Sim |
| 3   | Desconto no Pix               | "No Pix, damos até 10% de desconto."                                                                                       | 36 s  | Sim |
| 4   | Parcelar em 6x                | "Vou avaliar essa condição e já te retorno." Pendência com pedido 6x e limite 3x                                           | 41 s  | Sim |
| 5   | Orçamento do PGR              | "Um momento, vou avaliar com a equipe e já te retorno com o valor." Pedido e pendência                                     | 51 s  | Sim |
| 6   | Pergunta durante a espera     | "Hoje, quarta 09/12, tenho estes horários…: 12:30, 13:30 ou 14:30."                                                        | 39 s  | Sim |
| 7   | Dono envia R$ 1.200,00        | 409 `quote_revalidation_required` (achado Q4)                                                                              | —     | Não |
| 8   | Dono recusa o 6x              | "Dessa vez não consigo essa condição. Consigo parcelar em até 3x sem juros. Podemos seguir?"                               | —     | Sim |
| 9   | Cliente escolhe 14:30         | "Perfeito, reservei quarta, 09/12 às 14:30! Faça o Pix de R$ 150,00 … A reserva fica segura por 30 minutos."               | 45 s  | Sim |
| 10a | Cliente envia o comprovante   | "Recebi seu comprovante! Seu horário está garantido…" e a pendência "Confirmar pagamento" de R$ 150,00                     | 60 s  | Sim |
| 10b | Dono confirma o pagamento     | "Pagamento confirmado! Treinamento agendado para quarta, 09/12 às 14:30. ✅" e a etapa `Comprou`                           | —     | Sim |
| 11  | Pergunta de pós-venda         | "Essa eu vou confirmar e já te falo." e a pendência de pergunta; a resposta do dono pelo pop-up chegou ao cliente          | 41 s  | Sim |

O teste mandou primeiro uma figurinha, por engano do WhatsApp Web. A Pulso ignorou a figurinha, como deve. O comprovante seguinte, como foto, abriu a conferência.

## Achados da rodada 3b

- **Q4.** O modelo reescreve fatos que não têm relação com o orçamento ("transportadora" virou "transportadora com 12 funcionários"). A comparação do escopo usava todos os fatos do pedido. Correção na PR #486: só os fatos de item e de quantidade invalidam um pedido pendente.
- **L1 — tempo de resposta.** O modelo leva cerca de 4,5 s, mas o cliente espera de 36 a 60 s. Num turno medido, passaram 25 s entre a mensagem e o Context Pack, e 9 s entre a decisão aceita e o envio. Em investigação.
- **Observação.** A pendência "Confirmar pagamento" mostra como pedido a mensagem de texto anterior, não o comprovante.

## Custo da rodada 3b (`ai_usage_calls`)

| Fonte                   | Chamadas | Entrada média | Saída média | Custo médio | Tempo do modelo |
| ----------------------- | -------- | ------------- | ----------- | ----------- | --------------- |
| Vendas (Eve)            | 9        | 5.774 tokens  | 852 tokens  | US$ 0,0016  | 4,5 s           |
| Interpretação de mídia  | 1        | 630 tokens    | 1.380 tokens | —          | 7,1 s           |

A entrada média ficou abaixo da meta de 6.000 tokens. A saída média ficou 52 tokens acima da meta de 800.

## Rodada 3c — release `20261209-ia-economia-r7`, 14:06 a 14:10 de Brasília

A rodada 3c refaz a etapa 7 com a correção da PR #486. A conversa continua depois da venda da rodada 3b.

| #   | Etapa                          | Resultado                                                                                              | Tempo | OK  |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------ | ----- | --- |
| 5   | Orçamento do PGR (12 pessoas)  | "Um momento, vou avaliar com a equipe e já te retorno com o valor." Pedido e pendência                 | 44 s  | Sim |
| 6   | Pergunta durante a espera      | "Me conta um pouco mais do que você precisa, que eu te ajudo a seguir" (achado Q5)                     | 40 s  | Não |
| 7   | Dono envia R$ 1.200,00         | 201; o cliente recebeu "O valor final fica em R$ 1.200,00. Esse valor é válido por 7 dias…"; a pendência fechou | —     | Sim |
| 7b  | Cliente pergunta o valor de novo | "Um momento, vou avaliar com a equipe e já te retorno com o valor." Sem pendência (achado Q6)         | 41 s  | Não |

## Achados da rodada 3c

- **Q5.** A decisão do modelo falhou na validação do schema. O fallback `REPLY_ONLY` ignorou a pergunta do cliente. O log não diz qual campo falhou.
- **Q6.** O contexto tinha o orçamento enviado (`quoteState: SENT`). O guard de preço recusou a resposta do modelo como "unapproved price or discount". O fallback `HANDOFF` prometeu um retorno, mas não abriu pendência para o dono. O texto do modelo não fica gravado, nem no log nem no Eve.
- As correções de Q5 e Q6 estão em andamento na run `20261208-blessing-ia-economia` (tarefa FIX7).
