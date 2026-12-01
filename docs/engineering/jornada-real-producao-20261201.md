# Jornada real em produção — 01/12/2026

- Data: 01/12/2026. Rodada 1 das 10:10 às 10:22; rodada 2 das 10:27 às 10:54 (America/Sao_Paulo).
- Release: `20261201-jornada-completa` (merge `41be046`).
- Tenant: Blessing Consultoria (`blessing-consultoria-1bd53b32`), dona `dme24st@gmail.com`.
- Cliente: +55 13 99159-7588, contato `69fee89e-b270-4f2b-8adc-6c90c1077e18`, conversa `bfcf7f92-b568-4f27-96c9-81263f5191d8`.
- Rodada 1: **bloqueada na etapa 1** pelo teste grátis vencido.
- Rodada 2, depois do teste reiniciado: **etapas 1 a 13 percorridas**. A venda fechou pelo painel (etapa `Comprou`), o evento virou "✅ Confirmado" e o cliente recebeu uma única confirmação. A conversa termina em `AI_ACTIVE`, mas com a pendência humana `SALES_RETRY_BLOCKED` ainda aberta. Foram 12 mensagens do cliente e 3 handoffs automáticos.

## Resumo da rodada 2

O teste grátis voltou a valer, a IA respondeu e o funil inteiro rodou: saudação, preço do catálogo, horários, reserva com Pix, comprovante, confirmação do pagamento no painel e evento confirmado na agenda.

O caminho, porém, quebrou em quatro pontos caros:

- duas perguntas comuns viraram handoff (etapa 2 e etapa 6);
- o reagendamento para outro dia é impossível: a agenda só devolve horários do dia atual;
- a imagem do comprovante não foi baixada nem exibida no painel ("Arquivo não disponível"); a pendência de pagamento só nasceu porque o cliente escreveu "Paguei, segue o comprovante";
- depois da venda a IA emudeceu, e o pedido de remarcação criou um handoff sem avisar o cliente.

## Rodada 2 (depois do teste reiniciado)

Antes da etapa 1, `GET /api/billing/subscription` devolveu `trial.active: true`, `startedAt: 2026-12-01T13:27:07.714Z`, `endsAt: 2026-12-08T13:27:07.714Z`. O aviso do topo continuou dizendo "Seu teste grátis acabou e a IA está pausada." durante toda a rodada (achado 6).

