# Close Engine

Status: **DESIGN GLOBAL DO MVP APROVADO EM 22/08/2026**

## Objetivo

Conduzir a oportunidade depois que o cliente aceita um orçamento, levando a venda até o último passo que o bot consegue executar com segurança e entregando ao ADM somente decisões ou verificações humanas realmente necessárias.

## Regra geral

A aprovação do orçamento não encerra o trabalho da IA. O bot continua a venda, trata objeções, confirma aceitação e executa o próximo passo permitido pelo Playbook.

## Fluxo Pix — DECIDIDO PARA O MVP

Quando o Playbook da empresa permitir cobrança por Pix:

```text
cliente aceita orçamento
→ bot identifica valor/sinal aprovado
→ bot envia cobrança Pix aprovada
→ bot pede comprovante
→ cliente envia comprovante
→ PAYMENT_PENDING_VERIFICATION
→ cria Solicitação de Verificação de Pagamento
→ ADM recebe comprovante + resumo do cliente/pedido/orçamento
→ ADM confirma, aponta divergência, informa não localizado ou assume conversa
→ quando confirmado: PAYMENT_CONFIRMED
→ Close Policy continua
```

### O que o bot pode enviar

Somente dados aprovados no Playbook, como:

- valor total ou valor do sinal;
- chave Pix, Pix Copia e Cola ou QR Code autorizado;
- nome do recebedor;
- instrução para enviar o comprovante.

O bot nunca inventa chave Pix, valor, favorecido ou condição de pagamento.

### Comprovante não é confirmação

Receber uma mensagem `paguei` ou uma imagem de comprovante nunca altera o estado diretamente para pago.

Ao receber o comprovante, o bot responde de forma equivalente a:

```text
Recebi o comprovante. Vou encaminhar para conferência e seguimos assim que o recebimento for validado.
```

O estado permanece:

`PAYMENT_PENDING_VERIFICATION`

até uma fonte autorizada confirmar o recebimento.

### Solicitação de Verificação de Pagamento

Cada comprovante gera uma solicitação rastreável ligada ao tenant, contato, oportunidade e orçamento.

