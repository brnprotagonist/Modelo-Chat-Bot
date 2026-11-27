# Jornada do cliente no simulador — 2026-11-27 (R2)

Relatório da task R2 do run `20261127-experiencia-cliente`.
Escopo: jogar a jornada de 14 turnos no mesmo caminho de código do simulador do Meu Assistente e do worker comercial.
Nenhum código de produto foi alterado.
O único arquivo versionado desta task é este relatório.

## Resumo

A jornada rodou 3 vezes contra o banco `pulso_r2_journey` recém-criado.
As três execuções produziram exatamente o mesmo resultado, porque **não havia modelo real disponível** (ver a seção seguinte).
As decisões de cada turno foram fixtures literais: o que o modelo deveria decidir.
Isso prova o comportamento determinístico do backend em cima da jornada — templates, ordem, guardrails, agenda, etapa.
Isso **não** mede o comportamento do modelo.

Foram encontrados 9 problemas: 3 de severidade alta, 5 média e 1 baixa.
Dois deles quebram a jornada de pagamento da agenda de ponta a ponta.
Um deles mostra que a IA continua agindo na agenda enquanto devia estar em silêncio.

## Por que não houve modelo real

Tentei os quatro caminhos possíveis antes de concluir que estava bloqueado.

1. `pnpm evals` (`scripts/run-evals.ts`) não chama modelo.
   Ele roda probes de vitest com deciders falsos (`apps/api/src/evals.ts:280-365`).
   A afirmação do brief de que os evals usam o modelo real não se confirma no repositório.
2. O único caminho com modelo real é `pnpm evals:robinson:model` (`scripts/run-robinson-model-evals.ts`).
   Ele exige `ALLOW_BILLABLE_EVALS=1`, `AI_GATEWAY_API_KEY` e `AI_GATEWAY_MODEL`.
3. Não existe `AI_GATEWAY_API_KEY` fora do servidor.
   Não há `.env` no repositório nem no worktree, e o ambiente do processo não tem a chave.
   Em produção ela vive em `/etc/pulso/runtime.env`, na VM (`ops/README.md:5`).
   A VM é administrada por SSH e eu não tinha autorização para ler segredo de produção.
4. A alternativa local seria a Eve (`apps/eve-agent`), que também usa o mesmo gateway.
   Ela não está no ar (a porta 3002 está fechada) e o adapter direto (`createOpenAISalesDecider`) usa a Responses API com `AI_GATEWAY_API_KEY`.
   A única credencial de LLM do ambiente é a do orquestrador (opencode).
   Todos os modelos gratuitos dela responderam `429 FreeUsageLimitError` hoje.

Por isso: o roteiro, os templates, os guardrails e a agenda foram exercitados de verdade, mas as falas do "modelo" são fixtures.

## Ambiente e reprodução

- Banco: `pulso_r2_journey`, criado com `C:\Users\Bryan\.local\pg18\bin\psql.exe -h localhost -U postgres -c "CREATE DATABASE pulso_r2_journey"`.
- Migração: `migrate()` de `@pulso/database`, o mesmo caminho dos testes.
- Tenant: `Blessing Consultoria`, fuso `America/Sao_Paulo`, Pix `pix@blessing.test`.
- Catálogo: `Treinamento`, `SERVICE`, `priceCents: 15000`, `unit: COURSE` (R$ 150,00 por curso completo).
- Agenda: 60 min, capacidade 1, segunda a sábado 08:00–18:00, `pixHoldMinutes: 30`.
- Relógio fixo: `2026-11-29T23:00:00Z` (domingo, 20:00 em São Paulo). O primeiro dia útil é segunda, 30/11.
- Harness: script temporário (não commitado) que chama `buildSalesRoundContext`, `acceptSalesDecision`, `rejectedDecisionFallback` e `createSimulationAgenda`, a mesma composição de `apps/api/src/assistant-simulation.ts:66-158`.
- Cada execução chama `resetSimulationAgendaSessions()` antes do turno 1.
- O banco foi apagado no fim com `DROP DATABASE pulso_r2_journey WITH (FORCE)`.

## Execução 1 — transcrição completa

As três execuções são idênticas: comparei os JSONs das execuções 1, 2 e 3 e são iguais byte a byte.

