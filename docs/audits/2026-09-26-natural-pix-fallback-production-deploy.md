# Deploy em produção — fallback PIX mais natural

Data: 26/09/2026

Issue: #221

PR funcional: #222

Commit publicado: `2a38fa1aefb7bba32f4acc14156610e4e18ac9bb`

## Mudança

O fallback PIX deixou de enviar duas bolhas mecânicas (`Chave Pix:` e `Favorecido:`) e passou a enviar uma única mensagem curta e natural:

```text
Claro! A chave Pix é <chave>, em nome de <favorecido>. Quando fizer o sinal, me manda o comprovante por aqui
```

A mensagem continua usando exclusivamente os dados aprovados em `payment.pix`, não inventa valor, não confirma pagamento e não dispara uma segunda inferência.

## Validação pré-merge

- fallback PIX focado: 2/2 PASS;
- contrato econômico Eve: PASS;
- lint: PASS;
- typecheck: PASS;
- suíte padrão: 112 passed / 120 skipped;
- preflight: PASS;
- format: PASS;
- diff check: PASS.

Os checks do GitHub Actions não iniciaram por bloqueio externo de billing/spending limit. A PR estava mergeável e o merge autorizado usou a validação local como gate operacional.

## Produção OCI

Release ativo:

```text
221-2a38fa1
```

Validação:

```text
pulso-api.service = active
NRestarts = 0
oci-shared-tunnel.service = active
Eve agent ready
NATURAL_PIX_FALLBACK = present
GET local /health = 200
GET local /readiness = 200
GET https://pulso-api.araujo.pro/health = 200
GET https://pulso-api.araujo.pro/readiness = 200 / database ok
20 migrations aplicadas e verificadas
```

Contrato econômico confirmado no release:

```text
SALES_AGENT_RUNTIME=eve
AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash
defaultTools: false
maxInputTokensPerSession: 1
```

Nenhuma mensagem artificial foi enviada e nenhuma inferência paga foi executada durante o smoke do deploy.
