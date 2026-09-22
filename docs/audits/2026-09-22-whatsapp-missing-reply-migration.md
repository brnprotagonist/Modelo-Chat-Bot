# Incidente de WhatsApp sem resposta em 22/09/2026

## Sintoma

Depois do rollout do hardening Astra e da troca do modelo para `deepseek/deepseek-v4.1-flash`, mensagens recebidas pela Meta não geravam resposta no WhatsApp.

Entre 18:45 e 18:52 UTC, o endpoint `POST /webhooks/meta/whatsapp` respondeu HTTP 500. O erro de banco era `column "retry_count" of relation "conversation_jobs" does not exist`.

## Causa

O código novo passou a usar `conversation_jobs.retry_count`, criado por `0014_sales_retry_count.sql`. O serviço Railway ainda ignorava o `preDeployCommand` do `railway.json` legado, então o deploy de `main` iniciou a API sem aplicar as migrations novas.

O DeepSeek não causou o incidente. Um smoke isolado do mesmo adapter de decisão já havia retornado uma `SalesTurnDecision` válida antes do diagnóstico.

## Recuperação

Foi executado `pnpm release:migrate-and-check` contra o banco de produção pelo ambiente do Railway. O comando aplicou e validou 17 migrations.

Depois da correção:

- `conversation_jobs.retry_count` existe no schema de produção;
- `0014_sales_retry_count` e `0015_human_message_attempts` constam em `schema_migrations`;
- o webhook voltou a responder HTTP 200;
- a geração 35 da conversa de teste terminou com `processed_generation=35`, `retry_count=0` e `send_state=SENT`;
- os logs registraram `sales decision accepted` e `sales message sent` às 18:58 UTC.

## Prevenção

A configuração do Railway foi migrada para `.railway/railway.ts`. Ela preserva a origem GitHub e as variáveis existentes e define para `@pulso/api`:

- `preDeploy: "pnpm release:migrate-and-check"`;
- `start: "pnpm --filter @pulso/api start"`;
- `healthcheck: "/readiness"`;
- `healthcheckTimeout: 60`.

Antes de aplicar, `railway config plan` mostrou `0 to add, 1 to change, 0 to destroy`.

O deployment `99956d26-1c67-49c3-9023-2b5b5c85778b` validou a prevenção: o log executou `release-migrate-and-check`, confirmou 17 migrations, iniciou a API e passou o healthcheck de `/readiness`.