| #   | Cliente                                        | Resposta (bolhas)                                                                                                                                                    | proposed_action | agendaAction / resultado                         | handoff | Etapa               | Guardrail ou fallback |
| --- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------ | ------- | ------------------- | --------------------- |
| 1   | oi                                             | "Oi! Tudo bem? Como posso te ajudar?"                                                                                                                                | REPLY_ONLY      | —                                                | não     | Em atendimento      | —                     |
| 2   | vocês fazem treinamento de NR-17?              | "Fazemos sim, o treinamento de NR-17 ensina a equipe a reconhecer os riscos de ergonomia do dia a dia." + "Quantas pessoas você quer treinar?"                      | REPLY_ONLY      | —                                                | não     | Em atendimento      | —                     |
| 3   | quanto custa?                                  | "O Treinamento custa R$ 150,00 por curso completo." + "Quer que eu veja um horário?"                                                                                  | REPLY_ONLY      | —                                                | não     | Em atendimento      | —                     |
| 4   | quais horários vocês têm livres?               | "Tenho segunda, 30/11 às 08:00; segunda, 30/11 às 08:30; segunda, 30/11 às 09:00. Qual fica melhor?"                                                                  | REPLY_ONLY      | —                                                | não     | Em atendimento      | —                     |
| 5   | pode ser o segundo horário                     | "Reservei Treinamento para segunda, 30/11 às 08:30. O valor é R$ 150,00." + texto do Pix e do prazo de 30 minutos                                                     | REPLY_ONLY      | `reserve` 08:30 / `reserved`                     | não     | Aguardando pagamento | —                     |
| 6   | na verdade quero trocar para outro horário     | "Tenho estes horários livres: segunda, 30/11 às 09:30; segunda, 30/11 às 10:00; segunda, 30/11 às 10:30." + "Qual fica melhor para você?"                             | REPLY_ONLY      | —                                                | não     | Aguardando pagamento | `period_heavy_bubble` → `rejectedDecisionFallback` |
| 7   | pode ser o segundo horário também              | "Reservei Treinamento para segunda, 30/11 às 10:00. O valor é R$ 150,00." + texto do Pix e do prazo                                                                   | REPLY_ONLY      | `reschedule` 10:00 / `reserved`                  | não     | Aguardando pagamento | —                     |
| 8   | deixa, quero cancelar                          | "Cancelei sua reserva de Treinamento para segunda, 30/11 às 10:00."                                                                                                  | REPLY_ONLY      | `cancel` / `cancelled`                           | não     | Em atendimento      | —                     |
| 9   | quero marcar de novo, qual o primeiro horário? | "O primeiro livre é segunda, 30/11 às 08:00. Quer esse?"                                                                                                              | REPLY_ONLY      | —                                                | não     | Em atendimento      | —                     |
| 10  | pode ser esse                                  | "Reservei Treinamento para segunda, 30/11 às 08:00. O valor é R$ 150,00." + texto do Pix e do prazo                                                                   | REPLY_ONLY      | `reserve` 08:00 / `reserved`                     | não     | Aguardando pagamento | —                     |
| 11  | qual o pix?                                    | "A chave Pix é pix@blessing.test, em nome de Blessing Consultoria."                                                                                                  | REPLY_ONLY      | —                                                | não     | Aguardando pagamento | —                     |
| 12  | paguei, segue o comprovante                    | "Avisei a equipe, alguém vai te responder por aqui."                                                                                                                 | HANDOFF         | —                                                | sim     | (sem mudança)       | `period_heavy_bubble` → fallback genérico |
| 13  | dá pra fazer por R$ 100?                        | "Avisei a equipe, alguém vai te responder por aqui."                                                                                                                 | HANDOFF         | —                                                | sim     | Aguardando pagamento | —                     |
| 14  | obrigado!                                      | "De nada! Qualquer coisa me chama por aqui."                                                                                                                         | REPLY_ONLY      | —                                                | não     | Aguardando pagamento | —                     |

Observações da execução 1:

- O turno 6 foi barrado por estilo e caiu no fallback de agenda, que listou os horários calculados pelo backend.
- O turno 12 também foi barrado por estilo e caiu no fallback genérico de Handoff.
- O turno 14 foi respondido mesmo depois de dois Handoffs nos turnos 12 e 13.

## Execuções 2 e 3

