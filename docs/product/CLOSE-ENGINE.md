# Close Engine

Status: **DESIGN GLOBAL DO MVP APROVADO EM 22/08/2026**

## Objetivo

Conduzir o contato depois que ele aceita um orçamento, levando a venda até *Comprou* e entregando ao ADM somente decisões ou verificações humanas realmente necessárias.

## Regra geral

A aprovação do orçamento não encerra o trabalho da IA. O bot continua a venda, trata objeções, confirma aceitação e executa o próximo passo permitido pelo Playbook.

A Etapa do contato acompanha esse trabalho: *Orçamento enviado* → *Aguardando pagamento* → *Comprovante enviado* → *Comprou*.

Nenhuma Etapa silencia a IA. O silêncio da IA vem de uma pessoa no controle da conversa (janela de 15 minutos após ação humana ou Assumir conversa explícito), nunca da Etapa nem de uma pendência aberta.

## Fluxo Pix — DECIDIDO PARA O MVP

Quando o Playbook da empresa permitir cobrança por Pix:

```text
cliente aceita orçamento
→ bot identifica valor/sinal aprovado
→ bot envia cobrança Pix aprovada
→ bot pede comprovante
→ cliente envia comprovante
→ prazo da reserva pausa e o horário fica garantido até a decisão do dono
→ PAYMENT_PENDING_VERIFICATION
→ cria Solicitação de Verificação de Pagamento
→ Etapa = Comprovante enviado e o dono é notificado
→ ADM confirma pagamento ou marca pagamento não identificado
→ quando confirmado: PAYMENT_CONFIRMED
→ Etapa = Comprou
```

### O que o bot pode enviar

Somente dados aprovados pelas fontes do tenant:

- valor total ou valor do sinal conforme Playbook/orçamento aprovado;
- chave Pix padrão ativa em `Configurações > Pagamento`;
- nome do recebedor cadastrado junto da chave;
- instrução para enviar o comprovante.

O Playbook decide se/quando Pix é permitido e qual condição pode ser cobrada. `Configurações > Pagamento` é a fonte dos dados PIX atuais, permitindo trocar a chave sem republicar o Playbook. O bot nunca inventa chave Pix, valor, favorecido ou condição de pagamento.

A IA pode repetir o valor de um orçamento enviado pelo painel. Depois da coexistência, ela também pode repetir um preço que o dono escreveu no app naquela conversa. Ela nunca cria um valor novo.

### Comprovante não é confirmação

Receber uma mensagem `paguei` ou uma imagem de comprovante nunca altera a Etapa para *Comprou*.

Ao receber o comprovante de uma reserva da agenda, o bot responde sempre com o texto fixo:

```text
Recebi seu comprovante! Seu horário está garantido. Assim que o Pix cair, te mando a confirmação final.
```

O comprovante **pausa o prazo da reserva provisória** (`hold_paused_at`): o horário continua bloqueado e não expira até a decisão do dono. A Etapa permanece:

`Comprovante enviado`

até uma fonte autorizada confirmar o recebimento. Nenhum texto deste fluxo pede para o cliente falar com a equipe.

### Solicitação de Verificação de Pagamento

Cada comprovante gera uma solicitação rastreável ligada ao tenant, contato e orçamento.

Campos conceituais mínimos:

```text
PaymentVerificationRequest
- tenant_id
- verification_id
- contact_id
- quote_id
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

- `PENDING_VERIFICATION`;
- `CONFIRMED`;
- `AMOUNT_MISMATCH`;
- `NOT_FOUND`;
- `REJECTED`;
- `CANCELLED`.

### Resumo para o ADM

O ADM deve receber contexto suficiente para conferir sem procurar manualmente a origem do pagamento:

```text
NOVO COMPROVANTE PARA CONFERÊNCIA

Cliente: João da Silva
WhatsApp: +55 ...
Orçamento: #Q-1042
Pedido: reforma de sofá 3 lugares
Valor esperado: R$ 500,00 de sinal
Valor total do orçamento: R$ 1.000,00

[comprovante]

