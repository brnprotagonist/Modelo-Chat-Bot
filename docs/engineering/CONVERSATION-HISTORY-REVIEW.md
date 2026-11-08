# Revisão independente — histórico de conversas

Issue #308 / PR #310; implementação funcional714ae65. Revisão auxiliar por Codex Web, sob coordenação do responsável pela implementação. Foram fornecidos o hook, a consulta paginada, o diff de integração API/banco, o comportamento do chamador e resultados reais de testes. O revisor não executou ferramentas nem alterou arquivos; seu parecer é estático, não uma segunda execução da suíte.

## Parecer e esclarecimentos

Parecer final: **GO estático**. Autenticação, validação estrita, limite de página, precisão do cursor e autorização transacional foram considerados coerentes.

O primeiro apontamento supunha que Recentes pudesse ser acionado após403 para recuperar conteúdo antigo. O chamador real desmonta cabeçalho, navegação, histórico e envio quando o acesso é negado; o E2E confirma a remoção. Sem esse caminho pela interface, o apontamento foi retirado. Uma leitura autorizada posterior do detalhe permite retomar a conversa.

O segundo apontamento questionava reiniciar uma página pendente quando chega novo detalhe autorizado. A decisão foi preservada para invalidar snapshots anteriores à expiração de conteúdo/mídia. Há um custo possível de latência se o operador mudar repetidamente o foco durante uma requisição muito lenta. O revisor aceitou esse compromisso; não foi demonstrado bloqueio no percurso normal.

O defeito distinto e real do refresh principal, que conservava detalhe após403, foi reproduzido antes da correção e passou depois.401/403/404/423 removem o detalhe;503 mantém a leitura com aviso.

## Decisões da implementação

- Preservar o contrato legado de mídia redigida, acrescentando contentExpired, em vez de substituir todos os metadados por null. Isso mantém compatibilidade e permite desmontar a prévia protegida.
- Isolar a nova fixture em schema próprio para evitar colisão entre administradores de plataforma ativos. A restrição de produto e os testes antigos foram preservados.
- Usar timestamps SQL com seis casas no cursor; converter por Date perderia precisão. Reutilizar o índice existente sem adicionar uma migração sem evidência de necessidade.
- Manter uma página histórica e cursores de retorno, revalidando no refresh autorizado. Evitar uma coleção indefinida de mensagens privadas no navegador.

## Limites

O revisor não recebeu toda a implementação de withTenantPrincipal, as políticas RLS ou o índice único da relação mensagem/mídia. Essas garantias são verificadas pelos testes existentes de isolamento, runtime restrito e compatibilidade, além dos novos testes de paginação; o parecer estático sozinho não as prova. Não houve benchmark de escala, teste invasivo, operação em produção ou homologação de coexistência.
