# Modelo Chat Bot

Modelo reutilizável de chatbot comercial para WhatsApp, com foco em atendimento imediato, linguagem humanizada, esclarecimento de dúvidas, condução da conversa para venda e qualificação automática de leads.

## Status

A definição do MVP está pronta para o Product Definition Gate. O Playbook v0.4 da Robinson & Robinson foi aprovado pelo proprietário em 28/08/2026 e o Product Definition Gate está **APROVADO**. O projeto está liberado para spec, tickets verticais, implementação e testes, conforme `docs/PRODUCT-DEFINITION-GATE.md`. A arquitetura-base está definida: Meta WhatsApp Cloud API + backend no Railway + OpenAI GPT-5.6 Luna como modelo inicial + Neon PostgreSQL + Neon Managed Better Auth + Cloudflare Pages/R2/DNS + painel próprio.

## Objetivo principal

Criar um vendedor virtual reutilizável que possa ser especializado para cada cliente/empresa a partir de um modelo estruturado, com quatro responsabilidades centrais:

1. Responder o cliente imediatamente no WhatsApp.
2. Sanar dúvidas de maneira natural e humanizada.
3. Conduzir a conversa adiante, apresentando produtos/serviços e buscando conversão em venda.
4. Classificar automaticamente o nível de interesse do contato para priorização do atendimento humano.

## Classificação de leads

- **Lead quente:** demonstrou interesse real de compra, intenção de avançar, solicitar orçamento, fechar pedido, contratar, agendar ou realizar alguma ação comercial equivalente.
- **Lead morno:** demonstrou interesse no produto/serviço, mas ainda sem intenção clara de compra ou avanço comercial imediato.
- **Lead frio:** procurou principalmente para tirar dúvidas, sem avanço relevante na conversa e sem demonstração clara de intenção de compra.

## Visão do atendimento

O bot não deve funcionar apenas como FAQ. Ele deve manter contexto, entender a intenção do cliente, responder de forma natural, fazer perguntas úteis, identificar oportunidades comerciais e encaminhar a conversa para uma próxima ação concreta sempre que fizer sentido.

O proprietário do negócio precisa conseguir identificar facilmente quais conversas merecem maior atenção, especialmente os leads quentes.

## Documentação

- [`AGENTS.md`](AGENTS.md) — regras operacionais do repositório para produto, implementação, testes e Git.
- [`CONTEXT.md`](CONTEXT.md) — glossário canônico do domínio.
- [`docs/PRODUCT-DEFINITION-GATE.md`](docs/PRODUCT-DEFINITION-GATE.md) — gate de produto aprovado em 28/08/2026.
- [`docs/specs/2026-08-28-pulso-mvp-pilot.md`](docs/specs/2026-08-28-pulso-mvp-pilot.md) — spec oficial pós-gate para o MVP e piloto Robinson & Robinson.
- [`docs/WORKFLOW.md`](docs/WORKFLOW.md) — workflow oficial do projeto usando as skills do Matt Pocock + Ponytail.
- [`docs/SAAS-BOOTSTRAP.md`](docs/SAAS-BOOTSTRAP.md) — infraestrutura oficial do piloto baseada na PR #40.
- [`docs/product/ADMIN-PANEL.md`](docs/product/ADMIN-PANEL.md) — contrato visual e funcional aprovado do Painel ADM.
- [`docs/product/ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md`](docs/product/ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md) — mapa pré-gate para implementar o painel depois da spec/tickets.
- [`docs/PILOT.md`](docs/PILOT.md) — fonte de verdade consolidada do primeiro piloto, status, governança de acesso e critérios de validação.
- [`docs/GO-LIVE-CHECKLIST.md`](docs/GO-LIVE-CHECKLIST.md) — checklist ordenado do que falta para colocar o primeiro piloto em funcionamento.
- [`docs/engineering/OPERATIONS-READINESS.md`](docs/engineering/OPERATIONS-READINESS.md) — contrato pré-gate de ambientes, secrets, deploy, rollback, backup e observabilidade.
- [`docs/engineering/META-WHATSAPP-ONBOARDING.md`](docs/engineering/META-WHATSAPP-ONBOARDING.md) — checklist para conectar os ativos reais da Robinson & Robinson depois do runtime aprovado.
- [`.env.example`](.env.example) — contrato semântico de configuração, sem valores secretos.

