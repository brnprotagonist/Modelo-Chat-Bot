# Deploy em produção — chaves PIX configuráveis

Data: 26/09/2026

Issue: #212

PR funcional: #213

Commit publicado: `be46851a2b66c19eddf2390918f086ace01cd32c`

## Entrega

O painel agora possui `Configurações > Pagamento > Chaves PIX`. O proprietário pode cadastrar até cinco chaves, informar tipo, rótulo e favorecido e escolher uma chave padrão.

O Playbook continua decidindo se/quando Pix é permitido e qual valor ou sinal pode ser cobrado. Somente a chave padrão ativa entra no Context Pack da Eve. Pedido explícito do cliente por dados PIX exige essa chave; sem chave configurada, o Sales Brain deve fazer handoff em vez de inventar dados.

Membros, inclusive com `APROVAR_PAGAMENTOS`, não podem alterar o destino financeiro. Platform support pode alterar somente o tenant selecionado. As mudanças são auditadas como `PAYMENT_METHODS_UPDATED`.

## Validação pré-merge

- tracer PostgreSQL efêmero: 2/2 PASS;
- lint: PASS;
- typecheck: PASS;
- suíte padrão: 105 passed / 120 skipped;
- preflight: PASS;
- format check: PASS;
- build web de produção: PASS;
- secret scan sem padrões óbvios.

Os checks do GitHub Actions não iniciaram por bloqueio externo de billing/spending limit. A PR permaneceu `MERGEABLE`; o merge autorizado usou as validações locais como gate operacional, seguindo o mesmo procedimento dos deploys recentes.

## Backend OCI

Release ativo:

```text
212-be46851a
```

A migration `0018_tenant_payment_methods.sql` foi aplicada e `release:migrate-and-check` confirmou **20 migrations** no banco de produção.

A primeira troca de symlink falhou no readiness porque o build da Eve havia produzido `.output`, mas o runtime espera `apps/eve-agent/dist/server/index.mjs`. O rollback automático restaurou imediatamente `207-cbd9dc5c`. Depois foi aplicado o passo de empacotamento já definido no repositório, copiando `.output` para `dist`, e o release novo subiu normalmente.

Estado final:

```text
pulso-api.service = active
NRestarts = 0
oci-shared-tunnel.service = active
Eve agent ready
GET /health = 200
GET /readiness = 200 / database ok
```

## Painel Cloudflare Pages

Projeto: `pulsoadm`

Deployment:

```text
b42df964-f594-4e48-8d66-c241d7324ec4
```

Source: `be46851`

URLs:

```text
https://b42df964.pulsoadm.pages.dev
https://pulsoadm.pages.dev
```

Smoke:

```text
GET / = 200
GET /api/me sem sessão = 401 esperado
bundle canônico contém "Chaves PIX", "Adicionar chave" e a restrição de proprietário
```

## Custo

Nenhum serviço pago novo foi ativado. O deploy continua na OCI gratuita + Cloudflare Pages/Tunnel + Neon/B2 já configurados. O AI Gateway só consome créditos quando há inferência.
