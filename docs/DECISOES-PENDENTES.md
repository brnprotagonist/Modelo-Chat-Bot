# Decisões pendentes antes da implementação

## 1. Canal e integração com WhatsApp

Definir se o produto usará prioritariamente:

- WhatsApp Business Platform / Cloud API oficial da Meta;
- um BSP/inbox comercial;
- ou uma integração baseada em WhatsApp Web, como Evolution API, apenas quando existir uma necessidade específica que justifique os riscos e limitações.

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
