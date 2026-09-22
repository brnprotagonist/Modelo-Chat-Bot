# Deploy de retorno contextual de sessão — 22/09/2026

## Escopo

A mudança da issue #147 e PR #148 foi publicada em produção com autorização explícita para teste no WhatsApp.

O objetivo é tratar 30 minutos de inatividade somente como limite técnico de sessão. A retomada fixa perguntando se o contato quer continuar ou iniciar um assunto novo deixou de ser criada para novos retornos. O Sales Brain recebe o contexto comercial do contato e a mensagem atual para decidir a resposta.

## GitHub

- PR: `#148` — `feat: make session reentry context-aware`;
- commit da feature: `8a05b6432b59a34ef07bde99379274d004b86001`;
- merge em `main`: `3f05b3fc0c2af21b288e983abfc1820c9921c7b5`;
- issue: `#147`.

Os checks do GitHub Actions não iniciaram por bloqueio de billing/spending limit da conta GitHub. O erro ocorreu antes da execução dos jobs, portanto não representa falha do código. As validações locais executadas antes do merge passaram em lint, typecheck, preflight, formatação, diff check e suíte disponível no ambiente local.

## Railway

Projeto: `truthful-gentleness`.

Serviço publicado: `@pulso/api`.

Deployment: `95925db2-b085-43fa-a01b-5048e0e8a545`.

O deployment foi criado automaticamente a partir de `main` e terminou com `SUCCESS` no commit `3f05b3fc0c2af21b288e983abfc1820c9921c7b5`.

O pre-deploy executou `pnpm release:migrate-and-check` e registrou:

```text
release-migrate-and-check: database migrated and ready; 17 migrations applied
```

Depois do start, a API passou o healthcheck configurado em `/readiness`.

## Smoke técnico pós-deploy

A API pública respondeu:

```text
GET /health     -> HTTP 200 {"status":"ok"}
GET /readiness  -> HTTP 200 {"status":"ready","database":"ok"}
```

Não havia respostas HTTP 5xx nos 10 minutos consultados após o deploy.

## Estado do teste controlado

No momento da validação pós-deploy:

- `SALES_WORKER_ENABLED=true`;
- modelo configurado: `deepseek/deepseek-v4.1-flash`;
- allowlist de teste configurada com 1 contato;
- Meta access token e `DATABASE_URL` estavam presentes no serviço;
- tenant `pulso-controlled-test` estava `ACTIVE`;
- Playbook ativo: `0.4-robinson-test-20260922`;
- não havia jobs comerciais pendentes.

Isso deixa o mesmo número controlado da Pulso pronto para o teste do Playbook da Robinson & Robinson com a nova regra global de retorno de sessão.
