# Deploy do Eve como Sales Brain — 22/09/2026

## Escopo

A issue #153 e o PR #154 migraram somente o runtime conversacional do Sales Brain para Eve, preservando o restante da arquitetura Pulso: Meta WhatsApp, tenants, Context Pack, memória comercial, oportunidades, multimodal, aprovações, pagamento, handoff, painel e guardrails determinísticos.

## GitHub

- issue: `#153`;
- PR: `#154` — `feat: run sales brain on Eve`;
- commit da feature: `e5bca5cbb919a98b3cce7228c9ae9e0f8f70c6d0`;
- merge em `main`: `d7235b8e4d55198cbbec4bae2fbf6e1731fcdf74`.

Os checks do GitHub Actions não iniciaram por bloqueio externo de Billing/spending limit da conta. Antes do merge, a validação local passou em lint, typecheck, suíte disponível, preflight, formatação e diff check.

## Arquitetura publicada

- Eve `0.64.0` roda como harness single-agent do Sales Brain;
- cada turno recebe somente o Context Pack atual;
- o resultado exigido continua sendo a `SalesTurnDecision` estruturada do Motor;
- a sessão Eve é descartada ao final do turno;
- estado e memória duráveis continuam no backend Pulso;
- skills publicadas: discovery, objections, closing e returning-customer;
- runtime legado continua disponível por `SALES_AGENT_RUNTIME=legacy` para rollback;
- modelo permanece intercambiável via AI Gateway; neste deploy: `deepseek/deepseek-v4.1-flash`;
- Eve e API rodam no mesmo serviço Railway para não criar um novo custo fixo de infraestrutura.

## Evals antes do deploy

A suíte crítica da Robinson & Robinson foi executada pelo runtime Eve com o mesmo modelo de produção.

Resultado final:

```text
12 passaram, 0 falharam, 12 avaliados
```

Os cenários determinísticos críticos continuam no runner principal. A evidência está em:

- `docs/evals/results/2026-09-22-robinson-eve-model-evals.json`;
- `docs/evals/results/2026-09-22-robinson-eve-model-evals.md`.

A suíte local geral terminou em `81 passed / 107 skipped`; os skips são os testes dependentes de banco isolado não configurado no host local.

## Ativação Railway

Projeto: `truthful-gentleness`.

Serviço: `@pulso/api`.

Variáveis de produção ativadas:

- `SALES_AGENT_RUNTIME=eve`;
- `EVE_AGENT_URL=http://127.0.0.1:3002`;
- `EVE_AGENT_BASIC_USERNAME=pulso-api`;
- `EVE_AGENT_BASIC_PASSWORD` configurada com valor aleatório e não registrada neste documento;
- `SALES_WORKER_ENABLED=true`;
- `AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash`.

## Incidente de deploy intermediário

Os dois primeiros deployments do commit mergeado falharam porque o serviço Railway ainda usava a configuração antiga de build/start. O `apps/api start` novo tentou compilar Eve no runtime e o processo foi encerrado com status `137` durante o build Nitro.

Deployments afetados:

- `cd6e2b43-d551-417d-89b8-b8903d21335e` — FAILED;
- `a80e4dd5-a17f-48a4-afe7-cb16810e3713` — FAILED.

A versão anterior permaneceu servindo `/health` com HTTP 200 durante a correção, sem indisponibilidade observada no endpoint público.

A causa operacional foi corrigida aplicando o IaC versionado em `.railway/railway.ts`. O plano aplicado alterou somente:

- `build.buildCommand` para `pnpm --filter @pulso/eve-agent build`;
- watch patterns do serviço;
- `deploy.startCommand` para `pnpm start:production`.

Nenhum recurso foi criado ou destruído pelo plano.

## Deployment final

Deployment final: `4388e1ed-ffc5-44ca-8cfe-bc9fcfaddc29`.

Status: `SUCCESS`.

Commit: `d7235b8e4d55198cbbec4bae2fbf6e1731fcdf74`.

Logs de runtime confirmaram:

```text
release-migrate-and-check: database migrated and ready; 17 migrations applied
Listening on: http://127.0.0.1:3002/
production-start: Eve agent ready
Server listening at http://127.0.0.1:8080
GET /readiness -> 200
```

## Smoke pós-deploy

```text
GET /health    -> HTTP 200 {"status":"ok"}
GET /readiness -> HTTP 200 {"status":"ready","database":"ok"}
```

Também foi verificado:

- nenhum HTTP 5xx no recorte consultado após o deploy;
- tenant `pulso-controlled-test` em `ACTIVE`;
- Playbook ativo: `0.4-robinson-test-20260922`;
- zero `conversation_jobs` pendentes no momento do smoke;
- worker ativo;
- runtime efetivo configurado como Eve.

O ambiente ficou pronto para teste manual pelo WhatsApp usando o número controlado da Pulso com o Playbook da Robinson & Robinson.
