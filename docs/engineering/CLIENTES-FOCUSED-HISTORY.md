# Clientes — histórico sob demanda e próxima ação

Issue #301. Candidata baseada em e6a660a, incluindo as correções da auditoria do PR #300. Esta entrega não foi publicada.

## Comportamento

Com CRM habilitado, a lista de contatos continua paginada e o editor continua usando o perfil canônico. Entrar na área não carrega mais o histórico de toda a empresa. Selecionar um contato busca somente sua ficha e suas oportunidades em GET /api/clients/:contactId, inclusive antes da primeira venda.

O contrato de GET /api/clients continua disponível para o modo legado sem CRM. O endpoint individual reutiliza a mesma leitura e o mesmo payload, filtrando contato e empresa no SQL. Sem sessão retorna HTTP 401; UUID inválido, HTTP 400; contato inexistente ou de outra empresa, HTTP 404. Nenhuma credencial ou tenant vindo do corpo controla a autorização.

A ficha mostra a próxima ação que já está persistida na oportunidade em aberto. Oportunidades encerradas não exibem instruções antigas. Não há geração adicional de IA ou automatismo de contato, preço, pagamento ou encerramento.

## Concorrência e recuperação

A seleção cancela a consulta anterior; a exibição também exige correspondência entre o ID selecionado e a ficha recebida. Trocar a sessão/empresa remonta a área e limpa o estado. Resposta de criação de oportunidade iniciada em outro contato não mostra feedback na nova seleção.

Salvar o perfil ou criar uma necessidade recarrega somente o histórico do contato atual. O nome editado e o estado do editor permanecem no CRM. Falha inicial de leitura preserva o perfil e oferece Recarregar histórico. Falha temporária em atualização mantém os dados já carregados com aviso; HTTP 401/403/404 limpa o histórico em cache para não manter dados após perda de acesso. A atualização automática conserva15 minutos, somente com a página visível, e a volta à página atualiza somente a seleção atual.

## Verificação e prévia

A regressão da API falhou com404 no endpoint individual antes da implementação. Os quatro novos cenários de navegador falharam na base antiga. Após a correção,12 testes de API/RLS e os quatro cenários passaram; os 20 cenários visuais também passaram sem falhas, retries ou testes ignorados.

A verificação cobre compatibilidade do payload, contato anterior à venda, resultado fechado sem ação antiga, permissões de leitura, dois tenants, papel NOBYPASSRLS, troca rápida A→B, edição, nova oportunidade, conversa vinculada e recuperação de erro. A suíte integral e o CI são registrados na descrição do PR e na evidência desta entrega.

- [Desktop](evidence/clientes-focused-history/desktop.png)
- [Celular 390px](evidence/clientes-focused-history/mobile.png)
- [Evidência sanitizada](evidence/clientes-focused-history/validation.json)

As capturas usam nomes e dados fictícios. Não houve teste de carga ou acesso a conversas reais. O histórico individual ainda pode crescer com o tempo; paginação de suas oportunidades e das mensagens anteriores continua como evolução própria. A redução de consultas foi provada pelo tráfego do teste, não convertida em promessa de economia de CU-h.

## Publicação

Não há migration nova nem troca de dependência/modelo. O build novo depende da nova rota individual; publicar API e frontend de forma coordenada após os gates e a autorização correspondente. O gate de credencial restrita herdado do PR #300 exige o runbook da auditoria antes do startup em produção. Preservar backend compatível e frontend anteriores para rollback.
