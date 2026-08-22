# Decisões de arquitetura

## 1. Arquitetura principal — DECIDIDA

**Decisão aprovada em 22/08/2026:** seguir com a arquitetura da opção 1.

Base oficial do produto:

- **Canal:** WhatsApp Business Platform / Cloud API oficial da Meta.
- **Backend:** aplicação própria, responsável por webhooks, regras de negócio, orquestração da IA e integrações.
- **IA:** camada própria de orquestração para atendimento, vendas, memória e classificação.
- **Dados:** PostgreSQL, com Supabase como opção preferencial de infraestrutura gerenciada no início.
- **Painel:** dashboard próprio para conversas, leads, classificação, handoff e gestão por empresa.
- **Estratégia:** arquitetura preparada para multiempresa, mantendo isolamento de dados e configuração por cliente.

Integrações baseadas em WhatsApp Web, como Evolution API, não fazem parte da arquitetura principal e só serão consideradas futuramente se houver uma necessidade específica.

## 2. Onde a classificação do lead será exibida

Desejo do produto: o proprietário deve visualizar claramente se o contato é quente, morno ou frio.

Precisamos decidir entre:

- classificação armazenada no CRM/inbox do sistema;
- painel próprio integrado ao WhatsApp;
- sincronização com algum provedor que suporte etiquetas;
- tentativa de utilizar etiquetas do próprio WhatsApp Business quando tecnicamente viável.

## 3. Arquitetura de IA

Definir:

- modelo de linguagem;
- estratégia de memória de conversa;
- base de conhecimento por cliente;
- regras para respostas comerciais;
- mecanismo de classificação de leads;
- regras de segurança contra alucinações;
- política de handoff humano.

## 4. Stack e hospedagem

Definir stack visando baixo custo inicial, simplicidade para replicação entre clientes e facilidade de manutenção.

## 5. MVP

Antes de desenvolver a plataforma completa, definir um MVP com um único negócio piloto, validar atendimento, classificação e handoff e só então transformar em modelo multi-cliente.
