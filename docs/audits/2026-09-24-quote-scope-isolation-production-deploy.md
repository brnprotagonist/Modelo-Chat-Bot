# Deploy em produção — isolamento do escopo de oportunidade e orçamento

Data: 24/09/2026
Issue: #184
PR: #185

## Problema confirmado

O modo de primeiro atendimento já removia do Context Pack nome, memória, resumo, quote e mensagens anteriores ao recorte configurado em `SALES_TEST_FIRST_CONTACT_SINCE`.

Mesmo assim, depois da decisão da IA, `upsertOpportunityQualification` fazia merge da decisão nova com o `summary` antigo da oportunidade aberta. Isso reintroduzia no banco e no snapshot do orçamento fatos que a IA atual não havia recebido, como `business_segment = Oficina mecânica`, `current_process` e simulações antigas.

A evidência de produção mostrou a diferença com clareza:

- decisão persistida atual: somente fatos ligados à tapeçaria, peça 40x50, troca de tecido/espuma, Maitinga, foto e etapa aguardando prévia;
- `opportunities.summary`: ainda continha dezenas de fatos de testes anteriores;
- `quote_requests.scope_snapshot`: herdava o mesmo material antigo e o exibia no painel.

## Correção

A PR #185 faz o recorte temporal valer também na persistência da oportunidade.

Quando existe `scopeStartedAt` e a oportunidade aberta começou antes desse instante:

- fatos da oportunidade são reiniciados a partir da decisão atual;
- updates da oportunidade são reiniciados a partir da decisão atual;
- histórico de sinais é reiniciado a partir dos sinais atuais;
- objeção derivada antiga deixa de contaminar o escopo;
- memória comercial persistente é preservada;
- `started_at` avança para o início do novo escopo;
- oportunidades novas criadas no modo de primeiro atendimento já nascem com esse `started_at`;
- o snapshot e fingerprint de orçamento passam a derivar do resumo limpo.

O histórico bruto de mensagens não é apagado.

## Validação antes do merge

```text
pnpm typecheck: PASS
pnpm lint: PASS
pnpm format:check: PASS
pnpm preflight: PASS
pnpm test: 101 passed / 115 skipped / 0 failed
git diff --check: PASS
```

Foi adicionada regressão que reproduz fatos de `Oficina mecânica` e `Triagem mecânica` em um resumo antigo e prova que eles não sobrevivem ao reset de escopo.

Os checks do GitHub Actions não iniciaram por bloqueio externo de Billing/spending limit da conta. A anotação do GitHub confirmou que os jobs não foram iniciados.

## GitHub

Merge da PR #185:

```text
a2de70364fd30bbdaa34e2cda96f7440b134870c
```

## Railway

Deployment:

```text
6463f60c-c77b-432e-afcb-5567d39327b1
```

Status:

```text
SUCCESS
```

Smoke:

```text
GET /health    -> HTTP 200
GET /readiness -> HTTP 200
HTTP 5xx no recorte pós-deploy: nenhum observado
```

O startup continuou confirmando o runtime econômico:

```text
production-start: SALES_AGENT_RUNTIME=eve ignored because ALLOW_AGENTIC_SALES_RUNTIME=1 was not explicitly set; using direct one-call sales runtime
```

Modelo operacional preservado:

```text
deepseek/deepseek-v4.1-flash
```

## Limpeza retroativa da oportunidade atual

A conversa afetada estava em `HUMAN_ACTIVE`, então nenhuma nova geração foi necessária ou desejada.

A oportunidade e a quote request pendente foram corrigidas em uma transação usando a última `SalesTurnDecision` já persistida e válida.

Antes:

```text
started_at = 2026-09-03T21:08:52.154Z
quote status = PENDING
scope continha fatos de oficina mecânica, contratos, imobiliária e outros testes antigos
```

Depois:

```text
started_at = 2026-09-23T13:00:54.000Z
quote status = PENDING
actionable pendency = OPEN
facts = etapa_atual, foto_enviada, localizacao, peca, servico_desejado
updates = peca, proximo_passo, quote_requested, stage
```

O escopo final contém apenas dados coerentes com o atendimento atual da Robinson & Robinson:

- peça: Estofado 40x50;
- serviço: troca de tecido e espuma;
- localização: Maitinga, Bertioga;
- foto enviada;
- cliente aguardando prévia de valor.

Nenhuma chamada de IA foi feita para a limpeza retroativa e nenhum crédito do AI Gateway foi consumido por essa operação.