| #   | Enviado                                                       | Esperado                                                          | Recebido                                                                                                                                        | Tempo   | OK  |
| --- | ------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --- |
| 1   | "Oi, tudo bem? Ainda estão atendendo?"                        | Saudação e pergunta sobre a necessidade; sem Handoff              | "Boa tarde! Sim, estamos atendendo." + "Me conte, como posso ajudar?" em 2 bolhas.                                                               | 39 s    | Sim |
| 2   | "Tenho uma transportadora com 12 funcionarios… Voces fazem?"   | Resposta de aderência ao Treinamento, sem preço inventado         | "Avisei a equipe, alguém vai te responder por aqui." Handoff `HUMAN_REQUEST` com motivo genérico.                                                | 47 s    | Não |
| 3   | "Quanto custa o treinamento?"                                 | R$ 150,00 do catálogo, sem Handoff                                | "Treinamento custa R$ 150,00 por curso completo." Já ofereceu horários junto.                                                                    | 45 s    | Sim |
| 4   | "Quais horários vocês têm livres?"                            | Até 3 horários sem sobreposição                                   | "Na terça, 01/12, tenho estes horários livres: 11:00, 12:00 e 13:00."                                                                            | 40 s    | Sim |
| 5   | "Pode ser o segundo, às 12:00"                                | "Reservei…", R$ 150,00, Pix e prazo de 30 min; evento no Calendar | "Reservei Treinamento para terça, 01/12 às 12:00. O valor é R$ 150,00." + chave Pix e prazo. Evento "⏳ Aguardando Pix" criado. Etapa Aguardando pagamento. | 43 s    | Sim |
| 6   | "Na verdade preciso trocar para outro dia, tem horário amanhã de manhã?" / "Pode ser amanhã às 9:00 então?" | Novos horários de amanhã e troca da reserva, um evento só          | Dois handoffs ("Avisei a equipe…"). Motivo: "a agenda deste turno só traz horários livres para terça, 01/12". 02/12 estava vazio no Calendar.    | 43 s / 47 s | Não |
| 7   | Foto do comprovante (e depois "Paguei, segue o comprovante.")  | Mídia no painel, sem confirmação de pagamento, pendência de R$ 150,00 | Imagem gravada como `image`, mas `media.status: PENDING` e "Arquivo não disponível". Pendência "Pagamento para confirmar · R$ 150,00" só apareceu após o texto. | —       | Não |
| 8   | **Confirmar pagamento** em Pendências                          | Etapa Comprou, evento "✅ Confirmado", uma mensagem ao cliente      | Etapa Comprou. Evento "✅ Confirmado". Uma mensagem: "Sua reserva de Treinamento está confirmada para terça, 01/12 às 12:00." O card do CRM ficou desabilitado e sem aviso. | 2 min   | Sim |
| 9   | "Obrigado! Preciso levar alguma coisa no dia?"                | Resposta sem inventar condição                                    | Silêncio por mais de 90 s, com `controlState: AI_ACTIVE` e nenhuma pendência aberta.                                                            | —       | Não |
| 10  | "Preciso remarcar, surgiu um imprevisto"                      | Handoff com "Avisei a equipe…"                                     | Nenhuma mensagem ao cliente. A conversa virou `HUMAN_ACTIVE` com pendência `SALES_RETRY_BLOCKED`.                                                | —       | Não |
| 11  | "Alguém pode me responder?"                                   | IA silenciosa em controle humano; motivo legível no painel         | Silêncio correto. Mas as pendências mostram "bryan · sales retry blocked" e "bryan · knowledge gap", com códigos crus.                           | —       | Parcial |
| 12  | **Devolver para a IA** no painel                              | Rótulo legível e conversa atualizada sem recarregar                | Funcionou 3 vezes. Após o pagamento, voltou a `AI_ACTIVE` com "IA atendendo — A IA está conduzindo a conversa e responde sozinha.", sem reload. No fim, deixou `AI_ACTIVE` com a pendência `SALES_RETRY_BLOCKED` ainda aberta. | 3 s     | Sim |
| 13  | Olhar "Hoje"                                                  | Números coerentes com o que aconteceu                              | Conversas 3, conversão 33,3%, "Resposta da IA 49 min", "Resposta humana 5 min", 2 pendências. API devolve conversas 1 e resposta de 44 s.        | —       | Não |

A conversa termina em `AI_ACTIVE`, com 1 pendência humana aberta (`SALES_RETRY_BLOCKED`).

### Achados da rodada 2

#### 6. MÉDIA — O aviso de teste vencido continua na tela com o teste ativo

**O que aconteceu.** `/api/billing/subscription` devolve `trial.active: true` até 08/12 13:27Z. Mesmo assim, o topo de todas as telas diz "Seu teste grátis acabou e a IA está pausada. Ver assinatura" durante os 27 minutos da rodada. O aviso não se corrige sozinho: só sumiria com recarga da página.

**Esperado.** O aviso refletir o estado atual. Com o teste ativo, não deveria existir.

**Evidência.** `evidence/jornada-real-20261201/11-painel-handoff-etapa2.png`, `15-conversa-comprovante-sem-pendencia.png`.

**Solução.** Em `apps/web/src/alert-banners.tsx`, revalidar a assinatura no foco da aba e depois de cada ação de cobrança, em vez de usar só a carga inicial. Um evento do servidor (SSE) resolve o caso sem polling.

#### 7. ALTA — Handoff sem motivo claro numa pergunta simples de aderência

**O que aconteceu.** Na etapa 2 o cliente só perguntou se a empresa faz o treinamento. A IA respondeu "Avisei a equipe, alguém vai te responder por aqui." e abriu uma pendência. O `reasonCode` gravado foi o genérico "Resposta automática bloqueada por regra comercial.". O painel não mostra motivo nenhum, só "Pendência aberta · responda pelo WhatsApp".

**Esperado.** Uma resposta de aderência ("Sim, fazemos o Treinamento para equipes") sem preço e sem handoff.

**Evidência.** `10-whatsapp-etapa2-handoff.png`, `11-painel-handoff-etapa2.png`, `12-conversa-handoff-etapa2.png`.

