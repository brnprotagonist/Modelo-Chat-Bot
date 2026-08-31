# Ambiente controlado

Status em 30/08/2026: configuração e checks versionados. Nenhum deploy, ativo Meta real ou go-live foi executado por este ticket.

Para criar as contas e vincular os provedores na ordem correta, seguir `PROVIDER-ACCOUNT-ONBOARDING.md`.

## Configuração versionada

- `railway.json` define o backend, usa `/readiness` como gate do deploy e executa o `release:check` antes de iniciar a aplicação.
- `wrangler.toml` aponta o Cloudflare Pages para `apps/web/dist`.
- `.env.example` lista nomes de variáveis sem valores reais. O painel recebe apenas `VITE_API_BASE_URL`.
- `SALES_WORKER_ENABLED` usa `false` como padrão. Ativar o worker exige configuração explícita no ambiente.

Segredos ficam nos gerenciadores dos provedores. Não colocar connection strings, tokens Meta, chaves OpenAI, credenciais R2 ou segredo de autenticação no GitHub.

## Checks antes de publicar

O job `engineering` executa, nesta ordem, os testes do repositório, Core Evals e Client Evals, `release:check`, drill de backup/restore, build do painel e Playwright.

`pnpm release:check` usa `DATABASE_URL` ou `TEST_DATABASE_URL`, aplica migrations idempotentes, testa a conexão e compara `schema_migrations` com os arquivos versionados em `packages/database/migrations`.

O backend expõe dois endpoints sem ação comercial:

- `GET /health` responde se o processo está vivo e não depende do banco.
- `GET /readiness` testa a conexão com PostgreSQL e responde `503` quando o banco não está pronto.

Ambos retornam `x-correlation-id`. O backend também usa esse ID nos logs e nas ações auditadas que já recebem correlação.

## Backup e restauração

`pnpm backup:restore:drill` recebe o banco fonte em `DATABASE_URL` ou `TEST_DATABASE_URL` e exige `BACKUP_RESTORE_TARGET_DATABASE_URL` apontando para um banco descartável, vazio e diferente do banco fonte.

O drill:

1. cria um dump custom com `pg_dump`;
2. restaura o dump no banco descartável com `pg_restore`;
3. compara a contagem de todas as tabelas públicas entre fonte e restauração;
4. grava `test-results/backup-restore-drill.json` sem URLs ou credenciais.

No GitHub Actions, o banco restaurado existe apenas no serviço PostgreSQL efêmero do job. O relatório é salvo como artifact `backup-restore-drill`. O script não apaga bancos e recusa um destino que já contenha tabelas.

Antes do piloto, repetir o mesmo drill contra um banco ou branch Neon descartável e registrar o resultado. Também confirmar o recurso nativo de backup do plano Neon usado pelo ambiente.

## Checklist para número de teste Meta

Antes de conectar qualquer ativo controlado:

- [ ] backend publicado e `/health` e `/readiness` verdes;
- [ ] `SALES_WORKER_ENABLED=false` durante a configuração inicial;
- [ ] URL HTTPS do webhook definida;
- [ ] verify token e App Secret configurados somente no ambiente;
- [ ] Phone Number ID de teste associado ao tenant de teste;
- [ ] verificação GET do webhook concluída;
- [ ] assinatura e idempotência do POST validadas;
- [ ] mensagem de teste persiste no tenant correto;
- [ ] texto, imagem, áudio e documento passam pelo fluxo controlado;
- [ ] takeover humano silencia a IA;
- [ ] Core Evals e Client Evals continuam verdes depois da configuração.

## Ações que continuam bloqueadas

Criar ou alterar serviços compartilhados na Railway/Cloudflare, configurar secrets em provedores, vincular ativos Meta, conectar o número real da Robinson & Robinson, ativar o worker comercial e liberar tráfego do piloto continuam exigindo autorização explícita. Deploy técnico e go-live são etapas separadas.
