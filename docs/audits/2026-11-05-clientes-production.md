# Clientes publicado em 05/11/2026

Autorização do proprietário nesta conversa para usar Pulso Homolog, deixar Contatos escuro e publicar para teste.

## Artefato e recuperação

- Aplicação 5e5a398b46f4200a2bebb5d8b1a46471ec53ebbd.
- Release ativa /home/ubuntu/pulso/releases/20261105-clientes-288.
- Release anterior /home/ubuntu/pulso/releases/20261103-crm-kanban-interaction-283.
- SHA256 do arquivo Git 620c0b6fb791c25bf7df5fd9e31e89903b9458608e2ca35632b879b08e901701, conferido antes da extração.
- Helper scripts/publish-clientes.py reutiliza as operações de publicação do CRM e fixa origem, destino e commit.
- Backup privado independente restaurado com 39 tabelas e 31 migrações. As novas migrações foram aprovadas na cópia restaurada antes do corte.
- Prova privada /home/ubuntu/pulso/20261105-clientes-288-restore.json.
- Ambiente anterior guardado em /home/ubuntu/.config/pulso/runtime.env.pre-20261105-clientes-288.
- Recuperação retorna o ambiente e o link current à release anterior, com reinício dos serviços API e painel. As migrações são aditivas.

## Verificação da candidata

A execução [42116642155](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42116642155) passou integralmente no commit publicado, incluindo o teste de tema escuro mesmo sob tema global claro.

365 testes, 37 avaliações comerciais e 79 cenários de navegador concluídos. O teste preexistente de rolagem precisou de retry. Tipagem, análise estática, build, migração/readiness e backup/restauração passaram.

A execução duplicada 42116632794 continuava instalando o navegador no momento do corte. A publicação usou a execução integral concluída do mesmo commit. A revisão independente de código da etapa anterior ficou indisponível por erro HTTP 429 da ferramenta.

## Corte e conferência em produção

Publicação concluída aproximadamente às 19h05 de Brasília. API, readiness do banco, painel e Eve responderam HTTP 200 internamente. API, painel e túnel ativos. Perfis e catálogos publicados mantiveram os fingerprints. Os modelos e o ambiente operacional foram preservados pelo helper.

A base tem somente Pulso - Homolog, slug pulso-homolog, ativa e com um proprietário. A verificação somente leitura conferiu dois contatos na ficha CRM e no diretório comercial. As 33 migrações estão aplicadas, incluindo 0027_contact_profile e 0033_crm_profile_privacy. Zero inferências e zero mensagens externas nessa conferência.

No Brave, a sessão real entrou como proprietário de Pulso - Homolog. Clientes carregou os dois contatos, a seleção abriu a ficha e o histórico comercial, e Abrir conversa do contato navegou ao histórico correto. A área exibiu a paleta escura. Edição e persistência foram exercitadas em PostgreSQL descartável nos testes anteriores ao corte.

Bundle verificado no servidor com paleta escura em .crm-contacts, CSS /assets/index-CJbQoC6e.css e JavaScript /assets/index-SBcLw9Bf.js. O acesso público autenticado foi conferido no Brave. Requisições HTTP automatizadas originadas da OCI receberam 403 da camada pública; esse caminho não foi usado para afirmar saúde pública, nem motivou alteração de proteção.

O commit operacional posterior registra helper e evidência. O artefato ativo continua no commit acima.