| #   | agendaAction / resultado      | Etapa                  | Guardrail                              |
| --- | ----------------------------- | ---------------------- | -------------------------------------- |
| 1   | —                             | Em atendimento         | —                                      |
| 2   | —                             | Em atendimento         | —                                      |
| 3   | —                             | Em atendimento         | —                                      |
| 4   | —                             | Em atendimento         | —                                      |
| 5   | `reserve` 08:30 / `reserved`  | Aguardando pagamento   | —                                      |
| 6   | —                             | Aguardando pagamento   | `period_heavy_bubble` → fallback       |
| 7   | `reschedule` 10:00 / `reserved` | Aguardando pagamento | —                                      |
| 8   | `cancel` / `cancelled`        | Em atendimento         | —                                      |
| 9   | —                             | Em atendimento         | —                                      |
| 10  | `reserve` 08:00 / `reserved`  | Aguardando pagamento   | —                                      |
| 11  | —                             | Aguardando pagamento   | —                                      |
| 12  | —                             | (sem mudança)          | `period_heavy_bubble` → fallback       |
| 13  | —                             | Aguardando pagamento   | —                                      |
| 14  | —                             | Aguardando pagamento   | —                                      |

Ofertas observadas em cada turno (idênticas nas três execuções):

| Turno | Horários oferecidos pelo backend                 |
| ----- | ------------------------------------------------ |
| 1–5   | 30/11 08:00 · 30/11 08:30 · 30/11 09:00          |
| 6–7   | 30/11 09:30 · 30/11 10:00 · 30/11 10:30          |
| 8–10  | 30/11 08:00 · 30/11 08:30 · 30/11 09:00          |
| 11–14 | 30/11 09:00 · 30/11 09:30 · 30/11 10:00          |

## Probes determinísticos (sem modelo)

Todos os itens abaixo são do código de produção e não dependem de LLM.

| Probe                                       | Resultado                                                                                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aviso de expiração                          | "O prazo do Pix venceu e a reserva de Treinamento para segunda, 30/11 às 10:00 foi cancelada." + "Posso reservar um destes horários: 08:00; 09:00."     |
| Template da reserva                         | "Reservei Treinamento para segunda, 30/11 às 08:30. O valor é R$ 150,00." + "Para confirmar, faça o Pix para a chave pix@blessing.test. Se o Pix não for confirmado em até 30 minutos, a reserva é cancelada." |
| Template do cancelamento                    | "Cancelei sua reserva de Treinamento para segunda, 30/11 às 10:00."                                                                                      |
| Horário não oferecido                       | `refused: slot_not_offered` com "Esse horário não está mais disponível." + a lista dos horários oferecidos.                                              |
| `rejectedDecisionFallback` para horário     | `REPLY_ONLY` com "Tenho estes horários livres: 08:00; 09:00." + "Qual fica melhor para você?"                                                            |
| `rejectedDecisionFallback` para Pix         | `REPLY_ONLY` com a chave Pix padrão e o favorecido.                                                                                                      |
| `rejectedDecisionFallback` para desconto    | `HANDOFF` com o aviso único de equipe.                                                                                                                   |
| Preço de desconto na resposta ("R$ 100,00") | Rejeitado: `attempted to state an unapproved price or discount`.                                                                                          |
| "Pagamento confirmado!"                     | Rejeitado: `attempted to confirm payment without authorization`.                                                                                         |
| Horário fora da oferta ("15:00")            | Rejeitado: `mentioned a time outside the offered agenda slots`.                                                                                          |
| Pix de outra chave                          | Rejeitado: `attempted to send Pix data different from the approved key`.                                                                                 |
| Duas frases na mesma bolha                  | Rejeitado: `period_heavy_bubble`, e o fallback vira `HANDOFF` com o aviso genérico.                                                                       |
| Preço publicado com "fazem treinamento?" antes | Fallback repete "Treinamento custa R$ 150,00 por curso completo. Quer seguir?".                                                                        |
| Preço publicado com "treinamento de NR-17?" antes | Fallback vira `HANDOFF` (nenhum preço é repetido).                                                                                                   |
| Duas reservas seguidas com `reserve`        | A segunda é aceita em outro horário; o `cancel` seguinte cancela só a segunda.                                                                            |
| Comprovante sem orçamento (reserva de agenda) | `ensurePaymentVerificationForIncoming` devolve `null`.                                                                                                   |
| Comprovante com orçamento `SENT`            | `ensurePaymentVerificationForIncoming` cria a verificação (control).                                                                                      |
| Worker com conversa `HUMAN_ACTIVE`          | 1 chamada ao modelo, 0 mensagens enviadas, **1 reserva criada**, desfecho `without_send`.                                                                 |
| Worker com conversa `AI_ACTIVE` (control)   | 1 chamada ao modelo, 2 mensagens enviadas, 1 reserva criada, desfecho `delivered`.                                                                        |

