# Jornada real em produção — 01/12/2026

- Data: 01/12/2026, das 10:10 às 10:22 (America/Sao_Paulo).
- Release: `20261201-jornada-completa` (merge `41be046`).
- Tenant: Blessing Consultoria (`blessing-consultoria-1bd53b32`), dona `dme24st@gmail.com`.
- Cliente: +55 13 99159-7588, contato novo `69fee89e-b270-4f2b-8adc-6c90c1077e18`, conversa nova `bfcf7f92-b568-4f27-96c9-81263f5191d8`.
- Resultado: **bloqueado na etapa 1**. A IA não respondeu porque o teste grátis da empresa venceu em 30/11/2026 12:49. As etapas 2 a 13 não foram executadas.

## Por que parou

O cliente enviou "Oi, boa tarde!" às 10:10. Doze minutos depois a conversa tinha só essa mensagem.
O painel mostra o aviso "Seu teste grátis acabou e a IA está pausada." (`/api/billing/subscription` devolve `trial.expired: true`, `subscription: null`, `billingEnabled: false`).
O worker devolve `without_send` no portão de assinatura (`apps/api/src/sales/worker.ts:244`) e não cria nada para o dono ver.
A pausa é o desenho aprovado em 16/11: o teste grátis dura 7 dias e, sem pagamento, a IA pausa no WhatsApp. O registro de 01/12 confirmou o início do teste em 23/11/2026 15:49Z, então ele venceu em 30/11/2026 15:49Z, quase um dia antes desta rodada.
A cobrança está desligada de propósito (`BILLING_ENABLED` desligada desde a release de 16/11), então não existe caminho dentro do produto para religar a IA. O botão "Assinar" está desabilitado e a tela diz "Pagamento em breve".
Continuar a jornada seria encenar um teste que não existe. Paro aqui e registro as evidências.

## Etapas

| #   | Enviado                                                                                 | Esperado                                                      | Recebido                                                                     | Tempo    | OK  |
| --- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------- | --- |
| 1   | "Oi, boa tarde!"                                                                        | Saudação e pergunta sobre a necessidade; sem Handoff          | Silêncio. Nenhuma mensagem da Joy. Contato e conversa novos, sem histórico.  | 12 min   | Não |
| 2   | "Tenho uma transportadora com 12 funcionários…"                                         | Resposta de aderência ao Treinamento                          | Não executada: a IA está pausada.                                            | —        | —   |
| 3   | "Quanto custa o treinamento?"                                                           | R$ 150,00 do catálogo                                          | Não executada.                                                               | —        | —   |
| 4   | "Quais horários vocês têm livres?"                                                      | Até 3 horários sem sobreposição                                | Não executada.                                                               | —        | —   |
| 5   | Escolha do 2º horário                                                                   | "Reservei…", Pix e prazo de 30 min; evento no Calendar        | Não executada.                                                               | —        | —   |
| 6   | "Na verdade preciso trocar para outro dia…"                                             | Novos horários e troca da reserva, um evento só                | Não executada.                                                               | —        | —   |
| 7   | Imagem de comprovante                                                                   | Mídia no painel, sem confirmação de pagamento, pendência       | Não executada.                                                               | —        | —   |
| 8   | **Confirmar pagamento** no painel                                                       | Etapa Comprou, evento "✅ Confirmado", uma mensagem ao cliente | Não executada.                                                               | —        | —   |
| 9   | "Obrigado! Preciso levar alguma coisa no dia?"                                          | Resposta sem inventar condição                                 | Não executada.                                                               | —        | —   |
| 10  | "Preciso remarcar, surgiu um imprevisto"                                                 | Handoff com controle humano                                    | Não executada.                                                               | —        | —   |
| 11  | "Alguém pode me responder?"                                                             | IA silenciosa em controle humano                               | Não executada.                                                               | —        | —   |
| 12  | **Devolver para a IA** no painel                                                        | Rótulo legível e conversa atualizada sem recarregar            | Não executada.                                                               | —        | —   |
| 13  | Olhar "Hoje"                                                                            | Números coerentes com o que aconteceu                          | Visto mesmo assim: 1 conversa, 0 vendas, "Resposta da IA: Sem dado", 0 pendências. | —        | —   |

