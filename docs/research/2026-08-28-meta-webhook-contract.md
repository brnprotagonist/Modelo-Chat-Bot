# Pesquisa — contrato atual do webhook Meta / WhatsApp

Data: 28/08/2026
Escopo: Ticket #48 — entrada idempotente de mensagens do WhatsApp.

## Fontes primárias

- Meta Graph API Webhooks — Getting Started: https://developers.facebook.com/docs/graph-api/webhooks/getting-started/
- Meta WhatsApp Cloud API — Webhook payload examples: https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples/
- Meta sample `fbsamples/whatsapp-api-examples` — signature validation: https://github.com/fbsamples/whatsapp-api-examples/blob/de70ee908a67026e642aaee3703d20464e2a9466/signature-validation-with-webhooks-payloads/app.py
- Meta sample `fbsamples/whatsapp-business-jaspers-market` — Node HMAC validation: https://github.com/fbsamples/whatsapp-business-jaspers-market/blob/cace07a34204df46ef98c56811d7e54c1a9fc5e2/app.js

## Findings usados na implementação

1. Na configuração do webhook, a Meta faz `GET` com `hub.mode=subscribe`, `hub.challenge` e `hub.verify_token`. O endpoint deve conferir o verify token e devolver o `hub.challenge` quando ele for válido.
2. Event Notifications chegam por `POST` e incluem `X-Hub-Signature-256: sha256=<assinatura>`.
3. A documentação oficial orienta gerar a assinatura SHA-256 usando o payload e o App Secret e compará-la ao header. Os samples oficiais mostram que isso é HMAC-SHA256 sobre **os bytes brutos do payload**, usando o App Secret como chave.
4. A Meta pode reenviar notificações que falharam e orienta explicitamente que o servidor faça deduplicação.
5. O payload atual de mensagem do WhatsApp contém `value.metadata.phone_number_id`; esse é o identificador que a Pulso usa para resolver a integração/tenant.
6. Mensagens recebidas aparecem em `value.messages[]`. No exemplo oficial de texto, cada mensagem possui `from`, `id`, `timestamp`, `type=text` e `text.body`; `value.contacts[]` traz `wa_id` e o nome de perfil.
7. Notificações podem ser agregadas/batched, então o handler não deve assumir uma única `entry`, `change` ou mensagem.
8. O endpoint deve responder `200 OK` a Event Notifications aceitas. A persistência idempotente precisa acontecer antes de qualquer processamento comercial posterior.

## Decisão mínima para o Ticket #48

- preservar raw body somente em memória durante a validação de assinatura; não persistir o webhook bruto;
- usar `crypto.createHmac('sha256', META_APP_SECRET)` + `timingSafeEqual`, sem dependência nova;
- resolver tenant apenas por `phone_number_id` cadastrado em `whatsapp_integrations`;
- persistir somente os campos necessários de contato/conversa/mensagem; mídia fica para o Ticket #55;
- ignorar `statuses` neste ticket; status de outbound será implementado junto do fluxo de envio;
- tratar batch completo e deduplicar por `(tenant_id, external_message_id)`.
