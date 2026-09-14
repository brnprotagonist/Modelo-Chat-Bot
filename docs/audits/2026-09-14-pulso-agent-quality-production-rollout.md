# Pulso agent quality hardening — produção

Data: 14/09/2026
Status: publicado no backend canônico da Pulso.

## Release

- PR de release: `#110` — `feat: harden sales agent context and memory`.
- Merge commit em `main`: `89a7005eadf94bdb7739286863174c1826ac5232`.
- Candidato de release: `f32a8fb2ab29e2cade7823368f5d9208f14d5f4e`.
- Serviço canônico: Railway `truthful-gentleness - @pulso/api`.
- Deployment Railway observado pelo status do commit: `488e2a18-d8d0-4921-808b-dc15b419fc4e`.
- Endpoint canônico: `https://pulsoapi-production-846f.up.railway.app`.

## Gates de qualidade

A PR #110 passou `preflight` e `engineering`, incluindo PostgreSQL 18, suíte DB-backed, Core/Client Evals, migrations, backup/restore, build e Playwright E2E.

Depois do merge, o workflow da `main` também concluiu com sucesso no run `34875022984`, já no merge commit `89a7005`.

## Smoke de produção

Após o Railway marcar o serviço `truthful-gentleness - @pulso/api` como `success`:

- `GET /health` -> HTTP 200 com `{"status":"ok"}`;
- `GET /readiness` -> HTTP 200 com `{"status":"ready","database":"ok"}`.

O contexto Railway separado `splendid-happiness - Modelo-Chat-Bot` reportou falha para o mesmo commit. Ele não é o backend canônico documentado da Pulso; o serviço canônico `truthful-gentleness - @pulso/api` publicou com sucesso e os health gates permaneceram verdes.

## Worker comercial

O estado corrente de `SALES_WORKER_ENABLED` não é exposto por `/health` ou `/readiness`. A sessão Railway disponível ao Gatee não permite ler variáveis/segredos sem reautenticação de credencial, e essa proteção não foi contornada.

Portanto, este rollout confirma o código novo em produção e a saúde da API/banco, mas não afirma por inferência se o worker está `true` ou `false`. O teste real de WhatsApp continua sendo a evidência operacional correta para essa etapa; qualquer ausência de resposta deve ser diagnosticada separando worker, allowlist e credencial Meta antes de alterar configuração.