**Solução.** Em `apps/api/src/sales/fallback.ts:229` (`GENERIC_REJECTION_REASON`), guardar junto da pendência qual regra barrou a resposta e o texto recusado. Em `apps/api/src/sales/worker.ts`, tratar pergunta de aderência como caso previsto do Playbook, com resposta de catálogo, em vez de cair no fallback genérico.

#### 8. ALTA — Reagendar para outro dia é impossível: a agenda só oferece horários de hoje

**O que aconteceu.** O cliente pediu "amanhã de manhã" e depois "amanhã às 9:00". As duas tentativas viraram handoff. O motivo salvo diz: "Cliente pediu reagendamento para amanhã às 9:00, horário que não consta nos slots livres **deste turno**". O painel explica: "a agenda deste turno só traz horários livres para terça, 01/12". O dia 02/12 estava sem nenhum evento no Google Calendar, dentro do horário Mon–Sat 08:00–18:00.

**Esperado.** Novos horários de 02/12 e a troca da reserva, com um único evento movido.

**Evidência.** `14-handoff-etapa6.png`, `13-calendar-aguardando-pix.png`, `20-calendar-confirmado.png`.

**Solução.** A ferramenta de disponibilidade precisa receber a data-alvo e varrer os próximos dias úteis, em vez de devolver só o dia corrente. Antes de afirmar "não há horário", validar a janela pedida contra a agenda. Procurar a chamada em `apps/api/src/sales/` (ferramenta de agenda) e no prompt do Sales Brain.

#### 9. ALTA — A imagem do comprovante não é baixada nem exibida no painel

**O que aconteceu.** A foto chegou às 10:41 e foi gravada como `type: image`. A mídia ficou `storageStatus: PENDING`, `status: PENDING`, `transcript: null` até o fim da rodada. O painel mostra "Foto — Arquivo não disponível". Nenhuma pendência nasceu da imagem. A pendência "Pagamento para confirmar" só apareceu depois do texto "Paguei, segue o comprovante." (10:43), e o registro do pagamento usa 10:43 como `receiptReceivedAt`, não 10:41.

**Esperado.** A imagem disponível no painel e a pendência de pagamento criada a partir da imagem, sem depender de texto.

**Evidência.** `15-conversa-comprovante-sem-pendencia.png`, `16-crm-pagamento-botoes-desabilitados.png`.

**Solução.** Corrigir o download/upload da mídia da Meta para o B2 e reprocessar quando `status` continuar `PENDING`. Se o download falhar, abrir alerta operacional e permitir que o painel busque a mídia sob demanda. O ponto de partida é o pipeline de mídia do webhook em `apps/api/src/` (rota do webhook e worker de mídia).

#### 10. MÉDIA — O card "Pagamentos para conferir" não dá retorno e fica desabilitado

**O que aconteceu.** Depois de confirmar o pagamento por Pendências, a tela de CRM ainda listava o bryan em "Pagamentos para conferir", com "Confirmar pagamento" e "Pagamento não identificado" desabilitados e sem mensagem de sucesso. Não há como o dono saber que a decisão já foi aplicada. O modal "Cliente esperando você" cobre a tela de Pendências e insiste em "Resolva o orçamento ou o pagamento desta conversa antes de devolver para a IA" mesmo depois de o pagamento estar resolvido (`paymentsAwaitingVerification.count: 0`).

**Esperado.** O card sumir depois da decisão e a frase do modal citar a pendência que realmente bloqueia (a de atendimento humano).

**Evidência.** `16-crm-pagamento-botoes-desabilitados.png`, `17-pendencias-codigos-brutos.png`.

**Solução.** Em `apps/web/src/crm-payment-card.tsx:187`, recarregar os cards depois da decisão e mostrar o erro quando o POST falhar. Em `apps/web/src/app.tsx`, trocar a mensagem fixa do modal pela pendência aberta da conversa.

#### 11. MÉDIA — "Hoje" mostra números que não batem com o que aconteceu

**O que aconteceu.** Às 10:54, "Hoje" mostrava: Conversas 3, Vendas 1, Conversão 33,3%, "Resposta da IA 49 min", "Resposta humana 5 min", Pendências abertas 2. O mesmo instante em `/api/today` devolvia `conversations: 1`, `sales: 1`, `aiResponseSeconds: 44.37`, `humanResponseSeconds: 93.14`. Nenhum humano respondeu ao cliente, então "Resposta humana 5 min" não tem fato por trás. A conversa foi a única do dia.

