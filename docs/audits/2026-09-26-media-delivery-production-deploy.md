# Deploy em produção — mídia protegida e status final do WhatsApp

Data: 26/09/2026

Issues: #203, #204, #207

PRs funcionais: #205, #206
Commit publicado: `cbd9dc5c47d955b61381e1cbb0965a897466e3c4`

## Objetivo

Publicar os dois P0s da auditoria comercial: tornar mídia recebida utilizável no painel sem expor o storage privado e distinguir aceite inicial da Cloud API de entrega final da Meta.

## Mídia protegida

A PR #205 adicionou uma rota autenticada e tenant-scoped para servir mídia `STORED` pelo backend.

- imagens aparecem inline;
- áudio usa player nativo;
- documentos podem ser abertos pelo painel;
- bucket/object key do B2 não vira URL pública permanente;
- mídia `DELETED`/fora da retenção não é servida;
- cross-tenant permanece bloqueado;
- resposta usa `Cache-Control: private, no-store`.

## Status final de entrega

A PR #206 passa a persistir callbacks Meta `SENT`, `DELIVERED`, `READ` e `FAILED` por mensagem outbound.

- callbacks duplicados/regressivos não rebaixam um estado final;
- `131047` vira pendência `WHATSAPP_WINDOW_CLOSED`;
- outras falhas viram `WHATSAPP_DELIVERY_FAILED`;
- não existe retry automático de envio incerto;
- orçamento cujo callback final falha volta operacionalmente para `APPROVED`, com versão `UNCERTAIN`, `presented_at = null` e sem validade ativa;
- o Action Center recebe um único `CRITICAL_BLOCK` por mensagem falha;
- o chat mostra `Aceita pelo WhatsApp`, `Enviada`, `Entregue`, `Lida` ou a falha correspondente.

## Validação pré-merge

Depois de integrar #205 dentro de #206 e resolver o único conflito preservando `mediaId` + `deliveryStatus`:

```text
tracer multimodal focado: PASS
tracer delivery/webhook: 9/9 PASS
lint: PASS
typecheck: PASS
suite padrão: 104 passed / 118 skipped
preflight: PASS
format check: PASS
build web de produção: PASS
git diff --check: PASS
```

Os checks do GitHub Actions ficaram vermelhos sem executar os jobs por bloqueio externo de billing/spending limit, o mesmo estado já registrado nos deploys anteriores. As validações locais e os tracers com PostgreSQL efêmero foram usados como gate operacional.

## Backend OCI

Release:

```text
207-cbd9dc5c
```

A publicação copiou o `main` para `/home/ubuntu/pulso/releases/207-cbd9dc5c`, instalou dependências pelo lockfile, compilou Eve, executou `release:migrate-and-check`, atualizou o symlink `current` e reiniciou `pulso-api.service`.

Resultado:

```text
19 migrations applied
pulso-api.service = active
NRestarts = 0
oci-shared-tunnel.service = active
Eve agent ready
GET /health = 200
GET /readiness = 200 / database ok
```

A migration nova foi confirmada no banco real pelos campos:

```text
delivery_error_codes
delivery_status
delivery_status_at
```

O object storage privado permaneceu configurado no runtime.

## Meta / WhatsApp

Sem enviar mensagem/template real apenas para smoke:

```text
GET handshake do callback = HTTP 200
challenge retornado corretamente = true
```

Callback canônico preservado:

```text
https://pulso-api.araujo.pro/webhooks/meta/whatsapp
```

## Painel Cloudflare Pages

Projeto:

```text
pulsoadm
```

Deployment:

```text
437ff53e-fde1-4ebb-a8e0-b674f91bdac0
```

Source:

```text
cbd9dc5
```

URLs:

```text
https://437ff53e.pulsoadm.pages.dev
https://pulsoadm.pages.dev
```

Validação:

```text
GET / = 200
GET /api/me sem sessão = 401 unauthenticated
rota /api/conversations/:id/media/:mediaId sem sessão = 401 unauthenticated
bundle canônico contém os marcadores de falha 24h, aceite WhatsApp e abertura de documento
```

Assets canônicos observados após o deploy:

```text
/assets/index-CvsKPTku.js
/assets/index-DFDmnLBh.css
```

## Custo

Nenhum plano Railway foi reativado e nenhum serviço pago novo foi criado. A arquitetura continua OCI gratuita + Cloudflare Tunnel/Pages + Neon/B2 já configurados. Créditos do AI Gateway só são consumidos quando há inferência; este deploy e seus smokes não fizeram chamada de IA nem enviaram template de reengajamento.
