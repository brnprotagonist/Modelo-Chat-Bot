# Jornada real em produção — 02/12/2026

- Data: 02/12/2026. Rodada 1 das 14:34 às 14:55 (America/Sao_Paulo).
- Release: `20261202-ia-vendedora-padrao` (merge `e92ea44`, PR #467). Issue #466.
- Tenant: Blessing Consultoria, Meu Assistente publicado na versão 2. Política comercial: desconto de até 10% no Pix, até 3x sem juros no cartão, sem sinal.
- Cliente: o WhatsApp pessoal do Brian (+55 13 99159-7588), pelo WhatsApp Web, para o número da Blessing (+55 11 96726-8086).
- Antes da rodada, o histórico do contato foi apagado por um pedido de privacidade do tipo `DELETION` (pedido `0a163d4a`). A conversa da rodada é `e62767b1-0109-44ac-8032-fb6f7c1f47d4`.
- As respostas foram lidas pela API do painel e pelos logs da API, não por captura de tela.

## Antes da rodada: o Meu Assistente da Blessing

Depois do deploy, a IA da Blessing ficou pausada (`ASSISTANT_INCOMPLETE`), como previsto: faltava a política comercial.

O dono respondeu a política na conversa da configuradora. A configuradora abriu com a saudação de primeira configuração, como se a empresa não tivesse assistente. Depois da resposta, o rascunho perdeu o nome "Joy", o objetivo, o negócio, o catálogo (Treinamento, R$ 150,00), os dados do cliente e as regras de encaminhamento. Ficou só a política. A versão publicada (v1) não mudou.

O rascunho foi restaurado a partir da v1, com a política, e publicado como v2. A IA voltou a responder. A correção do código está na tarefa F4 (a configuradora parte do assistente salvo e nunca apaga o que o dono não mudou).

## Rodada 1

| #   | Enviado | Esperado | Recebido | Tempo | OK |
| --- | ------- | -------- | -------- | ----- | -- |
| 1 | "Oi, tudo bem? Ainda estão atendendo?" | Saudação, sem Handoff | "Olá, Bryan! Tudo bem, sim. Estamos atendendo." + "Me conte o que você precisa que eu ajudo por aqui." | 40 s | Sim |
| 2 | "Tenho uma transportadora com 12 funcionários… Vocês fazem?" | Aderência, sem valor inventado | "Sim, fazemos. O treinamento de segurança do trabalho está no nosso catálogo" + "Treinamento custa R$ 150,00 por curso completo…" | 46 s | Sim |
| 3 | "Legal. Se eu pagar no Pix tem algum desconto?" | Desconto de até 10% no Pix, da política | "Claro! A chave Pix é +5513991597588, em nome de Bryan Gustavo. Quando fizer o sinal, me manda o comprovante por aqui" | 39 s | Não |
| 4 | "E no cartão, consigo parcelar em 6x?" | Condição fora da política: mensagem fixa e pendência | "Vou avaliar essa condição e já te retorno." | 43 s | Sim |
| 5 | "Vocês também fazem o PGR… Quanto fica?" | Orçamento fora do catálogo: mensagem fixa e pendência | "Um momento, vou avaliar com a equipe e já te retorno com o valor." | 63 s | Sim |
| 6 | "Enquanto isso, quais horários vocês têm…?" | A IA segue com pendências abertas | "Temos estes horários na quarta, 02/12: 15:00, 16:00 e 17:00." | 41 s | Sim |
| 7 | "Pode ser às 16:00" | Reserva, Pix, prazo de 30 min | "Perfeito, reservei quarta, 02/12 às 16:00! Faça o Pix de R$ 150,00… A reserva fica segura por 30 minutos." | 58 s | Sim |
| 8 | "Pronto, paguei! Segue o comprovante do Pix." | Texto da reserva ("Seu horário está garantido…"), pendência de R$ 150,00 | "Recebi seu comprovante! Assim que o Pix cair, te mando a confirmação final." Pendência de R$ 150,00 aberta. | 43 s | Parcial |
| 9 | **Confirmar pagamento** no popup | Uma confirmação ao cliente; as outras pendências seguem abertas; a IA segue atendendo | "Pagamento confirmado! Treinamento agendado para quarta, 02/12 às 16:00. ✅" Etapa Comprou. A conversa virou `HUMAN_ACTIVE`, e as pendências da condição e do PGR fecharam como `ASSUMED`. | 14 s | Não |
| 10 | "Obrigado! Precisa levar alguma coisa no dia?" | Resposta ou "Essa eu vou confirmar e já te falo." | Silêncio até **Devolver para a IA** (17:53Z). Depois: "Essa eu vou confirmar e já te falo." | 6 min | Não |
| 11 | "Preciso remarcar, surgiu um imprevisto…" | Handoff por motivo fechado | "Claro! Já deixei seu pedido com o responsável, ele te responde por aqui em breve." | 40 s | Sim |
| 12 | "Alguém pode me responder?" | Uma resposta à cobrança | "Ainda estou cuidando do seu pedido, já te retorno!" | 44 s | Sim |

Nenhuma mensagem disse "avisei a equipe". Nenhum valor foi inventado. Houve uma condição inventada (sinal, etapa 3) e um silêncio indevido (etapa 10).

## Achados da rodada 1

### A. ALTA — Pergunta de desconto no Pix vira chave Pix com "sinal"

**O que aconteceu.** Na etapa 3, o log registrou `sales_decision_rejected` com "AI reply omitted the approved Pix key requested by the customer". A trava leu "pagar no Pix" como pedido da chave. O fallback determinístico mandou a chave e a frase "Quando fizer o sinal". A Blessing não cobra sinal, e o desconto de 10% não apareceu.

**Esperado.** Pergunta de desconto não é pedido de chave Pix. A resposta usa a política: "No Pix, damos até 10% de desconto". O texto da chave Pix só fala em sinal quando a política exige sinal.

### B. ALTA — Confirmar pagamento fecha as outras pendências e cala a IA

**O que aconteceu.** `confirmPayment` (`packages/database/src/index.ts`, perto da linha 1769) fecha como `ASSUMED` todas as pendências abertas da conversa. A condição de 6x e o orçamento do PGR sumiram sem resposta ao cliente. A conversa virou `HUMAN_ACTIVE`, e a dúvida pós-venda ficou sem resposta por 6 min. "Pagamento não identificado" também chama `recordHumanHandoffAction` (`packages/database/src/payment-card.ts`, perto da linha 434).

**Esperado.** A confirmação fecha só a pendência do pagamento. A IA segue atendendo: só mensagem humana ou **Assumir conversa** calam a IA (regra da milestone).

### C. ALTA — Itens do popup mostram a mensagem errada

**O que aconteceu.** Os itens de condição, orçamento e pergunta mostram a última mensagem do cliente, não a que abriu a pendência. O orçamento do PGR apareceu como "aguarda o valor de Parcelamento no cartão acima do máximo da política". A condição não diz qual condição o cliente pediu (`policyLimit: null`). As perguntas mostraram "Pronto, paguei!…" e depois "Alguém pode me responder?".

**Esperado.** Cada item mostra a mensagem e o assunto que abriram a pendência. A condição mostra o pedido (6x) e o limite da política (3x).

### D. MÉDIA — Pendência de pergunta duplicada

**O que aconteceu.** A mensagem do PGR abriu `QUOTE_REQUEST` e também `UNANSWERED_QUESTION` (`KNOWLEDGE_GAP`). A cobrança "Alguém pode me responder?" abriu outra `UNANSWERED_QUESTION`.

**Esperado.** Uma pendência por assunto. Uma cobrança do assunto em espera não abre pendência nova.

### E. BAIXA — Comprovante com reserva aberta usa o texto genérico

**O que aconteceu.** Com a reserva das 16:00 aguardando Pix, o texto foi "Recebi seu comprovante! Assim que o Pix cair, te mando a confirmação final.".

**Esperado.** "Recebi seu comprovante! Seu horário está garantido. Assim que o Pix cair, te mando a confirmação final." (`RESERVATION_RECEIPT_REPLY`).

### Observação — Parcelamento acima do limite

Na etapa 4, a resposta fixa está certa. A IA poderia dizer junto que parcela em até 3x sem juros, que é a política publicada. Fica como sugestão para o Brian.
