# Pulso

A Pulso é um vendedor virtual especializado por empresa para WhatsApp. O produto atende, entende a necessidade, orienta a compra, trata objeções, conduz o próximo passo e chama uma pessoa quando a decisão exige autoridade humana.

O objetivo de conversa é simples: parecer um bom atendimento comercial de WhatsApp, não um formulário, FAQ ou central automática. O tom padrão é próximo, simpático, curto e natural. Emojis podem aparecer de forma leve quando combinarem com o momento.

## Estado atual

O Product Definition Gate está aprovado. O MVP já possui backend/webhook, banco multi-tenant, painel, mídia, memória comercial, oportunidades, orçamento com aprovação humana, handoff e evals.

O estado operacional muda mais rápido que a documentação histórica. A fonte atual são os registros datados do project-wiki, como o registro do wiki PM-20261110-ba4257f4 (Release ativa é 20261109-audit-ops-311).

Para desenvolver, siga as regras de revisão, commit e PR do project-wiki (registro do wiki PM-20261110-b75f4f59, Revisão, commit e PR seguem regras fixas). As instruções continuam versionadas neste repositório.

## Leia nesta ordem

1. [`AGENTS.md`](AGENTS.md) — regras para trabalhar no repositório.
2. [`CONTEXT.md`](CONTEXT.md) — vocabulário do domínio.
3. `memory/events/` — o que está ativo agora e o que foi superado, nos registros datados do project-wiki (por exemplo, registro do wiki PM-20261110-ba4257f4, Release ativa é 20261109-audit-ops-311).
4. Ainda em `memory/events/` — decisões de produto e arquitetura que continuam válidas (por exemplo, registro do wiki PM-20261110-b0a30437, Product Definition Gate aprovado com Playbook v0.4 liberou a implementação).
5. [`docs/product/BOT-SKELETON.md`](docs/product/BOT-SKELETON.md) e [`docs/product/SALES-ENGINE.md`](docs/product/SALES-ENGINE.md) — comportamento global do vendedor.
6. Playbook do tenant relevante. Para o piloto atual: [`docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md`](docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md).

## Como interpretar `docs/`

- `docs/product/` contém contratos atuais do produto.
- `docs/clients/` contém Playbooks e fontes específicas de cada empresa.
- `docs/engineering/` contém contratos operacionais e de implantação.
- `docs/evals/` contém cenários e evidências de qualidade.
- O histórico de pesquisa, auditoria, planos e specs vive no Git e no project-wiki em `memory/events/`. Ele não deve ser usado como instrução atual quando contradiz os registros mais recentes do wiki ou os contratos vigentes.

## Regra de produto

O Motor é reutilizável. Fatos e regras de uma empresa ficam no Playbook. Preço, desconto, pagamento, handoff e outras ações sensíveis continuam sob validação determinística e autorização do backend. O agente não ganha autoridade por parecer mais humano.
