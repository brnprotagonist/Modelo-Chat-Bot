# Pesquisa — Pós-orçamento e painel mínimo do ADM

Data: 22/08/2026
Status: **PESQUISA / PROPOSTA — não é decisão final de produto**

## Objetivo

Definir a menor arquitetura que permita ao bot concluir vendas depois de um orçamento aprovado e ao proprietário controlar exceções sem transformar o MVP em CRM, ERP, checkout ou agenda próprios.

A pesquisa prioriza recursos nativos do WhatsApp e serviços externos de pagamento quando aplicável.

---

## 1. Conclusão principal

O esqueleto precisa de duas peças simples:

1. **Close Engine** — conduz a oportunidade do orçamento aprovado até um resultado comercial claro.
2. **Action Center** — painel mínimo orientado a pendências e exceções humanas.

O sistema não deve tentar construir, no primeiro MVP, um CRM completo, gateway de pagamentos, calendário ou ERP.

---

# PÓS-ORÇAMENTO

## 2. O que acontece depois que o ADM aprova um orçamento

Fluxo recomendado:

```text
Orçamento aprovado
      ↓
IA apresenta valor + condições aprovadas
      ↓
Cliente pergunta/objeta?
  SIM → AICRA → volta ao fechamento
  NÃO
      ↓
IA pede decisão explícita
      ↓
Cliente aceita?
  NÃO → motivo de perda/indecisão
  SIM
      ↓
Close Policy do Playbook
      ↓
próximo passo autorizado
      ↓
conclusão / pagamento / agenda / humano
```

O bot continua vendendo depois do valor. Aprovar orçamento não significa fazer handoff automático.

---

## 3. Três modos de conclusão comercial

### 3.1 `HUMAN_FINALIZE`

O cliente aceita o orçamento e a IA coleta/confirma os últimos dados necessários. Depois, cria uma pendência para o ADM concluir o que ainda é manual.

Exemplos:

- confirmar data de retirada;
- combinar logística especial;
- validar sinal recebido manualmente;
- fechar detalhe operacional fora do Playbook.

**Recomendação:** deve existir porque cobre qualquer empresa sem exigir integração adicional.

### 3.2 `PAYMENT_LINK`

Quando a empresa usa um provedor integrado, o sistema gera ou recupera um checkout hospedado e envia o link ao cliente.

O bot nunca coleta dados de cartão no WhatsApp e nunca considera screenshot/comprovante como confirmação automática.

Pagamento só muda para `PAID` quando:

- webhook autenticado do provedor confirma; ou
- ADM autorizado confirma manualmente em um fluxo sem integração.

Mercado Pago Checkout Pro é um exemplo adequado no Brasil: o cliente paga no ambiente do Mercado Pago, com Pix, cartão e outros meios, e o backend pode receber atualizações por Webhooks com assinatura secreta.

Fontes:

- https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/overview
- https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/notifications

### 3.3 `STRUCTURED_COMPLETION`

Quando o próximo passo exige coleta estruturada repetitiva, usar recurso nativo do WhatsApp antes de criar uma página própria.

WhatsApp Flows suporta interações estruturadas e possui categorias como `APPOINTMENT_BOOKING`, `LEAD_GENERATION`, `CONTACT_US` e `CUSTOMER_SUPPORT`.

Fonte:

- https://www.postman.com/meta/whatsapp-business-platform/overview
- https://www.postman.com/meta/whatsapp-business-platform/request/ze1wmk6/get-flow

Exemplos futuros:

- escolher data disponível;
- confirmar endereço;
- selecionar opção de entrega;
- preencher dados finais de reserva.

**Ponytail:** não implementar WhatsApp Flow no piloto se uma conversa simples resolve o caso da empresa. O esqueleto deve prever o modo, mas a implementação só entra quando houver um caso real repetitivo.

---

## 4. Estado pós-orçamento

Não criar um funil enorme. Estados suficientes para o MVP:

```text
QUOTE_APPROVED
QUOTE_PRESENTED
CUSTOMER_ACCEPTED
AWAITING_COMPLETION
WON
LOST
```