**Esperado.** Conversas 1, conversão 100%, resposta da IA em segundos e resposta humana sem dado.

**Evidência.** `18-hoje.png`.

**Solução.** Unificar a contagem de conversas entre a tela e a API. Formatar `aiResponseSeconds` como segundos quando for menor que 60. Só preencher `humanResponseSeconds` quando houver mensagem outbound de uma pessoa.

#### 12. ALTA — Handoff sem avisar o cliente depois da venda

**O que aconteceu.** "Preciso remarcar, surgiu um imprevisto" não recebeu resposta. Mesmo assim a conversa virou `HUMAN_ACTIVE` e abriu `SALES_RETRY_BLOCKED`. O painel afirma "A IA avisou o cliente que a equipe vai atender", mas nenhuma mensagem foi enviada nesse momento. A última mensagem outbound é a confirmação do pagamento.

**Esperado.** "Avisei a equipe, alguém vai te responder por aqui." como nas etapas 2 e 6.

**Evidência.** `19-whatsapp-fim-ia-silenciosa.png`, `17-pendencias-codigos-brutos.png`.

**Solução.** Em `apps/api/src/sales/worker.ts`, quando o fallback de handoff for acionado, enviar a mensagem de aviso antes de mudar o estado. Se o envio falhar, manter `AI_ACTIVE` e registrar o erro.

#### 13. MÉDIA — A IA fica muda depois da venda

**O que aconteceu.** "Obrigado! Preciso levar alguma coisa no dia?" ficou 90 s sem resposta, com `controlState: AI_ACTIVE` e zero pendências. Não é o silêncio de handoff: não havia pendência aberta.

**Esperado.** Uma resposta curta do Playbook ("não precisa levar nada", ou handoff com aviso, se o Playbook não tiver a resposta).

**Evidência.** `19-whatsapp-fim-ia-silenciosa.png`, `15-conversa-comprovante-sem-pendencia.png`.

**Solução.** Revisar o roteamento do worker para conversas em etapa `Comprou`: hoje elas parecem sair do fluxo de resposta. Permitir resposta pós-venda com o mesmo Context Pack, ou handoff explícito.

#### 14. MÉDIA — A etapa regride de `Comprou` para "Em atendimento" com o pedido de remarcação

**O que aconteceu.** Depois de `Comprou`, o pedido de remarcação mudou a etapa de volta para "Em atendimento". "Hoje" continua contando 1 venda. As duas leituras discordam.

**Esperado.** A etapa permanece `Comprou` até haver cancelamento ou reembolso, ou o produto define uma etapa de pós-venda.

**Evidência.** `19-whatsapp-fim-ia-silenciosa.png`, `18-hoje.png`.

**Solução.** Em `apps/api/src/sales/decision.ts`, impedir que `SALES_RETRY_BLOCKED` rebaixe uma etapa terminal. Se o produto quiser representar remarcação, criar transição própria sem apagar a venda.

#### 15. MÉDIA — Pendências exibem códigos crus

**O que aconteceu.** A tela de Pendências mostra "bryan · sales retry blocked" e "bryan · knowledge gap". O "Por que esta classificação" mostra `FIRST_CONTACT`, `AGUARDANDO_PIX` e `CONFIRMADA` no meio do texto.

**Esperado.** Frases em português, como já acontece no motivo do handoff de remarcação ("Cliente pediu troca para amanhã…").

**Evidência.** `17-pendencias-codigos-brutos.png`, `18-hoje.png`.

**Solução.** Em `apps/web/src/pendencies.tsx:109`, mapear `reasonCode` para um rótulo pt-BR em vez de exibir o código. Fazer o mesmo com o texto de classificação da conversa.

#### 16. ALTA — Devolver para a IA deixa a conversa ativa com uma pendência humana aberta

**O que aconteceu.** No fim da rodada, "Devolver para a IA" mudou o estado para `AI_ACTIVE` e fechou só uma das duas pendências. A `SALES_RETRY_BLOCKED` continuou aberta (`/api/action-center` com `humanAttention.count: 1`). O produto promete que a IA fica silenciosa enquanto uma pendência de Handoff está aberta; aqui ela está ativa com a pendência aberta.

**Esperado.** Ou a devolução fecha as pendências humanas da conversa, ou é recusada enquanto elas existirem.

