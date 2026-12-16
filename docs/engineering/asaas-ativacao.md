# Runbook de ativação do Asaas — cobrança da assinatura

Data: 15/12/2026.
Status: **CÓDIGO ENTREGUE; ATIVAÇÃO EM PRODUÇÃO PENDENTE**.

Este runbook liga a cobrança da assinatura da Pulso pelo Asaas. Ele é para o operador da Pulso. A troca de gateway está na issue #512. O comportamento do produto está em `docs/product/COMPANY-ONBOARDING.md`.

Nunca escreva uma chave, um token ou um preço real neste documento, em issue ou no Git. Os valores ficam só em `/etc/pulso/runtime.env` na VM.

## 1. Pré-requisitos

1. Confirme que a release com o código do Asaas está no ar e que `BILLING_ENABLED=false`.
2. Tenha a autorização do Brian. Ligar a cobrança em produção é release.
3. Tenha acesso root à VM e ao painel do Asaas.
4. Tenha o preço do plano definido, em centavos.
5. Tenha o e-mail de alerta da plataforma para `PLATFORM_ALERT_EMAIL`.

## 2. Criar a chave de API no Asaas

Faça no sandbox primeiro. Repita em produção só depois do passo 5 aprovado.

1. Entre no painel do Asaas.
2. Abra a área de integrações e crie uma chave de API.
3. Copie o valor da chave para um gerenciador de segredos.
4. Não cole o valor em chat, issue ou arquivo do repositório.

## 3. Criar o webhook

1. No painel do Asaas, abra a área de webhooks e crie um webhook.
2. Informe a URL `https://pulsozap.online/webhooks/asaas`.
3. Ative o token de autenticação e defina um valor com 8 caracteres ou mais.
4. Guarde esse valor no segredo `ASAAS_WEBHOOK_TOKEN`. O Asaas envia o token no header `asaas-access-token`.
5. Selecione a versão da API `v3`.
6. Marque os eventos de pagamento e de assinatura:
   - `PAYMENT_RECEIVED`
   - `PAYMENT_CONFIRMED`
   - `PAYMENT_OVERDUE`
   - `SUBSCRIPTION_DELETED`
   - `SUBSCRIPTION_INACTIVATED`
7. Ative a fila de eventos.
8. Salve e confira que o webhook aparece como ativo.

Sem esses cinco eventos, a assinatura não muda de estado. A API ignora evento fora da lista.

## 4. Configurar as variáveis na VM

1. Faça o backup do arquivo atual:

   ```bash
   sudo cp /etc/pulso/runtime.env /etc/pulso/runtime.env.bak-$(date +%Y%m%d)
   ```

2. Edite o arquivo com `sudoedit /etc/pulso/runtime.env`. O arquivo fica com root 600.
3. Defina as variáveis:
   - `ASAAS_BASE_URL`: `https://api-sandbox.asaas.com/v3` no sandbox ou `https://api.asaas.com/v3` em produção;
   - `ASAAS_API_KEY`: a chave do passo 2;
   - `ASAAS_WEBHOOK_TOKEN`: o token do passo 3;
   - `ASAAS_PLAN_PRICE_CENTS`: o preço do plano em centavos, sem ponto e sem vírgula;
   - `ASAAS_CARD_ENABLED`: `false` até o cartão ser liberado;
   - `PLATFORM_ALERT_EMAIL`: o e-mail de alerta;
   - `BILLING_ENABLED`: `true`.
4. Confira o arquivo com `sudo grep -c '^ASAAS_' /etc/pulso/runtime.env`. O resultado é 5.
5. Não deixe valor vazio. Com `BILLING_ENABLED=true`, a API não sobe sem `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN`, `ASAAS_PLAN_PRICE_CENTS` e `PLATFORM_ALERT_EMAIL`.
6. Escreva `ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN` entre aspas simples. A chave do Asaas começa com `$aact_`, e os scripts de release carregam o arquivo com `set -a; . runtime.env`. Sem aspas simples, o shell expande o `$` e a chave chega errada.

## 5. Reiniciar e conferir

1. Reinicie a API: `sudo systemctl restart pulso-api.service`.
2. Confira o serviço: `systemctl status pulso-api.service`. O resultado é `active (running)`. Se falhar, `journalctl -u pulso-api.service -n 50` mostra a variável que falta.
3. Confira a saúde: `curl -fsS https://pulsozap.online/health`.
4. No sandbox, entre no painel com uma empresa de teste. Abra Perfil da empresa > Assinatura e gere o Pix.
   Resultado esperado: QR code e código copia e cola na tela.
5. No painel do Asaas, use o teste de webhook e envie um evento.
   Resultado esperado: 200 no log do Asaas e a assinatura de teste em `ativa` no painel da Pulso.
6. Teste o token errado:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X POST \
     https://pulsozap.online/webhooks/asaas \
     -H 'asaas-access-token: errado' \
     -H 'content-type: application/json' \
     -d '{"event":"PAYMENT_RECEIVED"}'
   ```

   Resultado esperado: 401. Nada é gravado em `billing_webhook_events`.

7. Reenvie o mesmo evento do passo 5.
   Resultado esperado: 200 e nenhuma mudança no estado da assinatura. O webhook é idempotente.

## 6. Trocar o sandbox pela produção

1. Crie a chave de API em produção.
2. Crie o webhook em produção com a mesma URL, o mesmo token e os mesmos eventos.
3. Troque `ASAAS_BASE_URL` e `ASAAS_API_KEY` em `/etc/pulso/runtime.env`.
4. Repita o passo 5.
5. Desative o webhook do sandbox.

## 7. Rollback

1. Restaure o arquivo anterior:

   ```bash
   sudo cp /etc/pulso/runtime.env.bak-<data> /etc/pulso/runtime.env
   ```

2. Reinicie a API: `sudo systemctl restart pulso-api.service`.
3. Confira `https://pulsozap.online/health`. O resultado é 200.
4. As assinaturas já criadas no Asaas continuam ativas. Cancele-as no painel do Asaas.
5. Nenhuma migration volta. A `0073` aceita `asaas` e mantém as linhas antigas de `amplopay`.

Com `BILLING_ENABLED=false`, criar cobrança e cancelar respondem `billing_disabled`. A leitura da assinatura continua funcionando.