O estado operacional específico de pagamento/agendamento pode ficar separado da oportunidade, evitando misturar negócio com integração.

Exemplo:

```text
Opportunity = CUSTOMER_ACCEPTED
Payment = PENDING
```

ou

```text
Opportunity = CUSTOMER_ACCEPTED
Completion = WAITING_HUMAN
```

A oportunidade vira `WON` quando a regra de conclusão daquela empresa for satisfeita.

---

## 5. O Playbook define quando uma venda conta como concluída

Empresas diferentes possuem critérios diferentes.

Exemplos:

```text
Tapeçaria:
cliente aceitou + sinal confirmado = WON

Hostel:
reserva confirmada = WON

Restaurante:
pedido confirmado = WON

Serviço simples:
cliente aceitou e agendou = WON
```

Portanto, o Playbook precisa de uma seção `Close Policy` com:

- o que acontece após aceitação;
- quais dados faltam;
- se precisa pagamento/sinal;
- se precisa agendamento;
- quem confirma cada evento;
- qual condição marca a oportunidade como `WON`.

---

## 6. Pagamento: não construir gateway próprio

A recomendação é usar checkout hospedado por provedor quando o piloto exigir pagamento online.

Mercado Pago Checkout Pro oferece redirecionamento para ambiente do próprio Mercado Pago, aceita Pix e cartões, e envia notificações de criação/atualização de pagamentos por Webhooks. A documentação recomenda Webhooks em vez de IPN e permite validar origem com assinatura secreta.

Fontes:

- https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/overview
- https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/notifications

### Regra de segurança

O agente pode dizer:

```text
"Seu pagamento foi confirmado."
```

somente com estado confiável vindo do provedor ou ADM.

Uma imagem de comprovante pode ser armazenada/analisada, mas não muda o estado financeiro automaticamente.

---

## 7. WhatsApp Flows como ferramenta opcional

Meta documenta WhatsApp Flows como mecanismo para experiências estruturadas, incluindo agendamento e lead generation.

Fonte:

- https://www.postman.com/meta/whatsapp-business-platform/overview

Recomendação:

- chat natural para conversa e venda;
- botões para decisões curtas;
- Flow somente quando houver formulário repetitivo com vários campos.

Isso preserva o Friction Killer sem transformar toda conversa em formulário.

---

## 8. Mensagens pós-orçamento fora da janela ativa

A Meta mantém uma customer service window de 24 horas após mensagem do consumidor; templates aprovados são o mecanismo de mensagens iniciadas pela empresa quando necessário fora do fluxo livre.

Fontes:

- https://www.postman.com/postman/brewing-postman-flows/request/6iislpx/step-6-receive-a-message-from-consumer-app
- https://www.postman.com/meta/whatsapp-business-platform/request/o65u5m5/send-message-template-text

O Close Engine e a reativação manual precisam consultar esse estado antes de tentar enviar mensagem.

---

# PAINEL DO ADM

## 9. Princípio: Action Center, não CRM completo

O proprietário não precisa aprender um CRM para usar o chatbot.

O painel deve responder três perguntas:

```text
1. O que precisa da minha ação agora?
2. Quais vendas estão mais perto de fechar?
3. Onde a IA precisa de correção ou informação?
```

Ferramentas maduras de CRM como HubSpot usam pipelines em board view para visualizar negócios por estágio e expor propriedades/ações relevantes nos cards. Isso valida o padrão visual, mas não significa que precisamos copiar um CRM inteiro.

Fontes:

- https://knowledge.hubspot.com/records/use-the-updated-board-view
- https://knowledge.hubspot.com/object-settings/set-up-and-customize-pipelines

---

## 10. Estrutura mínima recomendada

### 10.1 `Hoje` / Action Center

Tela inicial com somente pendências acionáveis:

```text
Orçamentos aguardando valor        4
Conversas aguardando humano        2
Leads quentes sem próximo passo    3
Falhas de envio/IA                 1
```

Cada item abre diretamente o trabalho necessário.

