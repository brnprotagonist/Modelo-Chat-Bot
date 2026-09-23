# Deploy do modo temporário de primeiro atendimento — 23/09/2026

Issue: #159.
PR funcional: #160.

## Objetivo

Permitir testar novamente a experiência de primeiro atendimento real usando o mesmo contato do ambiente controlado, sem apagar histórico e sem mudar a regra definitiva de retorno do produto.

## Implementação

Foi adicionada a variável temporária `SALES_TEST_FIRST_CONTACT_SINCE`.

Quando ela está configurada:

- o modo só é aceito se `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` também estiver configurado;
- o Sales Brain recebe `FIRST_CONTACT`;
- o nome salvo do contato fica oculto do Context Pack;
- memória comercial antiga fica oculta;
- resumo da oportunidade anterior fica oculto;
- quote anterior fica oculto;
- `reentry_after_idle` fica `false`;
- mensagens anteriores ao timestamp configurado ficam fora do Context Pack;
- mensagens novas continuam formando contexto normalmente durante o teste;
- nenhum dado é removido do banco.

A remoção da variável restaura o comportamento normal de retorno.

## Corte do teste

```text
SALES_TEST_FIRST_CONTACT_SINCE=2026-09-23T13:00:54.000Z
```

O corte foi configurado com `--skip-deploys`; a versão anterior ignorava a variável até o merge da PR funcional.

## Validação antes do merge

```text
typecheck: PASS
lint: PASS
tests: 91 passed / 112 skipped
preflight: PASS
format:check: PASS
git diff --check: PASS
```

Os skips dependem do banco isolado não configurado no host local.

Também há teste específico garantindo que o modo de primeiro contato só pode ser ativado junto da allowlist controlada e que nome, memória, oportunidade, quote, reentry e histórico anteriores ao corte não chegam ao Context Pack.

## GitHub

Commit funcional: `c3ce7768dded38383cd911e9b495cd038c0b95be`.

Merge da PR #160 em `main`: `1d14f632e7b47ac67f6daa6c0b4004fe318e5d02`.

## Railway

Deployment:

```text
719efdb4-5cbd-4555-b016-1ab6ae7b8834
```

Status: `SUCCESS`.

Commit publicado: `1d14f632e7b47ac67f6daa6c0b4004fe318e5d02`.

Logs confirmaram:

```text
release-migrate-and-check: database migrated and ready; 17 migrations applied
production-start: Eve agent ready
Server listening at http://127.0.0.1:8080
GET /readiness -> 200
```

## Smoke pós-deploy

```text
GET /health    -> HTTP 200 {"status":"ok"}
GET /readiness -> HTTP 200 {"status":"ready","database":"ok"}
```

Configuração efetiva:

```text
SALES_AGENT_RUNTIME=eve
AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash
SALES_WORKER_ENABLED=true
SALES_TEST_FIRST_CONTACT_SINCE=2026-09-23T13:00:54.000Z
allowlist configurada=true
```

Também foi confirmado:

- nenhum HTTP 5xx no recorte de 10 minutos após o deploy;
- tenant `pulso-controlled-test` em `ACTIVE`;
- Playbook ativo `0.4-robinson-test-20260922`;
- zero `conversation_jobs` pendentes;
- zero mensagens do ambiente controlado posteriores ao corte no momento do smoke.

O próximo inbound do contato autorizado começa, para o Sales Brain, como primeiro atendimento sem a mensagem de retorno e sem contexto anterior ao corte.