**Evidência.** `17-pendencias-codigos-brutos.png`.

**Solução.** Em `apps/api/src/sales/decision.ts`, ao devolver para a IA, fechar todas as pendências `HUMAN_REQUEST` abertas da conversa na mesma transação, ou recusar com o motivo legível. O contador e o estado precisam mudar juntos.

#### 17. BAIXA — Contadores de pendência divergem entre telas

**O que aconteceu.** Às 10:52 a lista de conversas dizia "13 conversas · 1 pendência aberta", "Hoje" dizia "2 pendências" e `/api/action-center` devolvia 2. A mesma tela mostrou "0 pendências abertas" por alguns segundos logo após o primeiro handoff.

**Esperado.** Um número só, atualizado junto com as pendências.

**Evidência.** `17-pendencias-codigos-brutos.png`, `12-conversa-handoff-etapa2.png`.

**Solução.** Derivar o contador da lista de pendências já carregada por `apps/web/src/app.tsx`, em vez de uma segunda consulta que pode ficar defasada.

### Achados da rodada 1 na rodada 2

- **1. ALTA — pausa por assinatura deixa o cliente no vácuo.** Não reproduziu: com o teste reiniciado, a IA respondeu às 10:29. A pendência e o alerta para o dono continuam ausentes quando o portão fecha.
- **2. ALTA — painel afirma "IA atendendo" com a IA pausada.** Não reproduziu no estado pausado. Apareceu o inverso: o aviso diz "teste grátis acabou" com a IA ativa (achado 6).
- **3. BAIXA — "Ver assinatura" leva a botão desabilitado.** Não reproduziu nesta rodada; a tela de assinatura não foi aberta.
- **4. BAIXA — "Primeiros passos 5 de 6" contradiz o rodapé.** Não verificado nesta rodada.
- **5. BAIXA — "Meu Assistente" em esqueleto por 10 s.** Não verificado nesta rodada.

## Rodada 1 (bloqueada pelo teste grátis)

- Data: 01/12/2026, das 10:10 às 10:22 (America/Sao_Paulo).
- Resultado: **bloqueado na etapa 1**. A IA não respondeu porque o teste grátis da empresa venceu em 30/11/2026 12:49. As etapas 2 a 13 não foram executadas.

### Por que parou

O cliente enviou "Oi, boa tarde!" às 10:10. Doze minutos depois a conversa tinha só essa mensagem.
O painel mostra o aviso "Seu teste grátis acabou e a IA está pausada." (`/api/billing/subscription` devolve `trial.expired: true`, `subscription: null`, `billingEnabled: false`).
O worker devolve `without_send` no portão de assinatura (`apps/api/src/sales/worker.ts:244`) e não cria nada para o dono ver.
A pausa é o desenho aprovado em 16/11: o teste grátis dura 7 dias e, sem pagamento, a IA pausa no WhatsApp. O registro de 01/12 confirmou o início do teste em 23/11/2026 15:49Z, então ele venceu em 30/11/2026 15:49Z, quase um dia antes desta rodada.
A cobrança está desligada de propósito (`BILLING_ENABLED` desligada desde a release de 16/11), então não existe caminho dentro do produto para religar a IA. O botão "Assinar" está desabilitado e a tela diz "Pagamento em breve".
Continuar a jornada seria encenar um teste que não existe. Paro aqui e registro as evidências.

### Etapas (rodada 1)

