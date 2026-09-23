# Deploy do guard de contexto de imagem — 23/09/2026

Issue funcional: #165.

PR funcional: #167.

Follow-up separado: #166.

## Objetivo

Publicar a correção da corrida que permitia uma resposta de uma geração antiga sair depois que uma nova mensagem ou imagem já havia chegado à conversa.

No incidente que motivou a correção, a imagem do cliente foi recebida e interpretada corretamente. O registro de produção ficou `IMAGE / PROCESSED / STORED` e continha observações visuais estruturadas. A falha era de concorrência: uma decisão iniciada antes da foto continuava elegível para save/send mesmo depois de `conversation_jobs.generation` avançar.

## Correção publicada

O backend agora:

- exige que `conversation_jobs.generation` continue igual à geração reclamada ao salvar `SalesTurnDecision`;
- repete o mesmo guard imediatamente antes de iniciar o envio;
- libera `processing_generation`, `claim_token` e `lease_until` quando o claim ficou obsoleto por uma geração mais nova;
- preserva os guards já existentes de claim token, `AI_ACTIVE`, retry e idempotência.

Isso impede que uma resposta velha, como "essa foto ainda não chegou", seja enviada depois de uma foto/mensagem nova já ter sido recebida.

## Testes e revisão antes do merge

O repro unitário foi executado antes da correção e falhou nos dois cenários esperados: save obsoleto e begin-send obsoleto ainda retornavam `true`.

Depois da correção:

```text
sales-generation-race: 2 passed
pnpm test: 94 passed / 114 skipped
preflight: PASS
lint: PASS
format:check: PASS
typecheck: PASS
git diff --check: PASS
```

Os skips dependem majoritariamente de `TEST_DATABASE_URL` não configurado no host local. O teste multimodal DB-backed que cobre webhook -> worker foi adicionado ao repositório e fica disponível quando o banco isolado de teste está presente.

Uma revisão independente com GPT-6-Astra não encontrou defeitos acionáveis no diff. A revisão registrou apenas o risco arquitetural já conhecido da janela inevitável entre o commit de `beginSalesSend` e a chamada externa à Meta; isso não altera a causa nem a correção da issue #165.

Os jobs GitHub Actions da PR falharam antes de executar qualquer step. O estado operacional vigente já registra Billing/spending limit da conta como bloqueio externo dos runners; por isso o merge usou a validação local completa, como nos rollouts anteriores desta data.

## GitHub

Commit funcional:

```text
059a3b6b5ad533c31a73a11609420832aa1550ca
```

Merge da PR #167 em `main`:

```text
20af1846415c82ae6585db887a65dfde71e41393
```

## Railway

Serviço:

```text
@pulso/api
```

Deployment automático criado a partir de `main`:

```text
df5d2270-9515-4bc3-933e-d5431684e0d5
```

Status final: `SUCCESS`.

Commit publicado:

```text
20af1846415c82ae6585db887a65dfde71e41393
```

O build concluiu o `eve build`, exportou a imagem e o pre-deploy executou a migration check. Os logs confirmaram:

```text
release-migrate-and-check: database migrated and ready; 17 migrations applied
Listening on: http://127.0.0.1:3002/
production-start: Eve agent ready
Server listening at http://127.0.0.1:8080
GET /readiness -> 200
```

## Smoke pós-deploy

Endpoint público:

```text
GET /health    -> HTTP 200 {"status":"ok"}
GET /readiness -> HTTP 200 {"status":"ready","database":"ok"}
```

Configuração operacional confirmada sem expor secrets:

```text
SALES_AGENT_RUNTIME=eve
AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash
SALES_WORKER_ENABLED=true
EVE_AGENT_URL=http://127.0.0.1:3002
SALES_TEST_FIRST_CONTACT_SINCE=2026-09-23T13:00:54.000Z
allowlist configurada=true
```

Estado do ambiente controlado no smoke:

```text
tenant=pulso-controlled-test
status=ACTIVE
playbook=0.4-robinson-test-20260922
conversation_jobs pendentes=0
HTTP 5xx desde o deploy=0
```

O número controlado da Pulso ficou pronto para novo teste manual de imagem no WhatsApp.

## Follow-up encontrado durante a investigação

A investigação também encontrou um caso diferente: uma mídia intermediária pode ficar `PENDING` se chegar durante uma geração em voo e uma mensagem posterior substituir o alvo do burst antes de o worker processá-la. Esse comportamento foi isolado na issue #166 para não misturar a correção da resposta obsoleta com a proteção anterior contra mídia histórica expirada da PR #92.
