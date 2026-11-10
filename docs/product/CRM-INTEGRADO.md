# CRM integrado — contrato de implementação

Autorização do proprietário em 29/10/2026: implementar contatos, etiquetas, campos personalizados, funil, equipe e automação de IA como uma entrega integrada. Referência comportamental pública BotConversa; implementação própria Pulso. Coexistência permanece em standby; Meu Assistente validado permanece preservado.

## Jornada e aceite

1. Contatos do WhatsApp aparecem no CRM com busca, paginação, etiquetas, dados personalizados, histórico de oportunidades e responsável. Cadastro/edição manuais não enviam mensagens.
2. OWNER configura etiquetas, campos tipados, funis/etapas e regras. Atendentes autorizados editam dados e movem cartões. Membros sem permissão não alteram registros. Tudo isolado por empresa e auditado.
3. Campos suportam texto, número, booleano e data; validação é do backend. Definições possuem identificadores estáveis. Arquivar não destrói dados anteriores; mudanças incompatíveis exigem conflito em vez de perda silenciosa.
4. Kanban usa oportunidades existentes. Movimentação manual e automática são reais, persistidas e aparecem no próximo carregamento. Etapa visual nunca confirma pagamento, orçamento, WON ou LOST. Esses estados continuam nos fluxos autorizados atuais.
5. Responsável escolhido entre integrantes ativos com permissão de atendimento. Distribuição configurável pode usar responsável padrão ou rodízio; remover acesso impede novas atribuições. Atribuição comercial não toma controle da conversa silenciosamente. Transferência de atendimento preserva o Conversation Lock e autorização atuais.
6. OWNER habilita separadamente automação de etiquetas, campos, etapas e distribuição. Todas desligadas por padrão. A decisão comercial já aceita alimenta regras determinísticas; sem chamada adicional de IA para organizar o CRM.
7. Regras usam estágio comercial, temperatura e fatos aceitos. IA não cria definições, permissões, serviços ou regras. Nenhuma ação atravessa tenant; nenhuma atualização obsoleta vence edição manual mais nova sem detecção de revisão.
8. Reentrega/retry da mesma geração não duplica ações. Falha de CRM fica observável e não dispara nova geração de resposta nem duplica WhatsApp. Simulador não escreve no CRM real.
9. Interface acompanha tema e mobile do painel: lista de contatos, ficha, Kanban e configurações com detalhes progressivos; sem painéis vazios ou números fictícios.
10. Verificação inclui dois tenants, papéis/permissões, validação de tipos, edição concorrente, repetição de evento, controle humano, terminal financeiro protegido e navegador desktop/mobile.

## Divisão e contratos técnicos

- Configuração versionada por tenant: etiquetas, campos, funis/etapas, mapeamento de estágios, automações habilitadas e estratégia de atribuição. Revisão otimista obrigatória em alterações.
- Perfil de contato e estado de oportunidade complementam entidades atuais; não criar segundo cadastro paralelo de clientes/oportunidades.
- Backend valida todas as operações e registra origem MANUAL/AUTOMATION, ator, geração e alteração. Não registrar textos privados em logs técnicos.
- Eventos de automação derivados de `SalesTurnDecision` aceito, associados à geração real do job. Contexto de IA recebe somente definições e dados relevantes, com teto de tamanho. Nunca conceder à mensagem do cliente autoridade sobre configuração.
- Rotas sob `/api/crm`: configuração, contatos, quadro, atualização de ficha e movimentação/atribuição. Reusar autenticação e resolver tenant do servidor, nunca do corpo enviado.
- Migrações expansivas próprias da branch CRM; coexistência não é incorporada nesta entrega. Nenhuma migração real, merge compartilhado ou deploy é feito apenas por discutir o contrato.

## Referências públicas

- https://ajuda.botconversa.com.br/aula/skills-de-ia-e-mcp — ferramentas habilitadas individualmente para etiquetas, campos, Kanban e atribuições.
- https://ajuda.botconversa.com.br/aula/visao-geral-botconversa — contatos, filtros, ficha e organização por funil.

Não inclui campanhas outbound, cobrança, editor visual geral, conectores externos ou retomada da coexistência. A autorização de CRM completo não elimina guardrails financeiros, privacidade ou controle humano.

## Layout aprovado

Em 29/10/2026, o proprietário escolheu a **opção C** de `docs/design/crm-layout-options/`: resumo no topo, cartões compactos, Kanban/Contatos em abas e configurações recolhidas. A escolha autoriza a implementação visual; não é autorização de deploy.

Os totais seguem os filtros e abrangem todas as páginas. “Com proposta enviada” conta oportunidades com pelo menos uma proposta confirmada como SENT, sem duplicar versões; não equivale a pagamento ou venda. Sem permissão para consultar propostas, o indicador não revela o valor. A entrada sem funil é uma fila global da empresa, visível nos quadros para permitir sua distribuição; por isso os resumos incluem essa entrada compartilhada. Atribuir um cartão a um funil retira-o da entrada dos demais.