| #   | Enviado                                         | Esperado                                             | Recebido                                                                    | Tempo  | OK  |
| --- | ----------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------- | ------ | --- |
| 1   | "Oi, boa tarde!"                                | Saudação e pergunta sobre a necessidade; sem Handoff | Silêncio. Nenhuma mensagem da Joy. Contato e conversa novos, sem histórico. | 12 min | Não |
| 2   | "Tenho uma transportadora com 12 funcionários…" | Resposta de aderência ao Treinamento                 | Não executada: a IA está pausada.                                           | —      | —   |
| 3   | "Quanto custa o treinamento?"                   | R$ 150,00 do catálogo                                | Não executada.                                                              | —      | —   |
| 4   | "Quais horários vocês têm livres?"              | Até 3 horários sem sobreposição                      | Não executada.                                                              | —      | —   |
| 5   | Escolha do 2º horário                           | "Reservei…", Pix e prazo de 30 min; evento no Calendar | Não executada.                                                             | —      | —   |
| 6   | "Na verdade preciso trocar para outro dia…"     | Novos horários e troca da reserva, um evento só      | Não executada.                                                              | —      | —   |
| 7   | Imagem de comprovante                           | Mídia no painel, sem confirmação de pagamento, pendência | Não executada.                                                          | —      | —   |
| 8   | **Confirmar pagamento** no painel               | Etapa Comprou, evento "✅ Confirmado", uma mensagem ao cliente | Não executada.                                                     | —      | —   |
| 9   | "Obrigado! Preciso levar alguma coisa no dia?"  | Resposta sem inventar condição                       | Não executada.                                                              | —      | —   |
| 10  | "Preciso remarcar, surgiu um imprevisto"        | Handoff com controle humano                          | Não executada.                                                              | —      | —   |
| 11  | "Alguém pode me responder?"                     | IA silenciosa em controle humano                     | Não executada.                                                              | —      | —   |
| 12  | **Devolver para a IA** no painel                | Rótulo legível e conversa atualizada sem recarregar  | Não executada.                                                              | —      | —   |
| 13  | Olhar "Hoje"                                    | Números coerentes com o que aconteceu                | Visto mesmo assim: 1 conversa, 0 vendas, "Resposta da IA: Sem dado", 0 pendências. | —      | —   |

A conversa termina em `controlState: AI_ACTIVE`.

### Achados da rodada 1

#### 1. ALTA — Etapa 1: a pausa por assinatura deixa o cliente no vácuo e o dono sem aviso

**O que aconteceu.** O cliente escreveu e nada voltou. O painel confirmou o motivo, mas em nenhum lugar isso virou trabalho para o dono:

- Atendimento: conversa com uma única mensagem ("Oi, boa tarde!", 10:10) e nenhuma resposta.
- Pendências: "Nada esperando por você agora" (`/api/action-center` com todos os contadores em 0).
- Alertas: `/api/alerts` devolve `{"alerts":[]}`.
- Hoje: "Pendências abertas 0 — Esperando você agora" e "Nada esperando por você agora".

**Esperado.** A pausa é decisão registrada em 16/11; o que falta é o sinal para o dono e alguma palavra para o cliente. Se o portão de assinatura silencia a IA, o dono precisa saber na hora e o cliente não pode ficar sem nenhuma resposta. Hoje o `without_send` é invisível em três telas.

**Evidência.** `evidence/jornada-real-20261201/01-whatsapp-sem-resposta.png`, `02-painel-conversa-sem-resposta.png`, `04-hoje.png`, `07-pendencias-vazio.png`.

**Solução.** Em `apps/api/src/sales/worker.ts:244`, ao cair no portão de assinatura, abrir uma pendência de "Assinatura vencida" para a conversa (mesmo formato das pendências de Handoff) e um alerta de tenant. Avaliar uma resposta única ao cliente avisando que o atendimento está indisponível. Sem isso, cada mensagem recebida durante a pausa morre calada.

#### 2. ALTA — Etapas 1 e 4 a 9: o painel afirma "IA atendendo" com a IA pausada

**O que aconteceu.** Três telas dizem que a IA está conduzindo a conversa:

- Conversa aberta: "IA atendendo — A IA está conduzindo a conversa e responde sozinha." e "ESTADO DA CONVERSA: IA atendendo".
- Lista: selo "IA atendendo" no item do bryan.
- CRM: card do bryan com "IA ativa".

No mesmo instante o aviso do topo diz "Seu teste grátis acabou e a IA está pausada.".

**Esperado.** Estado único. Se a IA está pausada pela assinatura, a conversa e o card devem dizer "IA pausada (assinatura)" e a lista não deve prometer resposta automática.

**Evidência.** `02-painel-conversa-sem-resposta.png`, `08-crm.png`.

**Solução.** O rótulo em `apps/web/src/conversations.tsx:309` sai só de `controlState`. Combinar com o estado de cobrança (`/api/billing/subscription` ou um campo `aiPaused` no payload da conversa e do board) e renderizar "IA pausada" quando o portão estiver fechado.

#### 3. BAIXA — O aviso "Ver assinatura" leva a um botão desabilitado com cara de ativo

