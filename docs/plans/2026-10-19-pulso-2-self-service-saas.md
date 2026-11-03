# Pulso 2.0 — Plataforma SaaS autoconfigurável

> Atualização de prioridade em 03/11/2026: o proprietário determinou conciliar e reformar primeiro as funções existentes, depois Automações/Integrador e somente então atendimento/equipe, assinaturas e consumo. O checklist abaixo preserva o planejamento de outubro e não representa o estado de entrega atual. Consultar a [conciliação funcional vigente](../product/FUNCTIONAL-RECONCILIATION.md) e `docs/CURRENT-STATE.md`; Meu Assistente e Kanban já possuem aceite, coexistência continua em standby.
Data: 2026-10-19
Status: proposta de produto para discussão na issue #244; não autoriza deploy ou alterações no piloto.

## Visão e objetivo
A Pulso deve ter a mesma abrangência funcional do BotConversa, sem copiar seu código, marca ou interface, aproveitando a configuração guiada de assistentes da Blip. O fundador deve atuar principalmente em distribuição, aquisição de clientes e crescimento, enquanto o usuário contrata, configura, testa, ativa, opera e paga o produto com mínima intervenção da equipe Pulso.

Autonomia não elimina obrigações de suporte a incidentes, segurança, exigências da Meta e conciliação financeira. A experiência deve tratar exceções com transparência.

## Ativos atuais a preservar
- Cloud API oficial da Meta, webhooks e inbox; multi-tenant Neon e autenticação por membership.
- Motor comercial, IA econômica, qualificação, memória, contexto, orçamentos, pagamentos, handoff e guardrails.
- CRM atual, contatos, funil, métricas, painel e estrutura de equipe.
- Playbooks versionados, fontes aprovadas e testes/evals.
A arquitetura vigente é definida em docs/CURRENT-STATE.md; não recriar backend por cliente.

## Meu Assistente (primeira entrega)
- Perfil com exatamente três estilos: Simpático e próximo; Profissional e objetivo; Descontraído e acolhedor.
- Campo livre para o cliente escrever o objetivo, com sugestões iniciais editáveis de orçamento, agendamento ou atendimento.
- Configuração estruturada de nome, função, saudação, horários, mensagem de ausência, ações permitidas, campos a coletar e handoff.
- Base de conhecimento editável por tenant: produtos/serviços, preços autorizados, perguntas frequentes, localização, horários, políticas e documentos.
- Rascunho; simulação real isolada das conversas de clientes; verificações automáticas; publicação versionada; rollback autorizado.
- Objetivo escrito pelo cliente não se sobrepõe à autoridade do Motor nem habilita integrações inexistentes. Validar o texto e alertar quando a ação pedida exigir um recurso ainda indisponível.

## Checklist priorizado
### P0 — Autoconfiguração
- [ ] Reorganizar navegação em Visão Geral, Conversas, Contatos, CRM, Meu Assistente, Automações, Integrador, Campanhas, Relatórios e Configurações (itens futuros podem permanecer ocultos).
- [ ] Meu Assistente com perfil fixo e objetivo livre.
- [ ] Editor de conhecimento.
- [ ] Transformar Playbooks em configurações self-service.
- [ ] Simulador real e isolado.
- [ ] Publicação segura, versões e rollback.

### P1 — Operação sem desenvolvedor
- [ ] Campos personalizados e etiquetas.
- [ ] Funil de oportunidades configurável, sem transformar estágio visual em confirmação de venda.
- [ ] Onboarding guiado de empresa e conexão WhatsApp oficial.
- [ ] Departamentos, distribuição de atendimento e respostas rápidas.
- [ ] Integração inicial: Origem -> Gatilho -> Ação, autenticação tenant-scoped, mapeamento de dados, testes, logs, falhas, reprocessamento idempotente e limites.
- [ ] Automações simples com gatilho, condição e ação.
- [ ] Ajuda no próprio painel e suporte de primeiro nível.

### P2 — SaaS e marketing
- [ ] Planos, assinaturas, cobrança recorrente, suspensão e reativação regularizadas.
- [ ] Custos de IA/Meta, uso e limites por tenant, alertas de consumo.
- [ ] Modelos de configuração e fluxos reutilizáveis.
- [ ] Campanhas de entrada por link/QR e atribuição de leads.
- [ ] WhatsApp Flows e coleta estruturada no canal.
- [ ] Sequências e transmissões somente após aprovação específica de produto, consentimento, opt-out, templates, políticas da Meta e orçamento de custos.

### P3 — Expansão avançada
- [ ] Construtor visual completo de fluxos.
- [ ] Catálogo amplo de integrações e conectores.
- [ ] Agente auxiliar para configuração e automação.
- [ ] Recursos avançados de segmentos, API/MCP e aplicativos nativos conforme demanda validada.

As quatro opções anteriormente adiadas (biblioteca completa, construtor, galeria ampla de integrações, editor visual avançado) fazem parte da visão de longo prazo, não da primeira entrega.

## Integrador — primeiro recorte recomendado
Um mecanismo reutilizável para webhooks, Google Planilhas, Google Agenda e serviços financeiros após validação de requisitos. Registrar credenciais com segurança, aprovar ações sensíveis, observar custos por tenant, impedir duplicidade de cobrança/eventos e oferecer histórico e tentativas seguras. Não construir conectores de dezenas de apps antes de validar a base.

## Jornada do cliente
Conhece planos -> assina -> cria empresa -> configura conhecimento e assistente -> conecta WhatsApp oficialmente -> testa -> publica -> acompanha CRM e atendimento -> ativa integrações -> consulta consumo/assinatura e atualiza por conta própria.

## Critérios de aceitação
1. Proprietário configura, simula e publica sem edição manual de código, Markdown ou banco.
2. Dados, segredos e integrações isolados por tenant, permissões verificadas no backend.
3. Simulação não altera conversas reais nem conhecimento publicado.
4. Objetivo livre não permite inventar preço, prazo, pagamento, disponibilidade ou confirmação de venda.
5. Ações externas críticas são auditáveis e idempotentes.
6. Publicação e rollback são versionados e verificáveis.
7. Assinaturas, consumo e erros têm estados visíveis e caminhos de resolução.
8. Pilotos e regras atuais de segurança/comercial permanecem intactos.
9. Nenhuma campanha outbound será adicionada ao MVP atual sem nova aprovação específica.
10. Implementação por tickets verticais e validação antes de qualquer rollout.

## Ordem técnica da primeira fatia
Editar nome, estilo e objetivo -> persistir rascunho por empresa -> validar -> simular -> publicar -> verificar rollback. Depois ampliar o editor para conhecimento e os demais módulos.

## Fontes e referências
- Issue #244: https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/244
- AGENTS.md, CONTEXT.md, docs/CURRENT-STATE.md, docs/PRODUCT-DEFINITION-GATE.md e docs/product/ADMIN-PANEL.md
- https://botconversa.com.br/
- https://ajuda.botconversa.com.br/
- https://www.blip.ai/blip-go/

O inventário de funcionalidades do concorrente deverá ser revalidado por fonte oficial antes de cada ticket; não alegar paridade antes dos testes.