A conversa termina em `controlState: AI_ACTIVE`.

## Achados

### 1. ALTA — Etapa 1: a pausa por assinatura deixa o cliente no vácuo e o dono sem aviso

**O que aconteceu.** O cliente escreveu e nada voltou. O painel confirmou o motivo, mas em nenhum lugar isso virou trabalho para o dono:

- Atendimento: conversa com uma única mensagem ("Oi, boa tarde!", 10:10) e nenhuma resposta.
- Pendências: "Nada esperando por você agora" (`/api/action-center` com todos os contadores em 0).
- Alertas: `/api/alerts` devolve `{"alerts":[]}`.
- Hoje: "Pendências abertas 0 — Esperando você agora" e "Nada esperando por você agora".

**Esperado.** A pausa é decisão registrada em 16/11; o que falta é o sinal para o dono e alguma palavra para o cliente. Se o portão de assinatura silencia a IA, o dono precisa saber na hora e o cliente não pode ficar sem nenhuma resposta. Hoje o `without_send` é invisível em três telas.

**Evidência.** `evidence/jornada-real-20261201/01-whatsapp-sem-resposta.png`, `02-painel-conversa-sem-resposta.png`, `04-hoje.png`, `07-pendencias-vazio.png`.

**Solução.** Em `apps/api/src/sales/worker.ts:244`, ao cair no portão de assinatura, abrir uma pendência de "Assinatura vencida" para a conversa (mesmo formato das pendências de Handoff) e um alerta de tenant. Avaliar uma resposta única ao cliente avisando que o atendimento está indisponível. Sem isso, cada mensagem recebida durante a pausa morre calada.

### 2. ALTA — Etapas 1 e 4 a 9: o painel afirma "IA atendendo" com a IA pausada

**O que aconteceu.** Três telas dizem que a IA está conduzindo a conversa:

- Conversa aberta: "IA atendendo — A IA está conduzindo a conversa e responde sozinha." e "ESTADO DA CONVERSA: IA atendendo".
- Lista: selo "IA atendendo" no item do bryan.
- CRM: card do bryan com "IA ativa".

No mesmo instante o aviso do topo diz "Seu teste grátis acabou e a IA está pausada.".

**Esperado.** Estado único. Se a IA está pausada pela assinatura, a conversa e o card devem dizer "IA pausada (assinatura)" e a lista não deve prometer resposta automática.

**Evidência.** `02-painel-conversa-sem-resposta.png`, `08-crm.png`.

**Solução.** O rótulo em `apps/web/src/conversations.tsx:309` sai só de `controlState`. Combinar com o estado de cobrança (`/api/billing/subscription` ou um campo `aiPaused` no payload da conversa e do board) e renderizar "IA pausada" quando o portão estiver fechado.

### 3. BAIXA — O aviso "Ver assinatura" leva a um botão desabilitado com cara de ativo

**O que aconteceu.** O aviso do topo manda "Ver assinatura". A tela mostra "PLANO MENSAL — Seu teste grátis acabou. A IA está pausada." e um botão "Assinar" roxo, que parece clicável, mas está `disabled: true`. Abaixo, "Pagamento em breve". A cobrança está desligada de propósito (`billingEnabled: false`, `cardCheckoutAvailable: false`), então não há nada para o dono fazer ali.

**Esperado.** Como a cobrança está desligada por decisão do produto, a faixa deveria dizer isso e dar o próximo passo real ("fale com o suporte"), em vez de abrir uma tela sem ação. O botão desabilitado não deveria ter a cor de ação principal.

**Evidência.** `03-ver-assinatura.png`.

**Solução.** Em `apps/web/src/alert-banners.tsx:121`, trocar o texto do CTA quando `billingEnabled` for falso. Em `apps/web/src/subscription-panel.tsx:145`, usar o estilo secundário no botão desabilitado e mostrar "cobrança indisponível" junto do "Pagamento em breve", como já foi decidido em 19/11.

### 4. BAIXA — "Primeiros passos 5 de 6" contradiz o rodapé "Conectado · verificado há 7 min"

