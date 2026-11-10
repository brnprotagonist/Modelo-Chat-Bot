# Publicação do CRM — 29/10/2026

Publicação autorizada pelo proprietário para testar pelo painel. Issue #283, PR #284; nenhum merge realizado.

## Artefato e validação

- Commit da aplicação: `38842025217b6579ab281ea21799c70abad3470d`.
- Release: `/home/ubuntu/pulso/releases/20261029-crm-layout-c-283`.
- SHA256 do arquivo Git: `8f5d429ee38c59909f49470cef69ae9745fbcc53a44ca12fc9fba4a39baf0204`.
- CI aprovada: 360 testes, 37 evals e 73 cenários E2E aprovados (um retry no teste preexistente de rolagem). Os dois E2E do CRM passaram sem retries.
- Execuções: https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/40931197821 e https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/40931187923.

Backup restaurado em banco isolado: 33 tabelas e 29 migrações verificadas. Migração candidata do CRM aplicada com sucesso nessa cópia antes do corte. Prova privada em `/home/ubuntu/pulso/20261029-crm-layout-c-283-restore.json`, executada às 18:56 UTC. Dumps e cópia do ambiente permanecem privados no servidor.

## Corte e preservação

Corte concluído às 19:03:55 UTC (16:03:55 Brasília), com troca atômica de `current`. `CRM_ENABLED=true` foi a única alteração funcional no ambiente. Configurações, credenciais, allowlist e modelos restantes foram comparados e preservados. Fingerprints e contagens de todos os perfis e catálogos publicados permaneceram iguais. Luna continua restrito à configuradora; atendimento comercial permanece Eve/DeepSeek. Nenhuma chamada paga adicional ou mensagem real de WhatsApp foi necessária.

API, readiness do banco, painel e Eve responderam HTTP 200; serviços de usuário API, painel e túnel ativos. Painel público e API pública responderam HTTP 200 após o corte. Tela de login renderizada no Brave. A sessão não estava autenticada: o teste funcional de produção com a conta do proprietário permanece para seu aceite. As automações do CRM por empresa continuam desligadas por padrão até configuração explícita.

Houve falhas de preparação anteriores ao corte: o helper herdado capturava o diretório de uma release antiga em seu argumento padrão. Isso recompilou uma release inativa de 27/10 e deixou a candidata sem build. A release em uso e a de rollback imediato foram preservadas. O helper foi corrigido para usar explicitamente a candidata; backup/restauração e build foram repetidos com sucesso antes do corte. Nenhuma dessas falhas alterou dados de negócio ou ambiente de produção.

## Recuperação

Release anterior preservada: `/home/ubuntu/pulso/releases/20261028-assistant-publication-280`. Ambiente anterior privado: `/home/ubuntu/.config/pulso/runtime.env.pre-20261029-crm-layout-c-283` (modo 600). Em recuperação operacional, restaurar esse ambiente e o link `current` anterior e reiniciar os serviços de usuário API/painel; manter as tabelas aditivas do CRM. O helper `scripts/publish-crm.py` inclui guardas e recuperação automática para falhas durante o corte.

Meu Assistente permanece validado pelo proprietário. Coexistência do WhatsApp permanece em standby. Nenhuma validação de coexistência ou disparo a cliente foi realizada nesta publicação.
