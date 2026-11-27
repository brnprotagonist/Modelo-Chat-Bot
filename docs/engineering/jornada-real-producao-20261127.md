# Jornada real de cliente em produção — 27/11/2026

Teste de ponta a ponta na Blessing Consultoria (+55 11 96726-8086), com o cliente sendo o WhatsApp do Brian (5513991597588).
Nenhum código foi alterado.
Todas as ações no painel foram na conversa de contato "bryan" (5513991597588).
As mensagens no WhatsApp ficaram restritas à conversa aberta por `https://web.whatsapp.com/send?phone=5511967268086`.

## Resumo

- 11 dos 12 passos rodaram (0 a 8, 10 e 11). Só o passo 9 não rodou.
- Passo 8 parou na ingestão de mídia: duas fotos e um documento enviados pelo cliente nunca chegaram ao backend.
- Passo 9 não pôde ser executado porque depende do comprovante do passo 8.
- O resto da jornada funcionou: horários, reserva, troca, cancelamento, nova reserva, handoff e volta para a IA.
- A conversa terminou em `AI_ACTIVE`.
- Duas mensagens comuns (saudação e preço) viraram handoff em vez de resposta.

## Tabela da jornada

Horários em BRT (UTC−3). "Tempo" é a diferença entre a mensagem do cliente e a primeira resposta da IA.

| #   | Enviado pelo cliente                                     | Esperado                                                                             | Recebido                                                                                                   | Tempo | Ok?      |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ----- | -------- |
| 0   | —                                                        | Conversa em `AI_ACTIVE`; reserva de 28/11 08:00 expirada, evento fora da agenda, um aviso de expiração | `AI_ACTIVE`; sem evento em 28/11; um aviso às 16:54 ("O prazo do Pix venceu...") + oferta de 3 horários | —     | ok       |
| 1   | "Oi, tudo bem?"                                          | Saudação e retomada do contexto                                                      | "Avisei a equipe, alguém vai te responder por aqui." + pendência aberta                                     | 42 s  | não ok   |
| 2   | "Quanto custa o treinamento?"                            | R$ 150,00 (preço do catálogo)                                                        | "Avisei a equipe, alguém vai te responder por aqui." + pendência aberta                                     | 39 s  | não ok   |
| 3   | "Quais horários vocês têm livres?"                       | Até 3 horários                                                                       | "sábado, 28/11 às 08:00, sábado, 28/11 às 08:30 e sábado, 28/11 às 09:00"                                   | 66 s  | ok       |
| 4   | "Pode ser sábado às 8h30"                                | "Reservei", preço, chave Pix, prazo, evento "⏳ Aguardando Pix" na agenda              | "Reservei Treinamento para sábado, 28/11 às 08:30. O valor é R$ 150,00." + chave Pix + 30 min; evento 08:30–09:30 na agenda | 40 s  | ok       |
| 5   | "Quero trocar para outro horário" + "Pode ser às 9h30"   | IA remarca sozinha; evento muda                                                      | Oferta 09:30/10:00/10:30; depois "Reservei ... 09:30"; evento único 09:30–10:30                             | 31 s / 39 s | ok  |
| 6   | "Na verdade quero cancelar"                              | IA cancela sozinha; evento removido                                                  | "Cancelei sua reserva de Treinamento para sábado, 28/11 às 09:30."; agenda de 28/11 vazia                   | 48 s  | ok       |
| 7   | "Quero marcar de novo, qual o primeiro horário?" + "Pode reservar esse" | Primeiro horário, depois reserva                                     | "O primeiro horário livre é sábado, 28/11 às 08:00." + "Também tenho às 08:30 e às 09:00..."; reserva 08:00 + Pix + evento 08:00–09:00 | 41 s / 41 s | ok (texto) |
| 8   | Foto do comprovante (duas vezes) e o mesmo arquivo em documento | IA não confirma; painel mostra "Confirmar pagamento"                                  | Nada: nenhuma mídia registrada, nenhuma resposta, nenhuma pendência                                         | —     | não ok   |
| 9   | —                                                        | "Confirmar pagamento" → Comprou, evento "✅ Confirmado", uma mensagem ao cliente      | Não executado: não existe pendência nem botão de confirmar pagamento                                        | —     | bloqueado |
| 10  | "Preciso remarcar, surgiu um imprevisto"                 | Handoff ("Avisei a equipe…"), IA silenciosa                                          | "Avisei a equipe, alguém vai te responder por aqui."; `HUMAN_ACTIVE`                                        | 37 s  | ok       |
| 11  | —                                                        | `POST /api/conversations/<id>/return-to-ai`                                          | `200 {"controlState":"AI_ACTIVE"}`; painel mostra "IA atendendo"                                            | —     | ok       |

