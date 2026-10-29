# CRM — revisão independente e resolução

Revisão textual independente dos quatro arquivos centrais (store, política, migração e rotas). O conector do revisor retornou 429; o código foi fornecido integralmente em texto. Não foi alegada execução de testes pelo revisor.

- Revisão da configuração em eventos: registrada no aceite; uma configuração diferente descarta o evento antigo sem aplicar regras novas a fatos antigos. Teste aprovado.
- Integridade de evento: FK composta tenant/job, FK tenant/contato e chave derivada de job/geração. A aplicação verifica também o contato da oportunidade. Testes aprovados.
- Evento corrompido: é descartado com motivo e seus fatos temporários são apagados, permitindo continuar o lote. Teste aprovado.
- Escrita sem alteração: atualização automática usa comparação `IS DISTINCT FROM`, evitando incremento desnecessário de revisão.
- Fatos pendentes: leitura restrita a worker ou integrante autorizado a editar CRM; endpoint do painel entrega somente contagem. Decisão temporária apagada ao concluir/descartar; exclusão do contato remove o evento.
- Proteção manual: somente valores alterados são fixados como manuais, preservando a automação dos demais. Confirmar um valor sem alterá-lo não é uma ação de bloqueio; a UI não promete esse bloqueio. Etapas/responsáveis editados permanecem protegidos. Uma ação explícita de fixar/desfixar não faz parte desta versão.
- Principal de worker: mantém o mecanismo transacional usado no restante do projeto. Clientes não possuem acesso SQL nem controlam variáveis de sessão PostgreSQL. Não foi introduzida interface de SQL arbitrário. Separar identidades físicas de banco é trabalho transversal de infraestrutura, sem simular que uma variável de sessão protege contra comprometimento da credencial do servidor.

As correções mantêm os limites financeiros e o Conversation Lock. Responsável comercial não equivale a assumir o chat; o controle humano continua na conversa existente.
