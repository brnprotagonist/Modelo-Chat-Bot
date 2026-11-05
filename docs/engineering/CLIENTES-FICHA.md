# Clientes e dados

Issue #288. PR #289. Revisão de 05/11/2026.

## Jornada

Com o CRM habilitado, Clientes abre diretamente a lista paginada de contatos, incluindo quem ainda não comprou. Busca aceita nome, telefone formatado e nome de etiqueta. A ficha usa as etiquetas, os campos e a revisão canônica do CRM.

Selecionar um contato abre sua ficha e seu histórico comercial. O proprietário pode registrar uma nova necessidade para um cliente, preservando as regras existentes. O valor de uma oportunidade antiga continua apenas no histórico. O botão da conversa aponta para o contato selecionado.

Ao salvar a ficha, a seleção permanece aberta. Revisões concorrentes continuam retornando conflito. A edição do nome marca a escolha manual para que a próxima mensagem recebida do WhatsApp não a substitua.

Exportação de dados inclui etiquetas e campos do perfil CRM. Exclusão autorizada e expiração de memória limpam esses valores. Uma política de lifecycle permite somente a limpeza dos campos pessoais nessa operação. Correção de nome por privacidade também preserva a escolha manual.

A interface anterior continua disponível quando o CRM está desabilitado, preservando o contrato da API de clientes para os consumidores existentes. Na jornada atual há uma única lista e um único editor de etiquetas. O Kanban continua usando os mesmos contatos.

## Verificação

- Tipagem de API, banco e web aprovada localmente.
- ESLint dos arquivos alterados aprovado.
- Build web com URL de teste aprovado.
- 11 testes unitários da interface aprovados.
- Candidata funcional b9fad4e aprovada nos quatro checks do PR.
- 365 testes em 52 arquivos, incluindo isolamento e limpeza do perfil CRM sob RLS.
- 37 avaliações comerciais aprovadas.
- 79 cenários de navegador concluídos, com 78 diretos e um teste preexistente de rolagem aprovado após retry.
- Migração/readiness, build e backup/restauração de 39 tabelas aprovados.
- Execução completa [42113644780](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42113644780).
- [Prévia com dados de teste](evidence/clientes/clientes-ficha.png).
- A revisão independente foi tentada e ficou indisponível por erro HTTP 429 da ferramenta. Não há parecer independente aprovado nesta rodada.

## Publicação em produção

Candidata na branch feat/clientes-288, baseada no CRM existente. Produção exige as migrations aditivas 0027_contact_profile e 0033_crm_profile_privacy, backup e validação da candidata conforme o fluxo do repositório. Esta rodada prepara e testa a entrega no PR.


Publicada com autorização em 05/11/2026 na release 20261105-clientes-288, aplicação 5e5a398. A área de contatos usa paleta escura. Pulso - Homolog é a única empresa na base de produção. Backup/restauração, migração e verificação autenticada no Brave concluídos. [Auditoria da publicação](../audits/2026-11-05-clientes-production.md).
