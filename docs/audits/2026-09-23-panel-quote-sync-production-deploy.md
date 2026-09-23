# Deploy em produção — sincronização do painel e Solicitação de Orçamento

Data: 23/09/2026
Issue: #174
PR: #175

## Problema

O painel exibia uma conversa aberta com histórico divergente da lista e mantinha o card de orçamento em `Em dia` mesmo quando a decisão comercial persistida já era `REQUEST_QUOTE` com todos os campos obrigatórios preenchidos.

A causa do orçamento era uma condição frágil no worker: além de `REQUEST_QUOTE` e zero campos faltando, o código exigia literalmente `commercial_stage === QUOTE_READY`. Em produção, o modelo usava textos descritivos como `Orçamento em andamento, aguardando prévia humana`, então a solicitação válida era descartada.

A divergência do histórico vinha de a lista usar a mensagem mais recente enquanto o detalhe da conversa limitava a consulta antes de escolher a janela mais nova.

## Correção publicada

- `REQUEST_QUOTE` + `missing_required_fields.length === 0` cria Solicitação de Orçamento sem depender de string mágica de estágio;
- campos obrigatórios faltando continuam bloqueando orçamento;
- o detalhe da conversa busca as 100 mensagens mais recentes e as devolve em ordem cronológica;
- o resumo comercial fica em um único parágrafo com até três fatos essenciais;
- polling de conversas, Action Center e conversa aberta continua em aproximadamente 3 segundos;
- Conversation Lock, idempotência, tenant isolation e o runtime direto de uma geração da issue #180 foram preservados.

## Validação antes do merge

Após sincronizar a branch com `main` atual:

```text
quote-readiness: 3/3 PASS
workspace typecheck: PASS
workspace lint: PASS
production web build: PASS
preflight: PASS
format check: PASS
repository tests: 99 passed / 115 skipped por dependências externas
0 falhas
```

Os checks do GitHub Actions não iniciaram por bloqueio externo de Billing/spending limit da conta. A anotação do GitHub informou que os jobs não foram iniciados.

## GitHub

Merge da PR #175 em `main`:

```text
02fac6518d08306088d8b9995168f2311efa9390
```

A issue #174 foi fechada pelo merge.

## Backend Railway

Serviço:

```text
@pulso/api
```

Deployment:

```text
ac13a056-5e3e-4f00-b25f-6790f249d894
```

Status:

```text
SUCCESS
```

Startup confirmado:

```text
release-migrate-and-check: database migrated and ready; 17 migrations applied
production-start: SALES_AGENT_RUNTIME=eve ignored because ALLOW_AGENTIC_SALES_RUNTIME=1 was not explicitly set; using direct one-call sales runtime
```

Smoke público:

```text
GET /health    -> HTTP 200 {"status":"ok"}
GET /readiness -> HTTP 200 {"status":"ready","database":"ok"}
HTTP 5xx no recorte pós-deploy: nenhum observado
```

## Painel Cloudflare Pages

Projeto canônico:

```text
pulsoadm
```

Deployment:

```text
ba92ea80-6040-46f5-9ea5-e67890dacb4d
```

Source:

```text
02fac65
```

URLs:

```text
https://ba92ea80.pulsoadm.pages.dev
https://pulsoadm.pages.dev
```

O build foi gerado com:

```text
VITE_API_BASE_URL=https://pulsoadm.pages.dev
```

A URL canônica respondeu HTTP 200 e serviu os assets novos:

```text
/assets/index-CKb4_fWT.js
/assets/index-BIxPCjeF.css
```

O bundle canônico contém as strings da versão nova para resumo curto, card de orçamento e takeover.

## Recuperação da solicitação anterior ao fix

A conversa mostrada no teste do proprietário tinha uma decisão persistida anterior ao deploy com:

```text
proposed_action = REQUEST_QUOTE
missing_required_fields = 0
commercial_stage = Orçamento em andamento, aguardando prévia humana
quote request pendente = não
```

Como o bug antigo já tinha consumido essa decisão, o deploy não a recriaria retroativamente. Foi executada uma recuperação idempotente pelo mesmo `ensureQuoteRequest` usado pelo worker, usando apenas os dados já persistidos e sem nova chamada ao modelo.

Resultado:

```text
quote request = eb5cb2a8-df3e-45a2-af3c-8757de235fe1
status = PENDING
actionable pendency = OPEN
```

Nenhum crédito de IA foi consumido nessa recuperação.