**O que aconteceu.** O aviso do topo manda "Ver assinatura". A tela mostra "PLANO MENSAL — Seu teste grátis acabou. A IA está pausada." e um botão "Assinar" roxo, que parece clicável, mas está `disabled: true`. Abaixo, "Pagamento em breve". A cobrança está desligada de propósito (`billingEnabled: false`, `cardCheckoutAvailable: false`), então não há nada para o dono fazer ali.

**Esperado.** Como a cobrança está desligada por decisão do produto, a faixa deveria dizer isso e dar o próximo passo real ("fale com o suporte"), em vez de abrir uma tela sem ação. O botão desabilitado não deveria ter a cor de ação principal.

**Evidência.** `03-ver-assinatura.png`.

**Solução.** Em `apps/web/src/alert-banners.tsx:121`, trocar o texto do CTA quando `billingEnabled` for falso. Em `apps/web/src/subscription-panel.tsx:145`, usar o estilo secundário no botão desabilitado e mostrar "cobrança indisponível" junto do "Pagamento em breve", como já foi decidido em 19/11.

#### 4. BAIXA — "Primeiros passos 5 de 6" contradiz o rodapé "Conectado · verificado há 7 min"

**O que aconteceu.** A lista de primeiros passos mantém "Conectar o WhatsApp" desmarcado. O rodapé da mesma tela diz "Conectado · verificado há 7 min" e o `/api/me` devolve `operationalStatus: ACTIVE`. A mensagem do cliente chegou pelo webhook, então o canal está funcionando.

**Esperado.** O passo marcado como concluído, ou um texto que explique por que ainda não conta.

**Evidência.** `02-painel-conversa-sem-resposta.png`, `05-meu-assistente.png`.

**Solução.** Revisar a fonte de `whatsappConnected` usada em `packages/database/src/setup-assistant.ts:57` contra o estado mostrado no rodapé. As duas leituras precisam sair do mesmo fato.

#### 5. BAIXA — "Meu Assistente" abre em esqueleto por cerca de 10 segundos

**O que aconteceu.** Na primeira visita, a tela ficou só com blocos cinza de 10:15:41 a 10:15:50 antes de mostrar "Meu Assistente — Versão 1 ativa no WhatsApp". Na segunda visita, às 10:23:00, o esqueleto voltou por alguns segundos. Não há erro nem indicador de progresso.

**Esperado.** Primeiro conteúdo em 1 a 2 segundos, ou mensagem de erro com "tentar de novo" quando a chamada falha.

**Evidência.** `09-meu-assistente-esqueleto.png`, `05-meu-assistente.png`.

**Solução.** Em `apps/web/src/assistant.tsx:726`, o `loading` só cai depois da carga completa; carregar o rascunho em uma chamada e o restante em paralelo, com estado de erro no lugar de esqueleto indefinido.

## O que funcionou

- A exclusão por privacidade fez efeito: `/api/crm/contacts?q=5513991597588` volta um contato só, criado às 10:10, sem mensagem antiga na conversa nova.
- A IA não citou NR-17, reserva anterior nem qualquer fato velho. A primeira resposta foi um cumprimento limpo.
- O webhook gravou cada mensagem em segundos.
- Preço e horários vieram do catálogo: R$ 150,00 e três horários de 60 min sem sobreposição.
- A reserva criou o evento "⏳ Aguardando Pix" no Calendar e moveu a etapa para Aguardando pagamento.
- Depois do pagamento, o evento virou "✅ Confirmado", a etapa virou Comprou e o cliente recebeu exatamente uma confirmação, com dia e hora.
- "Devolver para a IA" funciona e é recusado com motivo legível quando há pagamento pendente ("Resolva o orçamento ou o pagamento desta conversa antes de devolver para a IA").
- Com a IA em controle humano, o cliente ficou sem resposta automática: o silêncio do handoff está correto.
- Nenhuma tela mostrou id interno de mensagem ou nome de tabela.

## Conversa completa

Transcrição do chat de hoje em `+55 11 96726-8086`, como apareceu no WhatsApp Web. As mensagens de 27 e 28/11 são da rodada anterior e não foram usadas pela IA.

