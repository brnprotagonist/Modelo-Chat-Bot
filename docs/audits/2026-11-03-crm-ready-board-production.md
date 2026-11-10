# CRM com colunas prontas — publicação de 03/11/2026

O proprietário autorizou “pode subir em produção” e confirmou a continuidade após esclarecer o uso das skills existentes do GateE. Não houve criação ou instalação de skills, merge ou envio de mensagens de WhatsApp.

## Artefato e recuperação

- Aplicação: `c56a6d7ddb21e79f2a41381da2789a6412fc81a1`, PR #284 / Issue #283.
- Release ativa: `/home/ubuntu/pulso/releases/20261103-crm-ready-board-283`.
- Anterior preservada: `/home/ubuntu/pulso/releases/20261029-crm-layout-c-283`.
- Arquivo Git com 9.758.720 bytes; SHA256 `15aab052251efe63d6bfff005b3cf3f52e9906c4718828a1ce774286564cdd57`, conferido no servidor antes da extração em diretório novo.
- Helper operacional atualizado para esta release, enviado separadamente a `/home/ubuntu/pulso/validation/publish-crm-ready-283.py`. O commit posterior do registro operacional não altera o artefato de aplicação aprovado.

Backup privado independente e restauração em PostgreSQL descartável passaram: 38 tabelas e 30 migrações verificadas às 14:46:48 UTC. A migração candidata 0032 foi aplicada primeiro nessa cópia. Prova privada: `/home/ubuntu/pulso/20261103-crm-ready-board-283-restore.json`. Dump e ambiente de recuperação permanecem somente no servidor, com permissões restritas.

Ambiente anterior: `/home/ubuntu/.config/pulso/runtime.env.pre-20261103-crm-ready-board-283`, modo 600. Para recuperação, retornar esse ambiente e o link `current` à release anterior e reiniciar os serviços de usuário API/painel. As tabelas expansivas permanecem; não restaurar backup sobre dados recentes apenas para reverter a interface.

## Corte e integridade

Corte concluído às 14:48:53 UTC / 11:48:53 de Brasília. A migração 0032 está aplicada; 31 migrações no ambiente ativo. API, readiness do banco, painel e Eve retornaram HTTP 200. Serviços de usuário API, painel e túnel ativos.

Fingerprints e contagens de todos os perfis e catálogos publicados permaneceram iguais durante o corte. Ambiente, credenciais, allowlist, flags e modelos preservados, com CRM_ENABLED=true. Atendimento continua Eve / deepseek/deepseek-v4.1-flash; Luna permanece somente na configuradora. Meu Assistente permanece validado, coexistência em standby.

A primeira inspeção da candidata ocorreu antes da instalação das dependências e não conseguiu carregar pg. Após o build isolado, a inspeção passou. Não houve alteração de tráfego ou dados nessa tentativa.

## Verificação após publicação

- Painel público, health e readiness públicos HTTP 200; `/api/crm` anônimo retorna 401, preservando autenticação.
- Bundle público `/assets/index-awsXwOTN.js` contém as funções novas de exemplos e retomada da classificação.
- Brave com sessão real de proprietário: acesso à empresa Pulso - Homolog, página CRM, cinco colunas, classificação automática ativa e cartões renderizados. Movimento de exemplo pelo teclado confirmado visualmente e revertido à coluna inicial.
- Cinco cartões de demonstração criados para o tenant `pulso-homolog`, identificado pelo perfil ativo Blessing e seu proprietário publicador ainda ativo. Nenhum outro tenant foi alterado.
- Movimento de demonstração entre etapas e retorno à origem confirmados com recarga do banco e controle de revisão. Contatos, conversas, mensagens, jobs e resultados financeiros reais permaneceram iguais nessa verificação. Os exemplos continuam disponíveis para o proprietário testar.
- Zero inferências e zero mensagens externas nesta publicação. A classificação com modelo real já havia sido aprovada em 30/10, com uma única chamada e sem envio.

CI do artefato aprovado: 363 testes, 37 evals, migração/readiness, backup/restauração e 75 cenários de navegador. Um teste preexistente de rolagem precisou de retry; os quatro testes do CRM passaram diretamente. Execuções: https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/41085976644 e https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/41085963602.

Capturas locais anteriores com dados sintéticos permanecem em `docs/engineering/evidence/crm-ready-board/`. Capturas de produção com dados reais não foram adicionadas ao Git.
