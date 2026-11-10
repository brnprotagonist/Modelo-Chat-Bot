# Histórico de conversa em páginas

Candidata C04 da auditoria, ainda não publicada. Critérios na issue #308 de mensagens antigas, sobre o controle de consumo #305. A coexistência WhatsApp Business continua por último.

O atendimento mostra as 100 mensagens mais recentes. O operador poderá consultar páginas anteriores de até 100 mensagens, avançar para a página mais recente já visitada e voltar às recentes. Essa navegação é explícita; o refresh não muda a página que está sendo lida.

A API permanece limitada por resposta. O cursor identifica empresa, conversa e posição por sent_at, received_at e id. Datas do cursor conservam seis casas de microssegundos; Date do JavaScript não é usado para produzir a fronteira. Não há OFFSET, tamanho livre de página ou total inventado. O índice existente cobre o prefixo tenant/conversa/sent_at/received_at; nenhuma migração é prevista sem evidência de necessidade.

A interface conserva somente a página histórica visível e cursores de navegação. Ao receber um novo detalhe autorizado da conversa, revalida a página histórica atual e preserva a âncora de leitura. Dados recentes ficam disponíveis ao retornar às recentes. Isso evita acumular cópias privadas antigas que sobrevivam a exclusão/expiração.

Expiração de conteúdo redige texto e dados derivados da resposta e sinaliza contentExpired, preservando o objeto de metadados do contrato existente. O painel desmonta a prévia protegida ao receber esse sinal. A remoção do objeto bruto após seu prazo não apaga, por si só, a transcrição que ainda esteja dentro da retenção aprovada. A rota de arquivo continua verificando disponibilidade e autorização.

Consulta de histórico não chama IA nem muda contexto, modelo, preços, controle humano, envio ou cadastro de contatos. Não há importação por Excel. Paginação das listas de conversas e clientes será tratada depois desta fatia, incluindo busca/filtros no servidor.

Implementação e provas ficam registradas no plano e na evidência desta candidata. Não confundir acesso ao histórico com publicação em produção.