Campos conceituais mínimos:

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
[VALOR DIVERGENTE]
[NÃO LOCALIZADO]
[ASSUMIR CONVERSA]
```

O resumo deve usar minimização de dados e não expor informação pessoal sem necessidade para a conferência.

### Ações do ADM

#### Confirmar pagamento

```text
PAYMENT_CONFIRMED
→ registrar ADM e horário
→ bot comunica confirmação quando apropriado
→ Close Policy continua
```

#### Valor divergente

O ADM informa o valor ou motivo validado. O bot só comunica a divergência usando informação fornecida/aprovada pelo ADM.

#### Não localizado

O bot informa que o recebimento ainda não foi localizado e segue a orientação aprovada pelo ADM.

#### Assumir conversa

A conversa muda para `HUMAN_ACTIVE` e a IA fica silenciosa.

## Outros meios de pagamento — DECIDIDO PARA O MVP

Cartão de crédito, boleto ou qualquer meio que não esteja explicitamente automatizado pelo Playbook gera:

`HANDOFF_PAYMENT`

O ADM assume a cobrança. O primeiro MVP não cria gateway próprio nem coleta dados de cartão pelo WhatsApp.

## Idempotência

O mesmo comprovante ou mensagem externa não pode criar múltiplas verificações por retry de webhook. IDs externos da mensagem/mídia devem participar da idempotência.

## Evolução futura

Se um cliente real justificar integração bancária ou PSP, a confirmação `CONFIRMED` poderá vir de webhook confiável em vez do ADM. O restante do fluxo permanece igual.



## Critério oficial de `WON` — DECIDIDO

Para o primeiro MVP, a oportunidade passa oficialmente para `WON` quando a condição de pagamento exigida pela Close Policy for confirmada por uma fonte autorizada.

No fluxo Pix aprovado:

```text
cliente aceita o orçamento
→ bot realiza a cobrança Pix
→ cliente envia comprovante
→ ADM confirma que o pagamento entrou
→ PAYMENT_CONFIRMED
→ oportunidade = WON
→ contato = CLIENTE
→ ADM é notificado
→ conversa = HUMAN_ACTIVE
→ IA encerra sua atuação naquela oportunidade
```

Não é necessário aguardar retirada, entrega, envio de fotos/vídeos ou conclusão física do serviço para marcar `WON`. Esses passos pertencem ao atendimento humano pós-venda.

Também não basta o cliente dizer que aceita ou enviar comprovante. Sem confirmação autorizada do pagamento, a oportunidade ainda não é `WON`.

## Exemplo de oportunidade `WON`

`WON` significa que a oportunidade cumpriu a regra comercial que a empresa definiu como venda concluída.

Exemplo para uma tapeçaria:

```text
cliente pede orçamento
→ IA coleta foto, medida e demais dados
→ ADM aprova R$ 1.000,00
→ IA apresenta o orçamento
→ cliente aceita
→ IA cobra R$ 500,00 de sinal via Pix
→ cliente envia comprovante
→ ADM confirma que o Pix entrou
→ retirada do sofá é combinada/confirmada
→ oportunidade = WON
```

Nesse exemplo, `CUSTOMER_ACCEPTED` ainda não é `WON`: o cliente aceitou comercialmente, mas a venda só passa a `WON` quando a condição final definida pela empresa for cumprida.

A regra pode variar por Playbook. Exemplos:

- tapeçaria: sinal confirmado e próximo passo operacional garantido;
- hostel: reserva confirmada;
- restaurante: pedido confirmado;
- serviço agendado: data confirmada conforme regra da empresa.

O princípio é: `WON` representa uma venda realmente fechada, não apenas intenção forte de compra.

## Estado do Close Engine

O comportamento global necessário para o primeiro MVP está decidido:

- cobrança Pix quando autorizada pelo Playbook;
- solicitação e verificação humana do comprovante;
- outros meios de pagamento enviados ao ADM;
- `PAYMENT_CONFIRMED` como condição de `WON`;
- contato convertido para `CLIENTE`;
- notificação do ADM;
- handoff definitivo para `HUMAN_ACTIVE` após a venda.

O que varia entre empresas não é uma nova pendência do esqueleto. O Playbook apenas especializa dados como chave Pix, valor/sinal, formas aceitas e regras comerciais próprias da empresa.


## Pós-pagamento: transição definitiva para atendimento humano — DECIDIDO

Quando o pagamento exigido pela Close Policy for confirmado por fonte autorizada, a oportunidade passa a ser considerada venda concluída para o primeiro MVP.

Fluxo padrão:

```text
PAYMENT_CONFIRMED
→ oportunidade = WON
→ contato recebe status comercial CLIENTE
→ exibição preferencial no painel: "Cliente — <nome>"
→ ADM recebe notificação com resumo da venda
→ Pulso confirma o pagamento ao cliente e informa que uma pessoa da equipe continuará o atendimento
→ conversa = HUMAN_ACTIVE
→ IA é silenciada
→ ADM continua o atendimento pós-venda diretamente com o cliente
```

### Regra de `WON`

No primeiro MVP, quando houver cobrança Pix como condição final de fechamento, `PAYMENT_CONFIRMED` é suficiente para marcar a oportunidade como `WON`.

A retirada, entrega, envio de fotos/vídeos, alinhamento final do serviço e dúvidas pós-venda passam a acontecer no atendimento humano e não são pré-condição para a oportunidade continuar classificada como venda ganha.

### Status do contato

A classificação comercial do contato muda de lead para cliente.

Conceitualmente:

```text
contact_relationship = CUSTOMER
```

No painel, a exibição pode usar:

```text
Cliente — João da Silva
```

A temperatura `frio/morno/quente` continua pertencendo à oportunidade enquanto ela está em processo comercial. Após `WON`, a relação principal daquele contato passa a ser `CLIENTE` para aquela empresa.

Isso não impede que o mesmo contato crie uma nova oportunidade futura, que poderá novamente ter temperatura própria.

### Notificação ao ADM

Após confirmação do pagamento, o ADM recebe um resumo suficiente para assumir sem reler toda a conversa:

```text
NOVA VENDA CONFIRMADA

Cliente: João da Silva
WhatsApp: +55 ...
Oportunidade: #OP-...
Orçamento: #Q-...
Serviço/pedido: ...
Valor total: R$ ...
Valor pago/sinal confirmado: R$ ...
Resumo comercial: ...
Pendências conhecidas: ...

[ABRIR CONVERSA]
```

A notificação deve aplicar minimização de dados e mostrar somente o necessário para continuidade do atendimento.

### Handoff definitivo pós-pagamento

Após a confirmação, a Pulso envia uma única mensagem final curta ao cliente. Ela deve confirmar que o pagamento foi reconhecido e avisar claramente que uma pessoa da equipe continuará o atendimento a partir dali. Só depois dessa mensagem a conversa entra em controle humano definitivo para aquela oportunidade.

Exemplo de intenção, adaptado ao tom do Playbook:

> Pagamento confirmado. Obrigado! A partir daqui uma pessoa da nossa equipe continua com você para combinar os próximos detalhes.

Então:

- `conversation_state = HUMAN_ACTIVE`;
- a IA não responde mensagens do cliente;
- a IA não envia follow-up;
- a IA não tenta coletar mais dados;
- a IA não envia fotos, vídeos ou orientações pós-venda;
- o ADM conduz dúvidas, detalhes finais, retirada, entrega, fotos, vídeos e demais interações do serviço.

No primeiro MVP, esse handoff é considerado **definitivo para aquela oportunidade fechada**. Não existe retorno automático da conversa para a IA após pagamento.

Se o mesmo contato iniciar uma nova necessidade comercial no futuro, o sistema cria ou identifica uma nova oportunidade e pode reativar atendimento pela IA conforme as regras gerais do motor.

### Separação entre venda e pós-venda

O Close Engine termina sua responsabilidade quando:

```text
pagamento exigido confirmado
+ oportunidade marcada WON
+ ADM notificado
+ conversa entregue ao humano
```

O atendimento pós-venda não faz parte do escopo do vendedor virtual no primeiro MVP.