- [`docs/REQUISITOS.md`](docs/REQUISITOS.md) — requisitos funcionais e comportamentais atuais.
- [`docs/product/QUOTE-APPROVAL.md`](docs/product/QUOTE-APPROVAL.md) — fluxo padrão do motor para orçamento com aprovação humana e retomada da IA.
- [`docs/product/CLOSE-ENGINE.md`](docs/product/CLOSE-ENGINE.md) — fluxo pós-orçamento, cobrança Pix e verificação humana de pagamento.
- [`docs/product/PRIVACY-RETENTION.md`](docs/product/PRIVACY-RETENTION.md) — política aprovada de minimização, retenção e pedidos de privacidade.
- [`docs/product/PRIVACY-NOTICE.md`](docs/product/PRIVACY-NOTICE.md) — aviso curto padrão de privacidade para o atendimento do MVP.
- [`docs/product/PILOT-METRICS.md`](docs/product/PILOT-METRICS.md) — scorecard aprovado para medir resultado comercial, qualidade e custo do piloto.
- [`docs/product/ACCESS-CONTROL.md`](docs/product/ACCESS-CONTROL.md) — permissões granulares do proprietário/equipe aprovadas para o primeiro piloto.
- [`docs/superpowers/specs/2026-08-22-privacy-retention-pilot-metrics-design.md`](docs/superpowers/specs/2026-08-22-privacy-retention-pilot-metrics-design.md) — design técnico aprovado para lifecycle de dados e medição do piloto.
- [`docs/product/SALES-ENGINE.md`](docs/product/SALES-ENGINE.md) — comportamento aprovado do Vendedor Consultivo Adaptativo para o MVP.
- [`docs/product/BOT-SKELETON.md`](docs/product/BOT-SKELETON.md) — esqueleto padrão herdado por todos os bots, incluindo o sistema Sales Brain Eval-Driven de evolução do vendedor.
- [`docs/product/PLAYBOOK-SPECIALIZATION.md`](docs/product/PLAYBOOK-SPECIALIZATION.md) — processo de especialização do esqueleto com dados de cada contratante.
- [`docs/templates/PLAYBOOK-COMERCIAL.md`](docs/templates/PLAYBOOK-COMERCIAL.md) — template padrão de Playbook para novos clientes.
- [`docs/DECISOES-PENDENTES.md`](docs/DECISOES-PENDENTES.md) — histórico consolidado de decisões e bloqueios residuais do produto.
- [`docs/superpowers/specs/2026-08-22-modelo-chat-bot-architecture-design.md`](docs/superpowers/specs/2026-08-22-modelo-chat-bot-architecture-design.md) — especificação técnica da arquitetura aprovada.
- [`docs/superpowers/specs/2026-08-22-multimodal-sales-core-design.md`](docs/superpowers/specs/2026-08-22-multimodal-sales-core-design.md) — design aprovado da base de conhecimento, áudio, imagem, documentos, guardrails e decisão estruturada do MVP.

- [`docs/research/2026-08-22-ai-provider-and-infrastructure.md`](docs/research/2026-08-22-ai-provider-and-infrastructure.md) — pesquisa e decisão inicial sobre IA, banco e infraestrutura.

- [`docs/research/2026-08-22-complete-bot-skeleton-knowledge-multimodal.md`](docs/research/2026-08-22-complete-bot-skeleton-knowledge-multimodal.md) — pesquisa de base de conhecimento, multimodalidade, guardrails, privacidade e operação para completar o esqueleto.

- [`docs/research/2026-08-22-post-quote-and-admin-panel.md`](docs/research/2026-08-22-post-quote-and-admin-panel.md) — pesquisa e proposta para Close Engine, pós-orçamento e painel mínimo orientado a ações.

- [`docs/research/2026-08-22-privacy-retention-and-pilot-metrics.md`](docs/research/2026-08-22-privacy-retention-and-pilot-metrics.md) — pesquisa e proposta enxuta para privacidade, retenção e scorecard do piloto.

## Clientes piloto

- [`docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md`](docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md) — Playbook Comercial consolidado da Tapeçaria Robinson & Robinson.

- [`docs/clients/tapecaria-robinson-robinson/OWNER-AUDIO-REVIEW-2026-08-25.md`](docs/clients/tapecaria-robinson-robinson/OWNER-AUDIO-REVIEW-2026-08-25.md) — consolidação dos áudios 1–7, decisões operacionais e perfil de voz do proprietário.

- [`docs/research/2026-08-22-sales-ai-training-and-conversion.md`](docs/research/2026-08-22-sales-ai-training-and-conversion.md) — pesquisa sobre treinamento contínuo de IA de vendas, evals e estratégias de conversão.
