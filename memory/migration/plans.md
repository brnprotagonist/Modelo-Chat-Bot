# Candidatos: plans

Candidatos extraídos dos 11 arquivos `.md` de `docs/plans/`, `docs/handoffs/` e `docs/archive/` lidos em 10/11/2026 (planos do MVP, roadmap, Pulso 2.0, simulador do assistente, CRM, Kanban, repasse do Gate/Neon e arquivo do Gate OCI).

### MVP entregue em tickets verticais, um por sessão

- kind: decision
- true_on: 2026-08-28
- sources: issue #46, brnprotagonist/Modelo-Chat-Bot@cd5fb66
- supersedes: none
- tags: processo, tickets, mvp

Em 28/08/2026 o MVP foi aprovado e publicado como 16 tickets verticais, #47 a #62, sob a spec da issue #46. Cada ticket precisa caber em uma sessão, entregar comportamento verificável de ponta a ponta e declarar blockers reais. Ticket horizontal de banco, API ou frontend ficou proibido. Só o primeiro ticket não tinha blocker e podia começar imediatamente.

### Plano antigo não vira requisito sem issue atual

- kind: constraint
- true_on: 2026-09-22
- sources: brnprotagonist/Modelo-Chat-Bot@06713c5
- supersedes: none
- tags: docs, processo, escopo

Em 22/09/2026 o repositório fixou que um plano descreve a intenção de uma etapa, não um requisito permanente. Depois da implementação, a autoridade passa para o código, os documentos de produto atuais, o Playbook ativo e o estado atual. Plano antigo só volta a valer com uma issue atual que o reative.

### Gate OCI aposentado e arquivado, sem reativação

- kind: decision
- true_on: 2026-10-01
- sources: PR #242, brnprotagonist/Modelo-Chat-Bot@96d2a7f
- supersedes: none
- tags: gate, operacao, historico

Em 01/10/2026 o Brian pediu o Gate de volta ao PC Windows por lentidão na OCI, e as unidades Gate, tunnel e timer da OCI ficaram desativadas. Os artefatos do PR #242 foram arquivados apenas para proveniência e o estado do arquivo é cópia byte a byte daquele PR. Nenhum arquivo arquivado deve ser instalado, publicado ou executado. A instalação OCI não deve ser reativada.

### Pulso 2.0 busca paridade com o BotConversa sem copiar

- kind: decision
- true_on: 2026-10-19
- sources: issue #244
- supersedes: none
- tags: produto, concorrencia, self-service

Em 19/10/2026 a proposta da issue #244 foi dar à Pulso a mesma abrangência funcional do BotConversa, sem copiar código, marca ou interface. A configuração guiada da Blip serviu de referência de experiência. O fundador deveria atuar em distribuição, aquisição e crescimento, enquanto o cliente contrata, configura, testa, ativa e paga com mínima intervenção da Pulso. O inventário de funcionalidades do concorrente precisa ser revalidado por fonte oficial antes de cada ticket.

### Autonomia do cliente não elimina obrigações da Pulso

- kind: constraint
- true_on: 2026-10-19
- sources: issue #244
- supersedes: none
- tags: produto, risco, operacao

Em 19/10/2026 ficou registrado que a autonomia do cliente não elimina suporte a incidentes, segurança, exigências da Meta e conciliação financeira. A experiência precisa tratar essas exceções com transparência, sem esconder a pendência do cliente.

### Integrador começa estreito antes de galeria de conectores

- kind: decision
- true_on: 2026-10-19
- sources: issue #244
- supersedes: none
- tags: integracoes, escopo, produto

Em 19/10/2026 o primeiro recorte do Integrador ficou em webhooks, Google Planilhas, Google Agenda e serviços financeiros após validação de requisitos. O mecanismo precisa registrar credenciais com segurança, aprovar ações sensíveis, observar custo por tenant, impedir duplicidade e manter histórico de tentativas. Conectores de dezenas de apps ficaram proibidos antes de validar essa base.

### Prévia guiada sem IA, local e ilustrativa

- kind: decision
- true_on: 2026-10-21
- sources: PR #263
- supersedes: none
- tags: assistente, custo, simulador

Em 21/10/2026 o Meu Assistente ganhou uma prévia guiada sem IA, com respostas determinísticas para saudação, orçamento, agendamento e humano, sem chamada de rede. O modo gratuito demonstrava interface e roteiro, e o próprio texto avisava que ele não provava compreensão livre das instruções. Perguntas desconhecidas orientavam para o teste real. Em 28/10/2026 a prévia fictícia foi removida.

### Nenhum modelo de IA local sem medição de custo e qualidade

- kind: constraint
- true_on: 2026-10-21
- sources: PR #263
- supersedes: none
- tags: ia, custo, infraestrutura

Em 21/10/2026 a avaliação registrou que um modelo local eliminaria cobrança por token, mas consumiria CPU ou GPU, manutenção e energia. Provisionar isso no ticket do simulador ficou proibido sem medição de custo e qualidade e sem autorização do Brian. O modo gratuito continuou sendo demonstração de interface, não validação de LLM.

### Consolidação de PRs exige prova própria

- kind: procedure
- true_on: 2026-10-21
- sources: PR #251
- supersedes: none
- tags: pr, revisao, processo

Em 21/10/2026 a consolidação de 16 PRs na candidata #257 fixou que check verde de PR isolada não aprova a combinação. Cada novo HEAD precisa do check remoto final, mesmo quando só acrescenta documentos. PR substituída só fecha depois de comprovar a preservação do conteúdo na sucessora, e as branches ficam mantidas, sem exclusão destrutiva.

### Execução não observada não conta como concluída

- kind: preference
- true_on: 2026-10-21
- sources: PR #251
- supersedes: none
- tags: evidencia, processo, revisao

Em 21/10/2026 um teste local ficou com status running e sem evidência de conclusão, e o repasse proibiu tratá-lo como aprovado. O mesmo registro proibiu inventar causa comum para falhas sem log disponível. A regra é afirmar apenas o que foi observado; o resto continua pendente até nova verificação.

### Meu Assistente só testa com IA real

- kind: decision
- true_on: 2026-10-28
- sources: brnprotagonist/Modelo-Chat-Bot@cdcce28
- supersedes: Prévia guiada sem IA, local e ilustrativa
- tags: assistente, ia, custo

Em 28/10/2026 o Meu Assistente passou a oferecer somente teste real com IA, acionado explicitamente, com uma consulta por envio. Editar, digitar ou salvar não chama a IA, e o teste depende de rascunho salvo e revisão vigente. A prévia determinística gratuita deixou de existir.