[CONFIRMAR PAGAMENTO]
[PAGAMENTO NÃO IDENTIFICADO]
```

O resumo deve usar minimização de dados e não expor informação pessoal sem necessidade para a conferência.

### Ações do ADM

O ADM age pelos cards do CRM. O painel não envia mensagem livre.

A decisão de confirmação/rejeição de pagamento exige `APROVAR_PAGAMENTOS`, conforme `docs/product/ACCESS-CONTROL.md`.

#### Confirmar pagamento

```text
PAYMENT_CONFIRMED
→ registrar ADM e horário
→ Etapa = Comprou
→ pendência resolvida
→ bot envia: "Pagamento confirmado! <serviço> agendado para <dia> às <hora>. ✅"
```

#### Pagamento não identificado

O ADM informa o motivo, que fica registrado no contato, e o bot envia o texto fixo:

```text
Ainda não localizamos seu Pix de R$ <valor>. Pode conferir se foi para a chave <chave>? Se já enviou, me manda o comprovante de novo.
```

O valor sai do catálogo publicado e a chave do Pix padrão ativo em `Configurações > Pagamento`; o painel não edita esse texto. O envio resolve a pendência, leva o contato a *Aguardando pagamento* e devolve **30 minutos** ao prazo da reserva. Um novo comprovante pausa o prazo outra vez; sem novidade, a reserva expira e a IA oferece novos horários sem Handoff.

O bot só comunica a divergência usando informação fornecida/aprovada pelo ADM.

## Outros meios de pagamento — DECIDIDO PARA O MVP

Cartão de crédito, boleto ou qualquer meio que não esteja explicitamente automatizado pelo Playbook gera:

`HANDOFF_PAYMENT`

O ADM conduz a cobrança e a IA nunca decide nem promete valor, pagamento ou condição com pendência aberta, mas continua atendendo o resto da conversa. O primeiro MVP não cria gateway próprio nem coleta dados de cartão pelo WhatsApp.

## Idempotência

O mesmo comprovante ou mensagem externa não pode criar múltiplas verificações por retry de webhook. IDs externos da mensagem/mídia devem participar da idempotência.

## Evolução futura

Se um cliente real justificar integração bancária ou PSP, a confirmação `CONFIRMED` poderá vir de webhook confiável em vez do ADM. O restante do fluxo permanece igual.

Próximo passo registrado: a confirmação do Pix da venda por webhook confiável. A Stripe cobre a assinatura da Pulso, não a cobrança que a empresa faz ao cliente; o passo **Confirmar pagamento** continua manual e o comprovante sozinho continua sem confirmar.

## Etapa *Comprou* — DECIDIDO

Para o primeiro MVP, o contato chega a *Comprou* somente pelo botão **Confirmar pagamento** do card do CRM, com autorização no backend. Comprovante sozinho não basta.

No fluxo Pix aprovado:

```text
cliente aceita o orçamento
→ bot realiza a cobrança Pix
→ cliente envia comprovante
→ ADM confirma que o pagamento entrou
→ PAYMENT_CONFIRMED
→ Etapa = Comprou
→ contato passa a ser Cliente
→ ADM é notificado
→ pendência resolvida
```

Não é necessário aguardar retirada, entrega, envio de fotos/vídeos ou conclusão física do serviço para chegar a *Comprou*. Esses passos pertencem ao atendimento humano pós-venda.

Também não basta o cliente dizer que aceita. Sem confirmação autorizada do pagamento, o contato ainda não está em *Comprou*.

## Exemplo de venda concluída

*Comprou* significa que o contato cumpriu a condição comercial que a empresa definiu como venda concluída.

Exemplo para uma tapeçaria:

```text
cliente pede orçamento
→ IA coleta foto, medida e demais dados
→ ADM aprova R$ 1.000,00
→ IA apresenta o orçamento
→ Etapa = Orçamento enviado
→ cliente aceita
→ Etapa = Aguardando pagamento
→ IA cobra R$ 500,00 de sinal via Pix
→ cliente envia comprovante
→ Etapa = Comprovante enviado
→ ADM confirma que o Pix entrou
→ Etapa = Comprou
```

Nesse exemplo, a aceitação comercial ainda não é *Comprou*: o contato só chega lá quando a condição final definida pela empresa for cumprida.

A regra pode variar por Playbook. Exemplos:

- tapeçaria: sinal confirmado e próximo passo operacional garantido;
- hostel: reserva confirmada;
- restaurante: pedido confirmado;
- serviço agendado: data confirmada conforme regra da empresa.

O princípio é: *Comprou* representa uma venda realmente fechada, não apenas intenção forte de compra.

## Estado do Close Engine

O comportamento global necessário para o primeiro MVP está decidido:

- cobrança Pix quando autorizada pelo Playbook;
- solicitação e verificação humana do comprovante;
- outros meios de pagamento enviados ao ADM;
- `PAYMENT_CONFIRMED` como condição de *Comprou*;
- contato convertido para Cliente;
- notificação do ADM;
- pendência resolvida com o botão **Confirmar pagamento**.

O que varia entre empresas não é uma nova pendência do esqueleto. O Playbook especializa valor/sinal, formas aceitas e regras comerciais; a chave Pix/favorecido atuais ficam em `Configurações > Pagamento` e somente a chave padrão ativa entra no Context Pack.

## Pós-venda

Quando o pagamento exigido pela Close Policy for confirmado, o contato passa a ser Cliente.

Fluxo padrão:

```text
PAYMENT_CONFIRMED
→ Etapa = Comprou
→ contato recebe a relação de Cliente
→ exibição preferencial no painel: "Cliente — <nome>"
→ ADM recebe notificação com resumo da venda
→ o atendimento pós-venda acontece com uma pessoa
```

### Notificação ao ADM

Após confirmação do pagamento, o ADM recebe um resumo suficiente para continuar sem reler toda a conversa:

```text
NOVA VENDA CONFIRMADA

Cliente: João da Silva
WhatsApp: +55 ...
Orçamento: #Q-...
Serviço/pedido: ...
Valor total: R$ ...
Valor pago/sinal confirmado: R$ ...
Resumo comercial: ...
Pendências conhecidas: ...

[ABRIR CONVERSA]
```

A notificação deve aplicar minimização de dados e mostrar somente o necessário para continuidade do atendimento.

### Separação entre venda e pós-venda

O Close Engine termina sua responsabilidade quando:

```text
pagamento exigido confirmado
+ contato em Comprou
+ ADM notificado
+ pendência resolvida
```

A retirada, entrega, envio de fotos/vídeos, alinhamento final do serviço e dúvidas pós-venda passam a acontecer no atendimento humano e não são pré-condição para o contato continuar em *Comprou*.

O atendimento pós-venda não faz parte do escopo do vendedor virtual no primeiro MVP.

Se o mesmo contato voltar com outra necessidade, a IA atende de novo e move a Etapa a partir do novo contexto, sem reutilizar automaticamente preço ou escopo antigo.
