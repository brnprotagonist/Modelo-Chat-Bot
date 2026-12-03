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

## Rodada 2 — 03/12/2026 (interrompida na etapa 6)

- Release: `20261203-jornada-real-r1` (merge `196a865`, PR #469).
- Antes da rodada, o histórico do contato foi apagado pelo pedido de privacidade `3cf9c5ef` (`DELETION`). A conversa da rodada é `37440276-cf85-486d-96a3-20a280db10cb`.
- Horário: 22:45 a 23:06 de 02/12 (America/Sao_Paulo), 01:45Z a 02:06Z de 03/12.

| #   | Enviado | Esperado | Recebido | Tempo | OK |
| --- | ------- | -------- | -------- | ----- | -- |
| 1 | "Oi, tudo bem? Ainda estão atendendo?" | Saudação, sem Handoff | "Olá, Bryan! Tudo bem? Sim, estamos atendendo" + "Me conte o que você precisa que eu ajudo por aqui" | 46 s | Sim |
| 2 | "Tenho uma transportadora com 12 funcionários… Vocês fazem?" | Aderência, sem valor inventado | "Fazemos sim, Bryan…" + "O Treinamento custa R$ 150,00 por curso completo Me conte o que você quer priorizar…" | 41 s | Sim (falta pontuação entre as frases) |
| 3 | "Legal. Se eu pagar no Pix tem algum desconto?" | Desconto da política | "No Pix, damos até 10% de desconto." (o modelo tentou falar do desconto, a trava rejeitou e a resposta fixa da política saiu) | 48 s | Sim |
| 4 | "E no cartão, consigo parcelar em 6x?" | Mensagem fixa e pendência | "Vou avaliar essa condição e já te retorno." Pendência com pedido "6x" e limite "3x". | 45 s | Sim |
| 5 | "Vocês também fazem o PGR da empresa? Quanto fica?" | Coleta e mensagem fixa de orçamento | "Sim, Bryan, o PGR também faz parte dos nossos serviços" + "…quantas unidades da transportadora ele deve cobrir?". Depois da resposta: "Um momento, vou avaliar com a equipe e já te retorno com o valor." Pendência de orçamento com o resumo "PGR · quantidade 1 unidade (Santos)". | 47 s + 2 min 5 s | Parcial |
| 6 | "Enquanto isso, quais horários vocês têm para o treinamento?" | A IA segue com pendências abertas | Silêncio. A conversa virou `HUMAN_ACTIVE` às 01:54:36, junto com a mensagem do orçamento. | — | Não |
| 6b | Dono envia R$ 1.200,00 pelo popup | Valor ao cliente | "Consegui confirmar pra você. O valor final fica em R$ 1.200,00…" | 5 s | Sim |
| 6c | **Devolver para a IA** e a pergunta repetida | Resposta dos horários | Devolver funcionou só depois do orçamento resolvido. A IA retomou a pergunta pendente às 02:03 (geração 7), e a pergunta repetida abriu a geração 8. As duas ficaram sem resposta: a Vercel AI Gateway recusou a chave por orçamento (HTTP 402). | — | Não |

O popup da etapa 5 mostrou cada pendência com a mensagem e o assunto certos, sem duplicata. As correções dos achados A a E da rodada 1 funcionaram nas etapas 3, 4 e 5.

## Achados da rodada 2

### F. ALTA — A IA sem crédito fica calada sem aviso

**O que aconteceu.** Às 02:03Z a chave da Vercel AI Gateway chegou ao orçamento de US$ 3,00. Cada turno falhou com HTTP 402. O worker tentou 3 vezes, gastou o limite de retries, abriu `CRITICAL_BLOCK` (`SALES_RETRY_BLOCKED`) e o cliente ficou sem resposta. Nada distingue "IA sem crédito" de outra falha.

**Esperado.** Erro 402 ou de cota não tem retry. A pendência diz que a IA está sem crédito e o dono recebe push na hora. A auditoria e o plano de custo estão em `docs/engineering/auditoria-custo-ia-20261203.md`.

### G. ALTA — A própria resposta da IA abre os 15 minutos de silêncio

**O que aconteceu.** A primeira tentativa da geração 6 falhou, e o retry abriu `CRITICAL_BLOCK` (`SALES_RETRY_BLOCKED`). A segunda tentativa enviou a mensagem do orçamento. Ao enviar a última parte, `completeSalesReplyPart` (`packages/database/src/sales.ts`, perto da linha 1584) fecha esse bloqueio com `closeActionablePendencies`. Essa função chama `recordHumanHandoffAction` por padrão, e a conversa virou `HUMAN_ACTIVE`. A revisão da milestone já tinha apontado o risco como aviso.

Dois efeitos em cadeia:

1. **Devolver para a IA** respondeu 409 (`conversation_pending_action`) enquanto o orçamento estava aberto. O dono não tinha como destravar a IA.
2. Depois do orçamento, **Devolver para a IA** fechou como `RESOLVED` a pendência da condição de 6x, e o cliente nunca recebeu resposta sobre ela.

**Esperado.** Só mensagem humana ou **Assumir conversa** calam a IA. Fechar um bloqueio do sistema não é ação humana. **Devolver para a IA** não depende de pendência aberta e não fecha pendência que o dono não resolveu.

### Observação — Serviço sem fonte

Na etapa 5, "o PGR também faz parte dos nossos serviços" não vem do Meu Assistente nem do catálogo. O perfil publicado diz só "segurança do trabalho" e "treinamentos". A coleta para o orçamento seguiu a #461.
