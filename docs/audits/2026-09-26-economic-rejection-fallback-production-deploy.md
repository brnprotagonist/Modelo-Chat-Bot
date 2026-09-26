# Deploy em produção — fallback econômico após rejeição de guardrail

Data: 26/09/2026

Issue: #215

PR funcional: #216

Commit publicado: `000c5787df946067be1bf2336349b585e144755a`

## Incidente

Uma mensagem inbound foi recebida normalmente e a conversa permaneceu `AI_ACTIVE`. A Eve executou uma única inferência, mas a resposta foi rejeitada pelo guardrail por conter preço/desconto não aprovado. O job foi finalizado sem retry para evitar gasto repetitivo, o que deixou o cliente sem resposta naquele turno.

## Correção

O worker mantém o mesmo limite econômico e não faz segunda inferência após `RejectedDecisionError`. Em vez de silêncio:

- pedido explícito de PIX com chave aprovada recebe chave + favorecido por fallback determinístico;
- demais rejeições comerciais recebem uma mensagem curta de handoff e criam pendência humana;
- o fallback passa pelos mesmos guardrails determinísticos antes do envio.

## Contrato de custo preservado

Produção continua com:

```text
SALES_AGENT_RUNTIME=eve
ALLOW_AGENTIC_SALES_RUNTIME=1
SALES_WORKER_ENABLED=true
AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash
```

O agente Eve permanece com:

```text
defaultTools: false
maxInputTokensPerSession: 1
```

Portanto, uma rejeição de guardrail não dispara uma segunda chamada ao modelo.

## Validação antes do merge

- fallback PIX unitário: PASS;
- tracer PostgreSQL: 1 chamada ao decider -> rejeição comercial -> 1 fallback determinístico enviado: PASS;
- contrato de modo econômico: PASS;
- lint: PASS;
- typecheck: PASS;
- suíte padrão: 106 passed / 120 skipped;
- preflight: PASS;
- format: PASS;
- diff check: PASS.

Os checks do GitHub Actions não iniciaram por bloqueio externo de billing/spending limit. A PR estava `MERGEABLE` e o merge autorizado usou a validação local como gate operacional.

## Produção OCI

Release ativo:

```text
215-000c578
```

Validação do release:

```text
pulso-api.service = active
NRestarts = 0
oci-shared-tunnel.service = active
Eve agent ready
GET local /health = 200
GET local /readiness = 200
GET https://pulso-api.araujo.pro/health = 200
GET https://pulso-api.araujo.pro/readiness = 200 / database ok
20 migrations aplicadas e verificadas
```

Nenhuma mensagem artificial foi enviada e nenhuma inferência paga foi executada durante o smoke de deploy. O próximo teste deve ser feito por uma conversa real no WhatsApp.