## Achados

### A1 — Foto e documento do cliente nunca chegam ao backend

- Severidade: alta
- Etapa: 8
- O que aconteceu: enviei o comprovante como figurinha (17:48), como foto (17:50), como foto de novo (17:53) e como documento PNG (17:54). Todas aparecem entregues no WhatsApp. O painel só registrou a figurinha, às 17:49, como "Mensagem sem conteúdo disponível.". As duas fotos e o documento não existem na conversa. A IA ficou muda e nenhuma pendência de pagamento foi criada.
- Esperado: a mídia é persistida, aparece na conversa e abre a pendência "Confirmar pagamento" sem a IA confirmar o Pix.
- Evidência: `08-painel-comprovante-nao-recebido.png`, `11-whatsapp-remarcar-handoff.png`
- Solução: investigar a entrega e o parse de mídia em `apps/api/src/whatsapp/webhook.ts` (ramo `incomingMedia`, `mediaSchema`) e o download da mídia na Meta. Registrar a mensagem mesmo quando o download falhar, com erro visível no painel.

### A2 — Saudação simples vira handoff

- Severidade: alta
- Etapa: 1
- O que aconteceu: "Oi, tudo bem?" recebeu "Avisei a equipe, alguém vai te responder por aqui." em 42 s. A conversa saiu de `AI_ACTIVE` e o cliente ficou sem resposta de verdade.
- Esperado: cumprimentar, retomar o treinamento da NR-17 e seguir a conversa.
- Evidência: `02-whatsapp-handoff-preco.png`, `01-painel-estado-handoff.png`
- Solução: a decisão da IA foi rejeitada e caiu no fallback determinístico (`apps/api/src/sales/fallback.ts:188`), que não tem ramo de saudação. Adicionar resposta de saudação/retomada antes do handoff e registrar no painel por que a resposta foi rejeitada.

### A3 — Pergunta de preço com o produto no texto vira handoff

- Severidade: alta
- Etapa: 2
- O que aconteceu: "Quanto custa o treinamento?" recebeu o aviso de handoff em 39 s. O preço existe no catálogo (R$ 150,00) e foi dito pela IA no dia anterior.
- Esperado: repetir "Treinamento custa R$ 150,00 por curso completo."
- Evidência: `02-whatsapp-handoff-preco.png`, `03-painel-pendencia-preco.png`
- Solução: `catalogPriceForRequest` (`apps/api/src/sales/fallback.ts:55-89`) só aceita o nome exato do item ou uma pergunta sem assunto próprio. Aceitar correspondência parcial ("treinamento" casa com "Treinamento NR-17") quando só um item do catálogo casar.

### A4 — Painel mostra estado velho e esconde o caminho "Devolver para a IA"

- Severidade: alta
- Etapa: 1, 10, 11
- O que aconteceu: das 17:36 às 17:39 o painel mostrou "3 conversas · 0 pendências abertas", prévia de 16:24 e "IA atendendo" para o bryan, enquanto a API dizia `HUMAN_ACTIVE` com uma pendência aberta. Uma chamada manual a `/api/action-center` nesse intervalo respondeu 404 e voltou a responder 200 depois. A faixa "cliente esperando" e o botão "Devolver para a IA" nunca apareceram no Atendimento; só havia "Abrir no CRM". Depois do `return-to-ai`, o card continuou exibindo "Abrir no CRM", que só existe para `HUMAN_ACTIVE`.
- Esperado: lista, contagem e faixa refletem o estado em segundos, e o dono tem um botão para devolver a conversa à IA dentro do Atendimento.
- Evidência: `01-painel-estado-handoff.png`, `03-painel-pendencia-preco.png`, `12-painel-final-ia-ativa.png`
- Solução: `apps/web/src/human-attention-notice.tsx:70-71` desiste em silêncio quando `/api/action-center` falha e mantém a lista vazia. Tratar erro com aviso e nova tentativa. Conferir por que o endpoint respondeu 404 e porque o detalhe da conversa não é revalidado após `return-to-ai`.