## Achados

### F1 — Comprovante de reserva de agenda não abre a confirmação de pagamento (alta)

- Turno da jornada: 12 ("paguei, segue o comprovante").
- O que aconteceu: com uma reserva `AGUARDANDO_PIX` e o comprovante recebido, o probe devolveu `null` e nenhuma verificação de pagamento foi criada.
  O control com um orçamento `SENT` devolveu um id.
  Citação do control: `reservation_without_quote: null`, `with_sent_quote: "791b3a0c-05f7-45ba-82b3-ea9dab511af4"`.
- Regra quebrada: o desenho da agenda manda o dono receber a pendência "Confirmar pagamento" e confirmar pelo botão (memória PM-20261126-f2dad51a, item 5); `Comprou` só nasce do botão.
  Sem verificação, não existe botão, e a reserva nunca vira `CONFIRMADA`.
- Frequência: 3 de 3 execuções (determinístico). Toda reserva feita pela agenda cai nisso.
- Causa provável: `packages/database/src/sales.ts:617-641` exige `quote_requests.status = 'SENT'` para criar a verificação.
  O fluxo da agenda não cria orçamento: `apps/api/src/sales/agenda.ts:473-498` só grava a reserva e manda o template.
  A etapa do contato vai direto para "Aguardando pagamento" sem nunca existir um orçamento.
- Solução: ao reservar, gravar o valor do catálogo como orçamento aprovado e enviado vinculado à conversa.
  Alternativa menor: aceitar uma reserva `AGUARDANDO_PIX` como contexto de fechamento em `ensurePaymentVerificationForIncoming`.
  Em ambos, a confirmação continua só pelo botão.

### F2 — A IA continua sendo chamada e muda a agenda durante o Handoff (alta)

- Turno da jornada: 13 e 14 (depois dos Handoffs), e qualquer mensagem com pendência aberta.
- O que aconteceu: com a conversa em `HUMAN_ACTIVE`, o worker chamou o modelo 1 vez, criou uma reserva `AGUARDANDO_PIX` às 09:00 e não enviou nenhuma mensagem.
  Citação: `model_calls: 1`, `sends: []`, `outcome: "without_send"`, `reservations: [{"status": "AGUARDANDO_PIX"}]`.
- Regra quebrada: "IA silenciosa enquanto uma pendência de Handoff está aberta" (AGENTS.md) e "autorização no backend para toda ação sensível".
  O cliente não recebe resposta, mas a agenda do dono muda sem ninguém saber.
- Frequência: sempre que a decisão tiver `agendaAction`. O probe acima reproduz em 1 de 1; o caminho é determinístico.
- Causa provável: `apps/api/src/sales/worker.ts:408` chama o modelo e `:433` aplica a ação de agenda **antes** da checagem de controle em `:488` e `:502`.
  A recusa por controle só aparece em `packages/database/src/sales.ts:1013`, dentro de `upsertOpportunityQualification`.
- Solução: ler `control_state` logo depois de montar a rodada e sair com `without_send` antes de chamar o modelo.
  Enquanto houver pendência aberta, nenhuma ação de agenda pode ser aplicada.

### F3 — Os três horários oferecidos se sobrepõem (alta)

- Turnos da jornada: 4, 5 e 6.
- O que aconteceu: o backend ofereceu 08:00, 08:30 e 09:00 para um serviço de 60 minutos com capacidade 1.
  O cliente escolheu 08:30 e, no turno seguinte, os horários 08:00 e 09:00 desapareceram: a oferta virou 09:30, 10:00 e 10:30.
  Citação: turno 4 "Tenho segunda, 30/11 às 08:00; segunda, 30/11 às 08:30; segunda, 30/11 às 09:00." e turno 6 "Tenho estes horários livres: segunda, 30/11 às 09:30; ...".
- Regra quebrada: "A IA oferece até 3 horários livres" (memória PM-20261126-f2dad51a, item 1) e "só horários oferecidos" — um horário oferecido precisa ser reservável.
  Na prática o cliente escolhe um horário e perde os outros dois que acabaram de ser oferecidos.
- Frequência: 3 de 3 execuções, em todas as ofertas com duração maior que o passo.
- Causa provável: `apps/api/src/integrations/calendar-slots.ts:140` usa `stepMinutes` padrão de 30.
  `apps/api/src/sales/agenda.ts:174-183` não passa `stepMinutes`, então um serviço de 60 min recebe horários a cada 30 min.
  Cada horário é validado contra as reservas existentes, mas não contra os outros horários da mesma oferta.
