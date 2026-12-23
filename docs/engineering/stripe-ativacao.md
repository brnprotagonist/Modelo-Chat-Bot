# Runbook de ativação da Stripe — cobrança da assinatura

Data: 16/12/2026.
Status: **CÓDIGO ENTREGUE; ATIVAÇÃO EM PRODUÇÃO PENDENTE**.

Este runbook liga a cobrança da assinatura da Pulso pela Stripe. Ele é para o operador da Pulso. O comportamento do produto está em `docs/product/COMPANY-ONBOARDING.md`.

Nunca escreva uma chave, um segredo ou um preço real neste documento, em issue ou no Git. Os valores ficam só em `/etc/pulso/runtime.env` na VM.

## 1. Pré-requisitos

1. Confirme que a release com o código da Stripe está no ar e que `BILLING_ENABLED=false`.
2. Tenha a autorização do Brian. Ligar a cobrança em produção é release.
3. Tenha acesso root à VM e ao painel da Stripe.
4. Tenha o e-mail de alerta da plataforma para `PLATFORM_ALERT_EMAIL`.

## 2. Habilitar os meios de pagamento

1. No painel da Stripe, abra as configurações de pagamentos.
2. Habilite **Card**.
3. Habilite **Pix** e aceite o **Pix Automático** (mandato recorrente): é o cliente quem autoriza uma vez no aplicativo do banco, e a Stripe debita todo mês.
4. Salve. Sem Pix Automático habilitado, o Checkout não oferece o Pix recorrente.

## 3. Criar o produto e o preço

1. Abra **Produtos** e crie o produto do plano mensal da Pulso.
2. Crie um preço recorrente mensal de **R$ 197,00 (BRL)**.
3. Guarde o `price_id` (começa com `price_`) no segredo `STRIPE_PRICE_ID` da VM. O valor em centavos vai em `STRIPE_PLAN_PRICE_CENTS` (padrão 19700) e precisa bater com o preço: ele é o montante fixo do mandato do Pix Automático.

### Preço de inauguração

O 1º mês custa R$ 79,90 e os seguintes R$ 197,00. A oferta vale uma vez por empresa e não tem prazo (decisão do Brian, 23/12/2026).

1. Crie um cupom em **Produtos > Cupons**: nome `Preço de inauguração`, valor fixo de **R$ 117,10 (BRL)**, duração **uma vez**.
2. Defina na VM `STRIPE_INTRO_COUPON_ID` (o ID do cupom) e `STRIPE_INTRO_PRICE_CENTS` (`7990`). As duas andam juntas: só uma delas impede a API de subir.
3. O valor do cupom precisa ser o preço cheio menos o do 1º mês. O painel mostra `STRIPE_INTRO_PRICE_CENTS`; quem cobra é o cupom.
4. Para encerrar a oferta, remova as duas variáveis, reinicie a API e volte o preço da landing.

O mandato do Pix Automático continua em R$ 197,00. Ele é o teto mensal, então aceita o 1º mês mais barato.

## 4. Configurar o Customer Portal

1. Abra as configurações do **Customer Portal**.
2. Habilite **Update payment method** (trocar cartão / refazer o mandato Pix).
3. Habilite **Cancel subscriptions** com cancelamento **ao fim do período**.
4. Salve a configuração padrão.

O painel da Pulso abre uma sessão do Portal e devolve o dono a `#perfil/assinatura`.

## 5. Criar a chave de API

1. Crie uma chave **restrita** (não a secreta completa) com as permissões mínimas usadas pelo backend:
   - `customers` — write (criar/reaproveitar o Customer da empresa);
   - `checkout.sessoes` — write (sessões de assinatura);
   - `billing/subscriptions` — write (ler para derivar o estado, cancelar ao fim do período);
   - `billing portal sessions` — write;
   - leitura de `invoices` apenas se o painel pedir.
2. Guarde o valor no segredo `STRIPE_SECRET_KEY` da VM.
3. Faça no modo de teste primeiro; repita em produção só depois do passo 8 aprovado.

## 6. Criar o webhook