Evitar dashboard com dez gráficos sem ação associada.

### 10.2 Conversas

Uma inbox própria com:

- lista de conversas;
- filtros por temperatura, estado e necessidade de humano;
- conversa completa;
- resumo comercial vivo;
- oportunidade atual;
- temperatura + motivo;
- Next Best Action;
- estado IA/HUMANO;
- botão `Assumir conversa` / `Devolver para IA`;
- campo de resposta humana;
- histórico de ações/auditoria relevante.

Sistemas de atendimento como Intercom tratam assignment/assignee como conceito central de conversas, reforçando a necessidade de ownership explícito no nosso handoff.

Fonte:

- https://developers.intercom.com/docs/references/2.5/rest-api/conversations/assign-a-conversation

### 10.3 Oportunidades

Board simples, não CRM completo.

Colunas recomendadas:

```text
Em conversa
Qualificando
Orçamento pendente
Orçamento enviado
Aguardando decisão
Fechado
Perdido
```

O estágio é contexto visual. A IA continua adaptativa e não força o cliente por essas etapas.

Card mínimo:

- contato;
- interesse;
- temperatura;
- último valor, se houver;
- última atividade;
- pendência atual.

HubSpot usa cards por estágio e permite expor poucas propriedades relevantes, um padrão adequado para priorização visual.

Fonte:

- https://knowledge.hubspot.com/object-settings/select-properties-to-show-on-records-in-board-view

### 10.4 Aprovações

Não criar um módulo separado enorme. Aprovação de orçamento deve aparecer:

- no Action Center;
- dentro da conversa;
- dentro da oportunidade.

A ação é simples:

```text
Valor
Condições
Validade, se aplicável
[Enviar e deixar IA continuar]
[Assumir conversa]
```

### 10.5 Reativação manual

Tela/ação para:

- escolher critério;
- mostrar audiência elegível;
- mostrar excluídos;
- gerar mensagem contextual;
- indicar se template será necessário;
- mostrar quantidade/custo potencial quando disponível;
- confirmar envio.

Nunca disparar em um clique sem prévia.

### 10.6 Configuração

No MVP, somente o necessário:

- usuários/ADMs;
- estado da integração WhatsApp;
- Playbook publicado/versão;
- fontes de conhecimento aprovadas;
- templates de WhatsApp disponíveis;
- política básica de retenção;
- integrações ativas, quando existirem.

Não construir um editor visual sofisticado de prompt/automação no primeiro MVP.

---

## 11. O que não deve entrar no painel inicial

- CRM genérico com campos arbitrários;
- automação visual estilo n8n;
- construtor de funis;
- relatórios BI complexos;
- sistema financeiro/contábil;
- agenda própria se já existir sistema de agenda;
- checkout próprio;
- editor de prompt exposto ao cliente;
- marketplace de integrações;
- múltiplos dashboards por perfil antes de necessidade real.

---

## 12. Métricas mínimas dentro do painel

Mostrar poucos números que ajudam a decisão:

```text
Conversas iniciadas
Oportunidades criadas
Orçamentos enviados
Vendas ganhas
Taxa orçamento → venda
Tempo mediano até orçamento pronto
Handoffs humanos
Principais motivos de perda
```

Também registrar internamente qualidade e custo, mesmo que nem tudo apareça ao dono:

- knowledge gaps;
- falhas;
- latência;
- custo de IA/mensagens;
- promessas não autorizadas nos evals;
- retries;
- uso de mídia.

---

## 13. Métrica principal do piloto

A melhor métrica comercial para o primeiro piloto é:

```text
QUOTE_TO_WIN_RATE
= oportunidades ganhas / orçamentos apresentados
```

Ela mede justamente a capacidade do vendedor de transformar proposta em venda.

Métricas secundárias:

- `CONVERSATION_TO_QUOTE_RATE`;
- `MEDIAN_TIME_TO_QUOTE_READY`;
- `HUMAN_TOUCHES_PER_OPPORTUNITY`;
- `LOST_REASON_DISTRIBUTION`;
- `COST_PER_WON_OPPORTUNITY`.