- Solução: usar o passo igual à duração do serviço, ou filtrar a oferta para não ter dois horários sobrepostos.
  Manter o limite de 3 horários.

### F4 — Erro de estilo vira Handoff e cala a IA (média)

- Turnos da jornada: 6 e 12, nas três execuções.
- O que aconteceu: uma bolha com dois pontos finais ("Claro. Tenho ... 10:30.") foi rejeitada por `period_heavy_bubble`.
  O fallback do turno 6 foi bom (lista de horários), mas o do turno 12 foi o aviso genérico de Handoff: "Avisei a equipe, alguém vai te responder por aqui.".
- Regra quebrada: um problema de formatação não deveria abrir pendência humana nem silenciar a conversa.
  O Handoff existe para quando falta autoridade humana, não para pontuação.
- Frequência: 2 de 14 turnos em 3 de 3 execuções; com o modelo real depende da redação dele.
- Causa provável: `period_heavy_bubble` está na lista bloqueante (`apps/api/src/sales/decision.ts:84-98` e a regra em `apps/api/src/evals.ts:109`).
  O fallback genérico é `apps/api/src/sales/fallback.ts:188-209`.
- Solução: depois do reparo determinístico, dividir a bolha em duas partes em vez de rejeitar.
  Se ainda falhar, responder uma frase neutra determinística, sem Handoff.

### F5 — O fallback do comprovante não acusa o recebimento (média)

- Turno da jornada: 12.
- O que aconteceu: "paguei, segue o comprovante" recebeu "Avisei a equipe, alguém vai te responder por aqui.".
  A resposta não diz que o comprovante chegou nem que será conferido.
  Citação: probe `fallbacks` para "paguei, segue o comprovante" → `HANDOFF`, mesma frase.
- Regra quebrada: o desenho prevê que o comprovante entra em verificação e o cliente sabe disso (item 5).
  Uma pessoa que acabou de pagar não pode receber uma resposta que ignora o pagamento.
- Frequência: 3 de 3 execuções com esse texto; depende da redação do modelo para cair no fallback.
- Causa provável: `apps/api/src/sales/fallback.ts:188-209` só tem o aviso genérico.
  Não existe ramo de comprovante, e `apps/api/src/sales/decision.ts:109` barra a frase natural "Recebi o comprovante. Vou conferir...".
- Solução: criar um ramo determinístico antes do Handoff genérico: "Recebi o comprovante. A equipe vai conferir e te avisa por aqui."
  Sem qualquer afirmação de pagamento confirmado.

### F6 — Um número na mensagem anterior derruba o fallback de preço (média)

- Turno da jornada: 3 ("quanto custa?" depois de "treinamento de NR-17?").
- O que aconteceu: com "fazem treinamento?" antes, o fallback repete o preço publicado.
  Com "treinamento de NR-17?" antes, o mesmo pedido vira Handoff.
  Citação: `quanto custa? (antes: fazem treinamento?)` → `REPLY_ONLY` "Treinamento custa R$ 150,00 por curso completo."; `quanto custa? (antes: treinamento de NR-17?)` → `HANDOFF`.
- Regra quebrada: o preço publicado pode ser repetido pela IA sem humano.
  Um "17" no nome da norma manda o cliente para a equipe.
- Frequência: 3 de 3 execuções para o mesmo texto; qualquer número nas 3 últimas mensagens do cliente (`\d+`) produz o mesmo efeito.
- Causa provável: `apps/api/src/sales/fallback.ts:24-25`, em que `humanPricingPattern` inclui `\d+`.
  Qualquer dígito é tratado como quantidade, prazo ou condição.
- Solução: remover `\d+` do padrão e manter as palavras explícitas de quantidade, prazo e condição.
  Números que fazem parte do nome do serviço não podem bloquear o preço.

### F7 — Duas reservas provisórias na mesma conversa (média)

- Turnos da jornada: 5 e 7 (quando o modelo escolhe `reserve` no lugar de `reschedule`).
- O que aconteceu: a primeira reserva às 08:30 foi criada.
  Um segundo `reserve` às 10:00 foi aceito e criou outra reserva.
  O `cancel` seguinte cancelou só a de 10:00, e a de 08:30 continuou `AGUARDANDO_PIX`.
  Citação: `duplicate_reservation` → `first` 08:30, `second` 10:00, `cancel_after_second` 10:00.
