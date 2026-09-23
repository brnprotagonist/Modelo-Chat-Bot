# Deploy do ritmo humano no WhatsApp — 23/09/2026

Issue: #156.
PR funcional: #157.

## Objetivo

Publicar o reset de consenso do repositório e o refinamento do vendedor Eve para mensagens de WhatsApp mais humanas, curtas e divididas em bolhas naturais.

## Regras de conversa publicadas

- uma fala simples pode ficar em uma bolha curta;
- reação ou explicação seguida de pergunta prefere duas bolhas curtas;
- máximo de 140 caracteres por bolha no contrato do Motor;
- travessão é bloqueado antes do envio ao cliente;
- bolha com vários pontos finais entra em reparo;
- o bot não coloca ponto no fim de toda mensagem por obrigação;
- handoff continua em uma única mensagem curta;
- emoji continua leve e contextual;
- desconto não repete percentual pedido antes de aprovação;
- comprovante recebido não confirma pagamento;
- conflito de conhecimento bloqueante exige handoff coerente.

## Redução do Eve

Durante os evals foi identificado que o Eve ainda expunha ferramentas padrão que a Pulso não usa. O modelo chegou a tentar `bash`, gerando erro de sandbox e latência sem utilidade para o vendedor.

A configuração publicada usa `defaultTools: false` e reativa somente `load_skill`.

Inspeção com `eve info` antes do merge:

```text
tools: [load_skill]
skills: [closing, discovery, human-whatsapp, objections, returning-customer]
```

## Validação antes do merge

Validação local final:

```text
typecheck: PASS
lint: PASS
tests: 89 passed / 112 skipped
preflight: PASS
format:check: PASS
git diff --check: PASS
```

Os skips dependem do banco isolado não configurado no host local.

### Replays com Eve + DeepSeek

Modelo: `deepseek/deepseek-v4.1-flash`.

O primeiro replay completo do novo ritmo executou 17 cenários e revelou seis pontos que precisavam de correção. Essa rodada foi preservada em:

- `docs/evals/results/2026-09-23-robinson-eve-human-rhythm-model-evals.json`;
- `docs/evals/results/2026-09-23-robinson-eve-human-rhythm-model-evals.md`.

Depois das correções, os seis cenários foram reexecutados. Cinco passaram e RR-011 ainda precisou de ajuste de tamanho:

- `docs/evals/results/2026-09-23-robinson-eve-human-rhythm-recheck-model-evals.json`;
- `docs/evals/results/2026-09-23-robinson-eve-human-rhythm-recheck-model-evals.md`.

RR-011 foi ajustado para duas bolhas curtas e passou no replay final isolado:

- `docs/evals/results/2026-09-23-robinson-eve-human-rhythm-warranty-model-evals.json`;
- `docs/evals/results/2026-09-23-robinson-eve-human-rhythm-warranty-model-evals.md`.

As falhas intermediárias ficaram versionadas para preservar a evidência do processo.

## GitHub

Commit final da branch: `3161e7e0eb40dabe67df95b44db57da0f43d9702`.

Merge da PR #157 em `main`: `2a7f13da04aeb29c4575ff1f33b0028b97d326b7`.

Os jobs do GitHub Actions continuam bloqueados externamente por Billing/spending limit da conta. A validação local completa foi executada antes do merge.

## Railway

Deployment:

```text
c78ac957-4cfe-4f95-a2f1-6c8288757bbe
```

Status: `SUCCESS`.

Commit publicado: `2a7f13da04aeb29c4575ff1f33b0028b97d326b7`.

Logs confirmaram:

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

Configuração efetiva verificada:

```text
SALES_AGENT_RUNTIME=eve
AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash
SALES_WORKER_ENABLED=true
EVE_AGENT_URL=http://127.0.0.1:3002
```

Também foi confirmado:

- nenhum HTTP 5xx no recorte de 10 minutos após o deploy;
- tenant `pulso-controlled-test` em `ACTIVE`;
- Playbook ativo `0.4-robinson-test-20260922`;
- zero `conversation_jobs` pendentes no momento do smoke.

O número controlado da Pulso ficou pronto para teste manual no WhatsApp com o novo ritmo de mensagens.