Não prometer causalidade de "a IA aumentou X%" sem baseline comparável. Primeiro estabelecer o baseline do negócio e acompanhar a evolução.

---

## 14. Três abordagens de produto

### A. Painel operacional + fechamento manual

Bot vende até cliente aceitar. Tudo depois vai para humano. Painel possui inbox e aprovações.

**Prós:** menor escopo.

**Contras:** deixa muito trabalho manual e limita o valor do produto em empresas que podem automatizar pagamento/agendamento.

### B. Close Engine + Action Center — RECOMENDADA

Bot continua vendendo após orçamento, registra aceitação e executa apenas o próximo passo permitido pelo Playbook. Pagamentos e agenda usam serviços externos/nativos quando o caso exigir. Painel mostra pendências, conversas, oportunidades e reativação.

**Prós:** cobre o ciclo comercial quase inteiro sem construir ERP/CRM.

**Contras:** exige modelar estado de conclusão e integrações pontuais por necessidade real.

### C. Sales OS completo

Checkout próprio, agenda, CRM avançado, automações, relatórios, estoque/pedidos e integrações genéricas desde o início.

**Não recomendado.** É grande demais para o piloto e duplicaria produtos maduros.

---

## 15. Recomendação final

Adotar **B — Close Engine + Action Center**.

Regra de produto:

> **O bot deve levar a venda até o último passo que consegue executar com segurança. O painel existe para as exceções e decisões humanas, não para reproduzir todo o trabalho que a IA já consegue fazer.**

### Ordem sugerida de definição

```text
1. Close Policy genérica do esqueleto
2. estados de oportunidade pós-orçamento
3. Action Center e Inbox
4. board de oportunidades
5. métricas do piloto
6. só depois decidir integrações de pagamento/agendamento exigidas pelo primeiro Playbook real
```

Para a Robinson & Robinson, não escolher pagamento/agendamento antes das respostas do proprietário. O esqueleto fica preparado para `HUMAN_FINALIZE`, `PAYMENT_LINK` e conclusão estruturada; o Playbook define qual caminho a empresa realmente usa.


## 16. Direção preferida para pagamento no primeiro MVP — aguardando aprovação final

Preferência definida durante o design:

- **Pix** deve ser o meio padrão quando a empresa contratante trabalhar com ele;
- **cartão de crédito, boleto ou outros meios** seguem para o ADM concluir a cobrança;
- no primeiro MVP, o bot pode informar chave Pix/valor/sinal somente quando esses dados estiverem aprovados no Playbook;
- uma mensagem "paguei" ou imagem de comprovante **não confirma pagamento automaticamente**;
- sem integração bancária/PSP, o bot cria uma pendência para um ADM autorizado validar o recebimento;
- após validação do ADM, o estado de pagamento pode mudar para confirmado e o Close Engine continua;
- confirmação automática via webhook de provedor pode ser adicionada depois se um cliente real justificar a integração.

Fluxo recomendado:

```text
cliente aceita orçamento
→ Playbook exige Pix/sinal?
   SIM
   → bot informa valor + chave Pix aprovados
   → cliente informa pagamento / envia comprovante
   → PAYMENT_PENDING_VERIFICATION
   → ADM verifica recebimento
   → [Confirmar pagamento]
   → PAYMENT_CONFIRMED
   → Close Policy continua

   NÃO / cartão / outro meio
   → HANDOFF_PAYMENT
   → ADM assume a cobrança
```

Essa direção evita construir gateway próprio e mantém o agente útil no meio de pagamento mais comum esperado para os primeiros clientes.


## 17. Fluxo refinado de cobrança Pix com comprovante — proposta aguardando aprovação

Nova direção sugerida para o primeiro MVP:

1. o cliente aceita o orçamento;
2. quando o Playbook permitir Pix, o bot faz a cobrança informando valor/sinal e instrução Pix aprovada;
3. o bot pede que o cliente envie o comprovante após o pagamento;
4. qualquer comprovante recebido cria uma **Solicitação de Verificação de Pagamento** ligada à oportunidade e ao orçamento;
5. o comprovante é encaminhado ao ADM junto com o resumo necessário para conferência;
6. somente o ADM autorizado confirma que o valor entrou;
7. após confirmação, o Close Engine continua;
8. cartão de crédito, boleto ou outro meio segue para `HANDOFF_PAYMENT` e o ADM conduz a cobrança.

### Informação enviada ao cliente

O bot deve usar somente dados aprovados no Playbook, por exemplo:

```text
Valor a pagar: R$ 500,00
Forma: Pix
Chave: [chave aprovada]
Recebedor: [nome aprovado]

Depois do pagamento, me envie o comprovante por aqui para eu encaminhar para conferência.
```

Quando a empresa possuir Pix Copia e Cola ou QR Code aprovado, o sistema pode preferi-lo por reduzir erro de digitação. O Banco Central documenta o Pix Cobrança com QR Code e Pix Copia e Cola como formas próprias para cobrança.

Fonte:
- https://www.bcb.gov.br/meubc/faqs/s/pix

### Solicitação de Verificação de Pagamento

O ADM não recebe apenas uma imagem solta. O sistema gera um objeto rastreável:

```text
PaymentVerificationRequest
- tenant_id
- verification_id
- opportunity_id
- quote_id
- customer_id
- customer_name
- customer_phone
- expected_amount
- payment_purpose
- quote_summary
- receipt_media_id
- receipt_received_at
- status
- verified_by
- verified_at
- rejection_reason
```

Status iniciais:

```text
PENDING_VERIFICATION
CONFIRMED
AMOUNT_MISMATCH
NOT_FOUND
REJECTED
CANCELLED
```

### Resumo enviado ao ADM

Exemplo:

```text
NOVO COMPROVANTE PARA CONFERÊNCIA

Cliente: João da Silva
WhatsApp: +55 ...
Orçamento: #Q-1042
Pedido: reforma de sofá 3 lugares
Valor esperado: R$ 500,00 de sinal
Valor total do orçamento: R$ 1.000,00

[comprovante anexado]

[CONFIRMAR PAGAMENTO]
[VALOR DIVERGENTE]
[NÃO LOCALIZADO]
[ASSUMIR CONVERSA]
```

O resumo deve conter somente o necessário para validar aquele pagamento, sem expor dados pessoais irrelevantes.

### Resposta imediata ao cliente

Ao receber o comprovante, o bot não diz "pagamento confirmado". Ele responde algo como:

```text
Recebi o comprovante. Vou encaminhar para conferência e seguimos assim que o recebimento for validado.
```

Estado:

```text
PAYMENT_PENDING_VERIFICATION
```

O Banco Central alerta que comprovantes apresentados por terceiros podem inclusive ser falsos e orienta verificar o crédito no extrato antes de agir com base no comprovante.

Fonte:
- https://www.bcb.gov.br/meubc/faqs/s/golpes

### Após ação do ADM

#### `CONFIRMED`

```text
PAYMENT_CONFIRMED
→ bot comunica confirmação
→ Close Policy continua
```

#### `AMOUNT_MISMATCH`

O ADM informa o motivo/valor identificado. O bot pede ajuste ao cliente usando somente a informação aprovada pelo ADM.

#### `NOT_FOUND`

O bot informa que o pagamento ainda não foi localizado e pode solicitar nova conferência/comprovante conforme orientação do ADM.

#### `ASSUMIR CONVERSA`

Estado muda para `HUMAN_ACTIVE` e a IA fica silenciosa.

### Idempotência

O mesmo comprovante/mensagem do WhatsApp não pode criar múltiplas solicitações de verificação por retry de webhook. A correlação deve usar IDs externos da mensagem/mídia e regras de idempotência já definidas no esqueleto.

### Evolução futura

Se um cliente real justificar integração bancária ou com PSP, o estado `CONFIRMED` poderá vir de webhook confiável em vez de confirmação manual. O restante do fluxo permanece igual.