1. No painel da Stripe, crie um endpoint de webhook para `https://pulsozap.online/webhooks/stripe`.
2. Assine os eventos:
   - `checkout.session.completed`
   - `invoice.paid`
   - `invoice.payment_failed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `mandate.updated`
3. Guarde o segredo de assinatura (`whsec_...`) em `STRIPE_WEBHOOK_SECRET`. A API verifica a assinatura `stripe-signature` sobre o corpo bruto; assinatura inválida responde 400 e nada é gravado.

## 7. Configurar as variáveis na VM

1. Faça o backup do arquivo atual:

   ```bash
   sudo cp /etc/pulso/runtime.env /etc/pulso/runtime.env.bak-$(date +%Y%m%d)
   ```

2. Edite o arquivo com `sudoedit /etc/pulso/runtime.env`. O arquivo fica com root 600.
3. Defina as variáveis:
   - `STRIPE_SECRET_KEY`: a chave restrita do passo 5;
   - `STRIPE_WEBHOOK_SECRET`: o segredo do passo 6;
   - `STRIPE_PRICE_ID`: o `price_` do passo 3;
   - `STRIPE_PLAN_PRICE_CENTS`: `19700`;
   - `PLATFORM_ALERT_EMAIL`: o e-mail de alerta;
   - `BILLING_ENABLED`: `true`.
4. Confira que não restou nenhuma variável do provedor anterior no arquivo.
5. Não deixe valor vazio. Com `BILLING_ENABLED=true`, a API não sobe sem `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` e `PLATFORM_ALERT_EMAIL`.

## 8. Reiniciar e conferir

1. Reinicie a API: `sudo systemctl restart pulso-api.service`.
2. Confira o serviço: `systemctl status pulso-api.service`. O resultado é `active (running)`. Se falhar, `journalctl -u pulso-api.service -n 50` mostra a variável que falta.
3. Confira a saúde: `curl -fsS https://pulsozap.online/health`.
4. No modo de teste, entre no painel com uma empresa de teste, abra Perfil da empresa > Assinatura e assine pelo Checkout com cartão de teste.
   Resultado esperado: volta ao painel e a assinatura aparece `ativa`.
5. Repita com Pix Automático (autorizando no banco de teste, se disponível).
   Resultado esperado: o mandato mensal fica registrado e o próximo ciclo não pede QR code novo.
6. No painel da Stripe, reenvie um evento do webhook.
   Resultado esperado: 200 no log da Stripe e nenhuma mudança no estado da assinatura (o evento é idempotente por `event.id`).
7. Teste a assinatura inválida (header adulterado): resultado esperado 400.

## 9. Trocar o teste pela produção

1. Repita os passos 2–6 no modo de produção (chave, preço, portal e webhook próprios).
2. Troque `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` e `STRIPE_PRICE_ID` em `/etc/pulso/runtime.env`.
3. Repita o passo 8.
4. Desative o webhook de teste.

## 10. Rollback

1. Restaure o arquivo anterior:

   ```bash
   sudo cp /etc/pulso/runtime.env.bak-<data> /etc/pulso/runtime.env
   ```

2. Reinicie a API: `sudo systemctl restart pulso-api.service`.
3. Confira `https://pulsozap.online/health`. O resultado é 200.
4. As assinaturas já criadas na Stripe continuam ativas. Cancele-as no painel da Stripe ou pelo Customer Portal de cada cliente.
5. Nenhuma migration volta. A `0074` deixa o provedor como `stripe` e remove as colunas do QR code; produção estava sem linhas em `billing_subscriptions` em 16/12/2026.

Com `BILLING_ENABLED=false`, criar cobrança, abrir o portal e cancelar respondem `billing_disabled`. A leitura da assinatura continua funcionando.

## 11. Uma assinatura por empresa

Uma empresa nunca paga duas assinaturas da Pulso:

- A sessão de Checkout em aberto fica guardada em `billing_subscriptions.checkout_session_id`. Uma nova tentativa após abandono expira a sessão anterior (`checkout.sessions.expire`) antes de criar outra; se a anterior já concluiu, nenhuma sessão nova é criada.
- Se mesmo assim duas sessões concluírem para o mesmo Customer, a assinatura acompanhada continua valendo, a extra é cancelada na hora na Stripe (`subscriptions.cancel`) e a plataforma recebe alerta.
- `mandate.updated` (Pix Automático revogado) resolve a empresa pelo Customer do PaymentMethod do mandato, porque o objeto Mandate não traz `customer`.

Na migration `0074`, o CHECK de `billing_webhook_events` aceita `asaas` (histórico dos smoke tests) e `stripe`; escritas novas usam só `stripe`.