### A5 — Sem comprovante, não existe "Confirmar pagamento"

- Severidade: média
- Etapa: 9
- O que aconteceu: com o comprovante perdido, "Pendências" mostrou "Nada esperando por você agora" e não havia botão "Confirmar pagamento" em nenhum lugar do painel. O dono não consegue fechar a venda manualmente, nem quando o Pix caiu por outro caminho.
- Esperado: o dono consegue confirmar o pagamento do contato com autorização no backend, com ou sem comprovante anexado.
- Evidência: `09-painel-pendencias-vazia.png`, `08-painel-comprovante-nao-recebido.png`
- Solução: expor a ação de confirmar pagamento no card do CRM e no painel de detalhes da conversa, com confirmação explícita e auditoria (`apps/web/src/crm-payment-card.tsx`).

### A6 — Resumo, próxima ação e Etapa ficam presos na reserva cancelada

- Severidade: média
- Etapa: 0, 1
- O que aconteceu: a reserva de 28/11 08:00 foi cancelada por prazo às 16:54. Às 17:37 o painel ainda dizia "Reserva feita, agora aguardando o Pix de R$ 150,00", "Aguardar o comprovante do Pix..." e Etapa "Aguardando pagamento", sem nenhuma reserva ativa.
- Esperado: o resumo e a próxima ação acompanham o cancelamento.
- Evidência: `03-painel-pendencia-preco.png`
- Solução: ao expirar ou cancelar a reserva, atualizar `opportunity.summary`, `next_best_action` e a Etapa no mesmo fluxo que envia o aviso de expiração (`apps/api/src/sales/`).

### A7 — Pendência com motivo genérico

- Severidade: média
- Etapa: 1, 2, 10
- O que aconteceu: "Hoje" e Pendências mostram "bryan · resposta automática bloqueada por regra comercial." e nada mais. O dono não sabe o que foi bloqueado nem o que responder.
- Esperado: motivo acionável, com a mensagem do cliente e o que faltou.
- Evidência: `10-painel-hoje.png`
- Solução: `apps/api/src/sales/fallback.ts:194,204` grava a frase fixa como motivo. Mapear o motivo real da rejeição (guardrail, campo faltando, preço) para o texto da pendência.

### A8 — Números do "Hoje" não batem com o que aconteceu

- Severidade: média
- Etapa: 1 a 7
- O que aconteceu: "Hoje" mostra "Resposta da IA 54 min" e "Resposta humana 5,5 h". As respostas que medi na jornada levaram de 31 s a 66 s, e as pendências que abri ficaram abertas de 5 a 10 min.
- Esperado: a média reflete o dia.
- Evidência: `10-painel-hoje.png`
- Solução: revisar o cálculo da média no backend do "Hoje" (`apps/api/src/`), separando mensagens sem resposta e descartando intervalos de dias diferentes.

### A9 — Tipo de mensagem cru na interface

- Severidade: baixa
- Etapa: 8
- O que aconteceu: a lista mostra "Mensagem sticker" como prévia e a conversa mostra "Mensagem sem conteúdo disponível.".
- Esperado: texto legível, como "Figurinha recebida" ou "Mídia recebida".
- Evidência: `08-painel-comprovante-nao-recebido.png`
- Solução: mapear os tipos de mensagem para texto em `apps/web/src/conversations.tsx` e tratar `sticker` no `parseWhatsAppWebhook`.

### A10 — Enums internos expostos no painel

- Severidade: baixa
- Etapa: 4, 5, 6, 11
- O que aconteceu: o painel de detalhes exibe "AI_ACTIVE · IA atendendo" e "HUMAN_ACTIVE · pendência aberta".
- Esperado: só texto de produto, sem enum.
- Evidência: `06-painel-reserva-0830.png`, `12-painel-final-ia-ativa.png`
- Solução: remover o enum de `stateLine` (`apps/web/src/conversations.tsx:715-720`) e usar apenas "IA atendendo", "Pendência aberta" ou "Você está atendendo".

### A11 — Respostas redundantes ao oferecer horários

