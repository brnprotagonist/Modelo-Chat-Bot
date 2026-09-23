# Deploy em produção — runtime direto de baixo custo

Data: 23/09/2026
Issue: #180
PR: #181

## Objetivo

Publicar a correção que limita o Sales Brain a uma geração paga por turno normal de texto, mantendo o DeepSeek V4.1 Flash, o Context Pack, a `SalesTurnDecision`, os guardrails comerciais e as regras recentes de conversa.

## Merge

A PR #181 foi mergeada em `main` com autorização explícita para produção.

Commit de merge:

```text
8819fe5ad8bbf44ee7ce79b896ebece668715980
```

Os jobs do GitHub Actions continuaram sem iniciar por bloqueio de billing/spending limit da conta. As anotações dos checks informaram que os jobs não foram iniciados. Antes do merge, a validação local completa passou com typecheck, lint, format check, preflight, testes e `git diff --check`.

## Railway

Serviço:

```text
@pulso/api
```

Deployment automático criado a partir de `main`:

```text
5396ee15-023b-43db-a6c6-c7b7b7edcb12
```

Status final:

```text
SUCCESS
```

O pre-deploy concluiu:

```text
release-migrate-and-check: database migrated and ready; 17 migrations applied
```

## Runtime de IA publicado

A configuração histórica do Railway ainda contém:

```text
SALES_AGENT_RUNTIME=eve
AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash
SALES_WORKER_ENABLED=true
```

`ALLOW_AGENTIC_SALES_RUNTIME` não está habilitado. O startup confirmou explicitamente:

```text
production-start: SALES_AGENT_RUNTIME=eve ignored because ALLOW_AGENTIC_SALES_RUNTIME=1 was not explicitly set; using direct one-call sales runtime
```

Portanto, o ambiente publicado usa o adapter direto de uma geração por turno normal e não inicia o Eve.

O runtime agentic só pode voltar a ser usado com opt-in explícito `ALLOW_AGENTIC_SALES_RUNTIME=1`.

## Proteções de custo

- `acceptSalesDecision` não faz segunda geração para reparar schema ou estilo;
- reparos comuns de estilo são feitos localmente sem IA;
- resposta que continua inválida após o reparo local é rejeitada sem nova inferência;
- `run-robinson-model-evals.ts` e `compare-sales-models.ts` exigem `ALLOW_BILLABLE_EVALS=1` antes de qualquer benchmark pago;
- o modelo de produção continua `deepseek/deepseek-v4.1-flash`.

No padrão medido antes da correção, Eve + DeepSeek gerou 71 requests para 17 cenários, cerca de 4,18 requests por cenário. O caminho atual limita a geração comercial normal a uma chamada, removendo cerca de 76% das chamadas de geração daquele padrão observado.

## Smoke pós-deploy

Endpoint público:

```text
GET /health    -> HTTP 200 {"status":"ok"}
GET /readiness -> HTTP 200 {"status":"ready","database":"ok"}
```

No recorte pós-rollout consultado no Railway:

```text
HTTP 5xx: nenhum observado
runtime errors: nenhum erro de aplicação observado
```

A allowlist de teste continua configurada e `SALES_TEST_FIRST_CONTACT_SINCE` continua ativo. O deploy não transformou o número real da Robinson & Robinson em piloto aberto.

Nenhum benchmark pago ou mensagem artificial de smoke foi enviado após o deploy. Isso evita consumir créditos apenas para validar infraestrutura; a próxima conversa real do contato allowlisted já exercita o caminho de uma chamada.
