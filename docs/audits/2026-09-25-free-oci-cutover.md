# Cutover gratuito Pulso — OCI + Cloudflare Tunnel

Data: 25/09/2026

Issue: #197

## Objetivo

Retirar Railway do caminho operacional sem ativar plano pago e restabelecer API, Eve, painel e webhook Meta em uma origem HTTPS estável.

## Arquitetura aplicada

- OCI gratuita ARM64 como host 24/7 do backend;
- `pulso-api.service` via `systemd --user`, `Restart=always`, com linger habilitado na VM;
- API em `127.0.0.1:3000` e Eve em `127.0.0.1:3002`;
- Cloudflare Tunnel existente da OCI com ingress por hostname;
- `pulso-api.araujo.pro` -> API Pulso;
- painel canônico continua em `pulsoadm.pages.dev` e aponta para a origem OCI por `PULSO_API_ORIGIN`;
- segredos permanecem fora do Git, em arquivo privado de runtime na OCI.

## Validações executadas

### Runtime

- migrations: 17 aplicadas/validadas;
- startup: `production-start: Eve agent ready`;
- `/health`: HTTP 200;
- `/readiness`: HTTP 200 com database `ok`;
- restart manual de API + túnel: ambos voltaram `active`, e os endpoints públicos permaneceram 200;
- Gate OCI permaneceu saudável no mesmo túnel compartilhado.

### Painel

Cloudflare Pages production deployment: `893f110d`.

O Pages Worker recebeu `PULSO_API_ORIGIN=https://pulso-api.araujo.pro`. A chamada pública `https://pulsoadm.pages.dev/api/me` passou de `503 no tunnel here` para `401 unauthenticated`, resposta esperada sem sessão e evidência de que o proxy alcança a API nova.

### Meta / WhatsApp

- app `pulso`, ID `1619050602921458`, ativo;
- WABA `Pulso`: `APPROVED`;
- token WhatsApp e Phone Number ID: Graph API HTTP 200;
- número: Cloud API, quality `GREEN`;
- WABA continua inscrita no app `pulso`;
- callback atualizado de Railway para `https://pulso-api.araujo.pro/webhooks/meta/whatsapp`;
- update de subscription: HTTP 200 / `success=true`;
- os 10 campos de webhook anteriores foram preservados e `messages` continua inscrito;
- handshake GET no novo callback: HTTP 200;
- após um envio técnico, a própria Meta enviou um POST real de status ao novo callback e recebeu HTTP 200.

O envio técnico em texto livre foi aceito inicialmente pela API, mas o callback retornou status `failed`, erro `131047`, porque a janela de atendimento do contato estava fechada. Isso não indica falha de token, número, callback ou backend. Nenhum template foi disparado para evitar criar uma mensagem/custo de reengajamento apenas para o smoke.

### Eve / AI Gateway

Foi feita uma única inferência sintética isolada, sem persistência de conversa de cliente:

- `EVE_SMOKE=ok`;
- 2 reply parts;
- `proposed_action=REPLY_ONLY`;
- `knowledge_status=SUFFICIENT`.

O modelo ativo permaneceu `deepseek/deepseek-v4.1-flash` e o runtime continuou em modo econômico.

## Estado da conversa controlada

O único contato allowlisted existente estava em `HUMAN_ACTIVE` no momento do cutover. Esse estado foi preservado. O backend deve permanecer silencioso nessa conversa até um operador usar a ação oficial `return-to-ai`; não tratar esse silêncio como falha de infraestrutura.

## Custo

Nenhum plano Railway foi ativado. O backend usa a VM OCI gratuita já existente e Cloudflare Tunnel/Pages já utilizados no projeto. O AI Gateway continua sendo o componente que consome créditos quando há inferência. Custos próprios da Meta por templates/mensagens, quando aplicáveis, são independentes desta hospedagem.