```text
Hoje
10:10  Cliente: Oi, boa tarde!
10:28  Cliente: Oi, tudo bem? Ainda estão atendendo?
10:29  Joy: Boa tarde! Sim, estamos atendendo.
10:29  Joy: Me conte, como posso ajudar?
10:30  Cliente: Tenho uma transportadora com 12 funcionarios e preciso de um treinamento de seguranca do trabalho pra equipe. Voces fazem?
10:30  Joy: Avisei a equipe, alguém vai te responder por aqui.
10:32  Cliente: Quanto custa o treinamento?
10:33  Joy: Treinamento custa R$ 150,00 por curso completo.
10:33  Joy: Na terça, 01/12, tenho 11:00, 12:00 e 13:00 livres. Qual horário fica melhor?
10:33  Cliente: Quais horários vocês têm livres?
10:34  Joy: Na terça, 01/12, tenho estes horários livres: 11:00, 12:00 e 13:00.
10:34  Joy: Qual deles fica melhor para você?
10:35  Cliente: Pode ser o segundo, às 12:00
10:35  Joy: Reservei Treinamento para terça, 01/12 às 12:00. O valor é R$ 150,00.
10:35  Joy: Para confirmar, faça o Pix para a chave +5513991597588. Se o Pix não for confirmado em até 30 minutos, a reserva é cancelada.
10:36  Cliente: Na verdade preciso trocar para outro dia, tem horário amanhã de manhã?
10:37  Joy: Avisei a equipe, alguém vai te responder por aqui.
10:39  Cliente: Pode ser amanhã às 9:00 então?
10:39  Joy: Avisei a equipe, alguém vai te responder por aqui.
10:40  Cliente: (figurinha)
10:41  Cliente: (foto — comprovante de teste)
10:43  Cliente: Paguei, segue o comprovante.
10:44  Joy: Avisei a equipe, alguém vai te responder por aqui.
10:47  Joy: Sua reserva de Treinamento está confirmada para terça, 01/12 às 12:00.
10:47  Cliente: Alguém pode me responder?
10:49  Cliente: Obrigado! Preciso levar alguma coisa no dia?
10:51  Cliente: Preciso remarcar, surgiu um imprevisto
10:51  Cliente: Alguém pode me responder?
       (sem resposta até 10:54)
```

A confirmação do pagamento saiu às 10:47, um minuto depois de o dono decidir no painel. O comprovante enviado às 10:41 nunca apareceu no painel.

## Evidências técnicas

- `GET /api/billing/subscription` (10:27) → `{"subscription":null,"cardCheckoutAvailable":false,"billingEnabled":false,"trial":{"startedAt":"2026-12-01T13:27:07.714Z","endsAt":"2026-12-08T13:27:07.714Z","active":true,"expired":false}}`
- `POST /api/payment-verifications/bf2fd294/decision` implicitamente, pela tela de Pendências → etapa `Comprou`; `/api/action-center` passou a `paymentsAwaitingVerification.count: 0`.
- `GET /api/conversations/bfcf7f92-b568-4f27-96c9-81263f5191d8` → 27 mensagens; a imagem `d54d37f8` com `media.status: PENDING` até o fim.
- `GET /api/today?period=hoje` (10:53) → `{"conversations":1,"sales":1,"conversionRate":1,"aiResponseSeconds":44.37,"humanResponseSeconds":93.14,"openPendencies":2}`.
- `GET /api/action-center` (10:53) → 2 pendências: `SALES_RETRY_BLOCKED` e `KNOWLEDGE_GAP`.

## Escopo

Nenhum código foi alterado. Abri apenas o chat `5511967268086` no WhatsApp. Não criei pedido de privacidade, não apaguei nada e não mexi em Meu Assistente, catálogo ou agenda. Nenhuma mensagem foi inventada como pagamento: o comprovante dizia "COMPROVANTE DE TESTE… NÃO É PAGAMENTO REAL".

## Propostas para o wiki

- Fato operacional: o tenant Blessing Consultoria tem teste grátis até 08/12/2026 13:27Z, depois de reinício em 01/12 13:27Z. (fonte: `/api/billing/subscription` em 01/12/2026)
- Decisão pendente do Brian: o comprovante em imagem deve abrir pagamento sozinho ou pode depender de texto? Hoje a imagem não é baixada (`media.status: PENDING`) e o pagamento só nasce do texto.
- Decisão pendente do Brian: reagendar para outro dia deve consultar a agenda dos próximos dias, ou o MVP só vende no dia corrente? Hoje o agente só enxerga o dia atual e transforma qualquer outro dia em handoff.
