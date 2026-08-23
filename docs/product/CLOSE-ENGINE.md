# Close Engine

Status: **DESIGN EM ANDAMENTO — fluxo Pix aprovado em 22/08/2026**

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

## O que ainda falta definir no Close Engine

Ainda não está decidido de forma global:

- a condição exata que marca cada tipo de negócio como `WON`;
- dados finais a coletar depois do pagamento;
- agendamento, retirada, entrega ou reserva quando aplicáveis;
- quais caminhos de conclusão estruturada precisam existir no primeiro piloto.

Esses pontos serão fechados pela Close Policy genérica e especializados pelo Playbook de cada empresa.