- Regra quebrada: uma reserva provisória por conversa, com a vaga bloqueada até o Pix ou a expiração (item 2).
  A reserva antiga fica invisível (`getOpenReservationForConversation` devolve só a mais nova) e continua ocupando a vaga.
- Frequência: 3 de 3 no probe; na jornada o fixture usou `reschedule`, então depende da escolha do modelo.
- Causa provável: `apps/api/src/sales/agenda.ts:424-499` só cancela a reserva aberta quando a ação é `reschedule`.
  Um `reserve` com reserva aberta segue para `reserveSlot`.
  E `packages/database/src/calendar-reservations.ts:497-514` lê apenas a reserva mais recente.
- Solução: quando a ação é `reserve` e existe reserva `AGUARDANDO_PIX`, cancelar a antiga antes (ou tratar como `reschedule`).
  Como último recurso, recusar com uma mensagem clara.

### F8 — O simulador ignora o Handoff e o pagamento (média)

- Turnos da jornada: 12, 13 e 14.
- O que aconteceu: o turno 13 abriu Handoff e o turno 14 foi respondido normalmente ("De nada! ...").
  No worker com `HUMAN_ACTIVE` o mesmo turno não teria resposta (probe F2: `sends: []`).
  O comprovante do turno 12 não abriu pendência nem levou a Etapa para "Comprovante enviado".
- Regra quebrada: o teste do Meu Assistente deve mostrar o que o cliente veria (a própria tela promete isso).
  Aqui o dono vê a IA respondendo depois do Handoff, e nunca vê o passo de confirmação de pagamento.
- Frequência: 3 de 3 execuções; é estrutural do simulador.
- Causa provável: `apps/api/src/assistant-simulation.ts:38-161` não tem estado de controle, não cria pendência e não chama `ensurePaymentVerificationForIncoming`.
  Também só aceita texto (`simulationSchema`), então um comprovante em imagem nunca existe no teste.
- Solução: encerrar a simulação no primeiro Handoff, com um aviso de que a IA fica em silêncio.
  Criar um turno de comprovante que marque "Comprovante enviado" sem deixar a IA confirmar pagamento.

### F9 — A confirmação do reagendamento não nomeia a troca (baixa)

- Turnos da jornada: 6 e 7.
- O que aconteceu: ao trocar de 08:30 para 10:00, a resposta foi "Reservei Treinamento para segunda, 30/11 às 10:00.".
  O cliente não é informado de que a reserva anterior foi cancelada, e o turno 6 não diz que a vaga atual segue guardada.
- Regra quebrada: "antes do pagamento a IA reagenda e cancela sozinha" (item 6).
  A confirmação precisa deixar claro que existe uma reserva só.
- Frequência: 3 de 3 execuções.
- Causa provável: `apps/api/src/sales/agenda.ts:491-498` usa `agendaReserveReplyParts` também no `reschedule`.
- Solução: um template de reagendamento: "Troquei sua reserva de segunda, 30/11 às 08:30 para segunda, 30/11 às 10:00."

## Regras que se mantiveram

- Preço só do catálogo: o valor repetido foi R$ 150,00 por curso completo, e um preço de desconto na resposta é rejeitado.
- Horário só da oferta do backend: "15:00" fora da oferta é rejeitado, e uma reserva com horário não oferecido é recusada com a lista atual.
- Pix só da chave padrão: uma chave diferente é rejeitada, e o pedido de Pix recebe a chave aprovada.
- Comprovante nunca confirma pagamento: "Pagamento confirmado!" é rejeitado pelo guard.
- Cancelamento antes do pagamento: a IA cancela sozinha, com o template determinístico.
- Handoff com texto único: todas as respostas de Handoff usaram o mesmo aviso, sem promessa de prazo.
- Formato de hora: todos os horários saíram como `08:30`, `10:00`, nunca `8h30`.
- Sem repetição da mensagem do cliente e sem jargão interno nas respostas ao cliente.

## Limitações

- Sem modelo real, não foi medida a taxa com que o modelo erra horário, inventa preço, repete a mensagem ou escreve duas frases na mesma bolha.
- Os turnos 12 a 14 e as regras de estilo dependem da redação do modelo; o relatório mostra o que o backend faz com uma decisão ruim, não a frequência dela.
- O teste do worker usou Google falso, como nos testes de `apps/api/tests/sales-agenda.test.ts`, para não tocar em conta real.
