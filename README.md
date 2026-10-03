# Pulso

A Pulso é um vendedor virtual especializado por empresa para WhatsApp. O produto atende, entende a necessidade, orienta a compra, trata objeções, conduz o próximo passo e chama uma pessoa quando a decisão exige autoridade humana.

O objetivo de conversa é simples: parecer um bom atendimento comercial de WhatsApp, não um formulário, FAQ ou central automática. O tom padrão é próximo, simpático, curto e natural. Emojis podem aparecer de forma leve quando combinarem com o momento.

## Estado atual

O Product Definition Gate está aprovado. O MVP já possui backend/webhook, banco multi-tenant, painel, mídia, memória comercial, oportunidades, orçamento com aprovação humana, handoff e evals.

O estado operacional muda mais rápido que a documentação histórica. A fonte atual é [`docs/CURRENT-STATE.md`](docs/CURRENT-STATE.md).

## Leia nesta ordem

1. [`AGENTS.md`](AGENTS.md) — regras para trabalhar no repositório.
2. [`CONTEXT.md`](CONTEXT.md) — vocabulário do domínio.
3. [`docs/CURRENT-STATE.md`](docs/CURRENT-STATE.md) — o que está ativo agora e o que foi superado.
4. [`docs/PRODUCT-DECISIONS.md`](docs/PRODUCT-DECISIONS.md) — decisões de produto e arquitetura que continuam válidas.
5. [`docs/product/BOT-SKELETON.md`](docs/product/BOT-SKELETON.md) e [`docs/product/SALES-ENGINE.md`](docs/product/SALES-ENGINE.md) — comportamento global do vendedor.
6. Playbook do tenant relevante. Para o piloto atual: [`docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md`](docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md).

## Como interpretar `docs/`

- `docs/product/` contém contratos atuais do produto.
- `docs/clients/` contém Playbooks e fontes específicas de cada empresa.
- `docs/engineering/` contém contratos operacionais e de implantação.
- `docs/evals/` contém cenários e evidências de qualidade.
- `docs/research/`, `docs/audits/`, `docs/plans/` e `docs/superpowers/` são histórico/evidência. Eles não devem ser usados como instrução atual quando contradizem `docs/CURRENT-STATE.md` ou os contratos vigentes.

## Validação e operação

- [Validação local](docs/engineering/LOCAL-VALIDATION.md): ferramentas, bancos descartáveis e comandos equivalentes aos checks da CI.
- [Runbook OCI](ops/RUNBOOK.md): release, readiness, rollback e recuperação.
- [Checklist do piloto real](docs/GO-LIVE-CHECKLIST.md): responsáveis e evidências necessários antes do go-live.

## Regra de produto

O Motor é reutilizável. Fatos e regras de uma empresa ficam no Playbook. Preço, desconto, pagamento, handoff e outras ações sensíveis continuam sob validação determinística e autorização do backend. O agente não ganha autoridade por parecer mais humano.
