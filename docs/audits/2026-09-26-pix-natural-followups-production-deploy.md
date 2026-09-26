# Deploy em produção — pedidos naturais de PIX no fallback econômico

Data: 26/09/2026

Issue: #218

PR funcional: #219

Commit publicado: `297b7f09b75d0f4d931a14b931e9be7d274014e1`

## Incidente

Mesmo com uma chave PIX padrão ativa no mesmo tenant, frases reais como `onde está o pix?` e `não tem nenhum pix pra me passar?` caíam no fallback humano. Os logs mostraram que a Eve tentou falar de PIX sem repetir exatamente a chave aprovada; o guardrail bloqueou corretamente, mas o fallback não reconheceu aquelas frases como pedido de PIX.

## Correção

O detector foi unificado entre guardrail e fallback e continua 100% determinístico:

- normaliza acentos antes da análise;
- reconhece variações naturais como `onde`, `cadê`, `qual`, `tem`, `me passa/me passar`, `manda`, `envia`, `chave`;
- considera até os 3 últimos inbound para manter a intenção em follow-ups curtos;
- com chave padrão aprovada, o fallback envia chave + favorecido sem segunda inferência;
- sem chave aprovada, mantém handoff.

## Contrato de custo preservado

Nada foi alterado no runtime econômico:

```text
SALES_AGENT_RUNTIME=eve
AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash
defaultTools: false
maxInputTokensPerSession: 1
```

Portanto, o hotfix não adiciona chamada extra ao AI Gateway.

## Validação pré-merge

- frases reais do incidente: PASS;
- follow-up curto `em` depois de `onde está o pix?`: PASS;
- contrato econômico Eve: PASS;
- lint: PASS;
- typecheck: PASS;
- suíte padrão: 112 passed / 120 skipped;
- preflight: PASS;
- format: PASS;
- diff check: PASS.

Os checks do GitHub Actions não iniciaram por bloqueio externo de billing/spending limit. A PR permaneceu mergeável e o merge autorizado usou as validações locais como gate operacional.

## Produção OCI

Release ativo:

```text
218-297b7f0
```

Validação do release:

```text
pulso-api.service = active
NRestarts = 0
oci-shared-tunnel.service = active
Eve agent ready
PIX_DETECTOR = present
GET local /health = 200
GET local /readiness = 200
GET https://pulso-api.araujo.pro/health = 200
GET https://pulso-api.araujo.pro/readiness = 200 / database ok
20 migrations aplicadas e verificadas
```

Nenhuma mensagem artificial foi enviada e nenhuma inferência paga foi executada durante o smoke do deploy.