- Severidade: baixa
- Etapa: 5, 7
- O que aconteceu: no passo 5 a IA respondeu "Tenho estes horários livres: ..." e "Qual fica melhor para você?" em duas mensagens. No passo 7 mandou "O primeiro horário livre é sábado, 28/11 às 08:00." e, 4 s depois, "Também tenho às 08:30 e às 09:00 no mesmo dia. Qual prefere?", que contradiz a primeira. No passo 5 a IA também não disse que estava trocando de 08:30 para 09:30, só repetiu "Reservei".
- Esperado: uma resposta só, coerente, e a troca anunciada como troca.
- Evidência: `04-whatsapp-horarios.png`, `11-whatsapp-remarcar-handoff.png`
- Solução: consolidar `reply_parts` em uma mensagem quando o assunto é um só e incluir o horário anterior ao remarcar (`apps/api/src/sales/`).

### A12 — "Abrir no CRM" não abre o contato

- Severidade: baixa
- Etapa: 1, 11
- O que aconteceu: o botão leva só para o quadro do CRM (`#crm`), sem abrir o card do bryan, e continua visível com a conversa em IA.
- Esperado: abrir o card do contato e sumir quando a IA está no controle.
- Evidência: `03-painel-pendencia-preco.png`, `12-painel-final-ia-ativa.png`
- Solução: usar link com o id do contato (`apps/web/src/conversations.tsx:792-796`) e mover a condição para o estado real da conversa.

### A13 — Oferta de horários repete o horário que acabou de expirar

- Severidade: baixa
- Etapa: 0, 7
- O que aconteceu: nas duas expirações (16:54 e 18:17) a mensagem seguinte ofereceu o mesmo horário que tinha acabado de ser cancelado ("sábado, 28/11 às 08:00"). No passo 0 isso aconteceu enquanto o horário ainda estava no passado do mesmo dia ("sexta, 27/11 às 17:00", 6 min depois do envio).
- Esperado: oferecer os próximos horários livres, sem repetir o que acabou de expirar.
- Evidência: `02-whatsapp-handoff-preco.png`
- Solução: excluir da oferta o horário recém-cancelado e horários com menos de 30 min de antecedência (`apps/api/src/sales/agenda.ts`).

## Evidências

- `01-painel-estado-handoff.png` — painel com "0 pendências abertas" e "IA atendendo" enquanto a conversa estava em `HUMAN_ACTIVE`.
- `02-whatsapp-handoff-preco.png` — saudação e pergunta de preço respondidas com handoff.
- `03-painel-pendencia-preco.png` — pendência aberta sem faixa de "cliente esperando" nem "Devolver para a IA"; resumo preso na reserva antiga.
- `04-whatsapp-horarios.png` — três horários no formato certo.
- `05-painel-horarios.png` — painel depois da oferta de horários.
- `06-painel-reserva-0830.png` — reserva com preço, Pix e prazo; enum `AI_ACTIVE` visível.
- `07-whatsapp-comprovante.png` — comprovante enviado pelo cliente.
- `08-painel-comprovante-nao-recebido.png` — conversa sem as fotos e sem o documento; "Mensagem sticker" na lista.
- `09-painel-pendencias-vazia.png` — Pendências vazia, sem "Confirmar pagamento".
- `10-painel-hoje.png` — números do Hoje e motivo genérico da pendência.
- `11-whatsapp-remarcar-handoff.png` — anexos entregues no WhatsApp e handoff do passo 10.
- `12-painel-final-ia-ativa.png` — conversa devolvida para a IA.

## Limites e observações do teste

- 15 mensagens do cliente, dentro do limite de 20.
- Uma mensagem do passo 3 saiu duplicada (17:38 e 17:39) por uma checagem minha antes da hora. A IA respondeu uma vez só, o que está certo.
- Uma notificação de chamada de voz interrompeu uma digitação. Nenhuma mensagem foi enviada por engano.
- O evento da agenda foi conferido pelo título e horário: "⏳ Aguardando Pix – Treinamento – bryan", 28/11 08:30–09:30, depois 09:30–10:30, removido, e por fim 08:00–09:00. Sem captura de tela da agenda, para respeitar o limite de evidências.
- A reserva do passo 7 expirou às 18:17:57, 22 s depois do prazo. A IA enviou um único aviso ("O prazo do Pix venceu e a reserva de Treinamento para sábado, 28/11 às 08:00 foi cancelada.") e a oferta de 3 horários. O evento saiu da agenda e a conversa ficou em `AI_ACTIVE`. O caminho de expiração funciona.
