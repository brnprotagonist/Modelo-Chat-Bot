# Modelo Chat Bot

Modelo reutilizável de chatbot comercial para WhatsApp, com foco em atendimento imediato, linguagem humanizada, esclarecimento de dúvidas, condução da conversa para venda e qualificação automática de leads.

## Status

Projeto em fase de design técnico. A arquitetura principal foi escolhida: WhatsApp Cloud API + backend próprio + IA + PostgreSQL/Supabase + painel próprio. Nenhuma implementação do chatbot foi iniciada ainda.

## Objetivo principal

Criar uma base de chatbot que possa ser adaptada para diferentes clientes e negócios, com quatro responsabilidades centrais:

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

- [`docs/WORKFLOW.md`](docs/WORKFLOW.md) — workflow oficial do projeto usando as skills do Matt Pocock + Ponytail.

- [`docs/REQUISITOS.md`](docs/REQUISITOS.md) — requisitos funcionais e comportamentais atuais.
- [`docs/DECISOES-PENDENTES.md`](docs/DECISOES-PENDENTES.md) — decisões de arquitetura e pontos ainda não definidos.
- [`docs/superpowers/specs/2026-08-22-modelo-chat-bot-architecture-design.md`](docs/superpowers/specs/2026-08-22-modelo-chat-bot-architecture-design.md) — especificação técnica da arquitetura aprovada.
