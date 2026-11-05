# CRM pronto para usar

Pedido do proprietário após testar produção: colunas predefinidas, arrastar cartões, classificação automática pela conversa e cartões de teste.

Reutilizar configuração e eventos aceitos do CRM. Inicialização explícita e idempotente pelo proprietário cria o funil padrão somente quando não houver funil; preserva definições existentes e habilita apenas movimentação de etapas. Colunas: Novo contato, Qualificação, Proposta, Negociação e Atendimento humano. Regras determinísticas usam estágio já aceito, sem inferência extra. Nenhuma etapa representa confirmação financeira. Edição manual prevalece, com ação para retomar a IA.

Drag por ponteiro e teclado usa a mesma rota autorizada com revisão otimista; manter seletor como alternativa acessível. Sem dependência nova.

Demonstração persistida em tabela própria isolada por tenant, sem contato, telefone, conversa, geração ou mensagem. Criar/remover exemplos é explícito e idempotente; métricas comerciais não os incluem. Arrastar usa revisão e autorização equivalentes. Rótulo Demonstração em todos os exemplos.

Verificar inicialização concorrente/idempotente, regras e proteção manual, isolamento e permissões de exemplos, persistência do arraste, touch/teclado, conflito, ausência de geração/envio e integridade financeira. Commit/PR e prévia antes de novo corte de produção.