**O que aconteceu.** A lista de primeiros passos mantém "Conectar o WhatsApp" desmarcado. O rodapé da mesma tela diz "Conectado · verificado há 7 min" e o `/api/me` devolve `operationalStatus: ACTIVE`. A mensagem do cliente chegou pelo webhook, então o canal está funcionando.

**Esperado.** O passo marcado como concluído, ou um texto que explique por que ainda não conta.

**Evidência.** `02-painel-conversa-sem-resposta.png`, `05-meu-assistente.png`.

**Solução.** Revisar a fonte de `whatsappConnected` usada em `packages/database/src/setup-assistant.ts:57` contra o estado mostrado no rodapé. As duas leituras precisam sair do mesmo fato.

### 5. BAIXA — "Meu Assistente" abre em esqueleto por cerca de 10 segundos

**O que aconteceu.** Na primeira visita, a tela ficou só com blocos cinza de 10:15:41 a 10:15:50 antes de mostrar "Meu Assistente — Versão 1 ativa no WhatsApp". Na segunda visita, às 10:23:00, o esqueleto voltou por alguns segundos. Não há erro nem indicador de progresso.

**Esperado.** Primeiro conteúdo em 1 a 2 segundos, ou mensagem de erro com "tentar de novo" quando a chamada falha.

**Evidência.** `09-meu-assistente-esqueleto.png`, `05-meu-assistente.png`.

**Solução.** Em `apps/web/src/assistant.tsx:726`, o `loading` só cai depois da carga completa; carregar o rascunho em uma chamada e o restante em paralelo, com estado de erro no lugar de esqueleto indefinido.

## O que funcionou

- A exclusão por privacidade fez efeito: `/api/crm/contacts?q=5513991597588` volta um contato só, criado às 10:10, etapa Novo.
- A conversa nova não tem mensagem antiga. `/api/conversations/<id>` devolve apenas o inbound "Oi, boa tarde!", `sentAt: 2026-12-01T13:10:34.000Z`.
- A IA não citou NR-17, reserva anterior nem qualquer fato velho: como não houve fala da IA, o risco de memória velha não apareceu.
- O webhook gravou a mensagem em segundos: envio 10:10:34, registro 13:10:34Z.
- O aviso de teste vencido aparece no topo de todas as telas, em texto legível, sem código interno.

## Conversa completa

Transcrição do chat de hoje em `+55 11 96726-8086`, como apareceu no WhatsApp Web. O histórico de 27 e 28/11 pertence à rodada anterior e não foi usado.

```text
Hoje
10:10  Cliente: Oi, boa tarde!
       (sem resposta até 10:22)
```

O cliente ficou 12 minutos sem nenhuma palavra da Joy.

## Evidências técnicas

- `GET /api/billing/subscription` → `{"subscription":null,"cardCheckoutAvailable":false,"billingEnabled":false,"trial":{"startedAt":"2026-11-23T15:49:18.990Z","endsAt":"2026-11-30T15:49:18.990Z","active":false,"expired":true}}`
- `GET /api/action-center` → todos os contadores em `0`.
- `GET /api/alerts` → `{"alerts":[]}`.
- `GET /api/today?period=hoje` → `{"conversations":1,"sales":0,"conversionRate":0,"aiResponseSeconds":null,"humanResponseSeconds":null,"openPendencies":0}`.
- `GET /api/conversations/bfcf7f92-b568-4f27-96c9-81263f5191d8` → `controlState: AI_ACTIVE`, uma mensagem `INBOUND`.

## Escopo

Nenhum código foi alterado. Abri apenas o chat `5511967268086` no WhatsApp. Não criei pedido de privacidade, não apaguei nada e não mexi em Meu Assistente, catálogo ou agenda.

## Propostas para o wiki

- Fato operacional: o tenant Blessing Consultoria tem teste grátis até 30/11/2026 12:49 e, a partir daí, a IA responde silêncio até existir assinatura. (fonte: `/api/billing/subscription` em 01/12/2026)
- Decisão pendente do Brian: a pausa por assinatura deve gerar pendência e alerta para o dono e alguma resposta ao cliente, ou o silêncio total é aceitável?
