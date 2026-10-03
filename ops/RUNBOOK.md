# Runbook operacional — Pulso na OCI

Estado: **procedimento atual em 02/10/2026**. O runtime canônico está na OCI, com Neon para PostgreSQL, Vercel AI Gateway, Meta Cloud API e Backblaze B2. Railway está fora do caminho operacional.

Este runbook registra somente operações sustentadas pelos scripts e units versionados neste repositório. Ele não confirma que uma operação foi executada. Toda execução deve registrar data, release/commit, operador e evidência do resultado.

## Componentes canônicos

- release ativa: `/home/ubuntu/pulso/current`, apontando para `/home/ubuntu/pulso/releases/<release>`;
- configuração privada: `/home/ubuntu/.config/pulso/runtime.env`;
- API + Eve: `pulso-api.service`, `127.0.0.1:3000` e Eve em `127.0.0.1:3002`;
- painel: `pulso-panel.service`, `127.0.0.1:4173`;
- tunnel: `pulso-dashblock-tunnel.service`;
- API pública: `https://pulso-api.dashblock.fun`;
- painel público: `https://pulsoadm.dashblock.fun`.

## Release e migration

1. Preparar a release candidata em um diretório novo de `/home/ubuntu/pulso/releases/<release>` sem alterar o alvo de `current`.
   Instalar com lockfile congelado, executar checks/builds e empacotar a Eve: copiar `apps/eve-agent/.output` para `apps/eve-agent/dist` em uma candidata nova; conferir `dist/server/index.mjs` antes da troca. O build Eve produz `.output`, mas `start-production.ts` espera `dist`.
2. Revisar migrations da candidata antes de tocar o banco. O comando versionado `pnpm release:migrate-and-check` **aplica** as migrations em `DATABASE_URL`, testa `SELECT 1` e exige que `schema_migrations` corresponda aos arquivos do repositório.
   Usar a conexão direta do Neon para migrations e novos dumps/restores, somente no processo operacional, preservando a conexão pooled do runtime. A [documentação do Neon](https://neon.com/docs/connect/connection-pooling) distingue o uso das duas conexões. Não imprimir a URL nem salvar credenciais no registro público.
3. Antes de migration com risco de incompatibilidade, registrar a evidência de backup/restore aplicável. Não executar downgrade SQL automático.
4. Depois de migration e checks verdes, registrar para onde `current` aponta, trocar `current` para a release candidata e reiniciar `pulso-api.service` e `pulso-panel.service`. Reiniciar o tunnel apenas se sua configuração mudou ou o próprio serviço estiver não saudável.
5. Não habilitar tráfego/piloto por consequência do deploy. Go-live continua condicionado a `docs/GO-LIVE-CHECKLIST.md`.

## Readiness pós-release

Confirmar e registrar:

- `pulso-api.service`, `pulso-panel.service` e `pulso-dashblock-tunnel.service` ativos;
- `GET https://pulso-api.dashblock.fun/health` → HTTP 200;
- `GET https://pulso-api.dashblock.fun/readiness` → HTTP 200 e banco pronto;
- `GET https://pulsoadm.dashblock.fun` → HTTP 200;
- `GET https://pulsoadm.dashblock.fun/api/me` sem sessão → `401 unauthenticated`;
- logs de startup da API sem falha de Eve, banco ou configuração.

Smoke com WhatsApp real é uma etapa separada e só deve usar contato/número autorizado pelo checklist de go-live.

## Rollback da aplicação

Se houver risco de resposta incorreta, primeiro impedir novas decisões automáticas pelo controle operacional do worker/IA e registrar o incidente.

Rollback de aplicação significa voltar o symlink `current` para uma release anterior conhecida, reiniciar API/painel e repetir os checks de readiness acima. Registrar a release anterior antes da troca.

**Rollback da aplicação não reverte migrations.** Se a release candidata aplicou schema incompatível com a versão anterior, não apontar a aplicação antiga para o banco por suposição e não executar SQL destrutivo improvisado. Tratar recuperação de banco separadamente.

## Backup e restore de banco

O script `pnpm backup:restore:drill` recebe a origem por `DATABASE_URL`/`TEST_DATABASE_URL` e exige `BACKUP_RESTORE_TARGET_DATABASE_URL` apontando para um banco **descartável, vazio e diferente da origem**. Ele executa `pg_dump`, restaura no destino, compara contagens de tabelas e grava um relatório; o dump temporário é removido ao final.

Esse drill valida a capacidade de dump/restore, mas não cria um backup persistente da produção e não autoriza restore sobre o banco ativo. A capacidade nativa de backup/restore do Neon e uma evidência datada para o estado atual precisam ser confirmadas antes do piloto real.

## Alertas e resposta

Antes do número real da Robinson entrar no piloto, manter um registro operacional com os itens abaixo. Onde não existir evidência, marcar como pendente em vez de assumir configuração.

| Sinal                                  | Evidência/checagem                    | Limiar    | Destinatário/canal | Teste datado |
| -------------------------------------- | ------------------------------------- | --------- | ------------------ | ------------ |
| API/webhook indisponível               | `/health`, serviço e logs             | A definir | A definir          | Pendente     |
| Banco indisponível                     | `/readiness` e erro PostgreSQL        | A definir | A definir          | Pendente     |
| Fila/job comercial acumulado           | estado/telemetria do worker           | A definir | A definir          | Pendente     |
| Falha de transporte Meta               | callbacks `FAILED`/erros da Cloud API | A definir | A definir          | Pendente     |
| Falha recorrente do provedor de IA/Eve | logs da API/Eve e falha do AI Gateway | A definir | A definir          | Pendente     |

Em incidente: preservar evidência mínima, identificar tenant/impacto, conter novas respostas automáticas quando necessário, corrigir, repetir readiness/smoke autorizado e registrar o aprendizado/eval aplicável.
