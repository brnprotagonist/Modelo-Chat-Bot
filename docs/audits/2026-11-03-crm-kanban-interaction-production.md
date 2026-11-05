# Kanban imediato — publicação de 03/11/2026

Autorização explícita do proprietário: “pode publicar”, após apresentação da prévia e validação do PR #284 / Issue #283. Nenhum merge.

## Artefato e recuperação

- Aplicação aprovada: `932d0e328db1983350d8cbcd094347c73b705085`.
- Release ativa: `/home/ubuntu/pulso/releases/20261103-crm-kanban-interaction-283`.
- Anterior preservada: `/home/ubuntu/pulso/releases/20261103-crm-ready-board-283`.
- Arquivo Git: 6.489.661 bytes; SHA256 `3532f973c450984121103a19905c7be0af95a9a3e3b43472e205ebd373ad8e1a`, conferido no servidor antes da extração em diretório novo.
- Helper operacional: `/home/ubuntu/pulso/validation/publish-crm-kanban-283.py`, com origem, destino e commit explícitos.

Backup privado independente e restauração aprovados às 16:56:51 UTC: 39 tabelas e 31 migrações conferidas. A validação da candidata na cópia restaurada passou. Prova privada: `/home/ubuntu/pulso/20261103-crm-kanban-interaction-283-restore.json`.

Ambiente anterior preservado em `/home/ubuntu/.config/pulso/runtime.env.pre-20261103-crm-kanban-interaction-283`, modo 600. Recuperação: retornar esse ambiente e o link `current` à release anterior e reiniciar os serviços de usuário API/painel. Não restaurar banco sobre dados recentes apenas para reverter interface.

## Corte e integridade

Corte concluído às 16:57:50 UTC / 13:57:50 de Brasília. API, readiness do banco, painel e Eve HTTP 200; serviços de usuário API, painel e túnel ativos. CRM habilitado.

Fingerprints e contagens dos perfis e catálogos publicados permaneceram iguais durante o corte. Ambiente e modelos preservados: atendimento com Eve/DeepSeek e Luna somente na configuradora. Meu Assistente validado e coexistência em standby. Nenhuma migração nova nesta revisão.

## Verificação

- Brave explícito: painel público HTTP 200, login disponível e bundle novo `/assets/index-CP7p15E2.js`, contendo interação de arraste e cadastro de contatos em Clientes.
- Health/readiness públicos HTTP 200; CRM anônimo HTTP 401, preservando autenticação.
- Cinco colunas e cinco cartões isolados disponíveis para `pulso-homolog`. A resposta canônica do movimento confirmou etapa, funil e revisão; recarga do banco confirmou persistência, seguida do retorno à posição original.
- Contatos, conversas, mensagens, jobs e resultados financeiros reais permaneceram iguais no teste dos exemplos. Zero inferências e zero envios externos.
- A verificação de navegador em produção cobriu acesso público/login e bundle. Os oito cenários autenticados de CRM foram exercitados antes do corte, em banco descartável; o proprietário pode agora conferir sua sessão real no painel.

Aplicação aprovada com quatro checks verdes: 364 testes, Core/Client Evals, migração/readiness, backup/restauração e 79 cenários de navegador. Oito cenários de CRM sem retry; um cenário preexistente de rolagem de conversa passou após retry. [CI do artefato](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/41668479541).

O commit operacional posterior registra helper e auditoria, sem alterar o artefato de aplicação publicado. [Comportamento e prévias](../engineering/CRM-KANBAN-INTERACTION.md).
