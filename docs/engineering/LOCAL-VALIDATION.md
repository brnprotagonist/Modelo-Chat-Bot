# Validação local reproduzível

Use esta sequência quando o GitHub Actions estiver indisponível. A referência completa de CI é `.github/workflows/preflight.yml`. Resultado local não equivale a deploy nem a aceite do cliente.

## Pré-requisitos

- Node conforme `package.json` (validado localmente em 24.19.0; CI usa 26).
- pnpm **11.22.0**, conforme `packageManager`; conferir com `pnpm --version`.
- Python 3; no Windows, usar `python` ou o caminho real do executável se `python3` for apenas o atalho da Microsoft Store.
- PostgreSQL 18 local com `createdb`, `pg_dump` e `pg_restore` no PATH. A conta de testes precisa criar bancos e roles para os testes isolados de scheduler e RLS; nunca usar a conta de produção.
- Chromium do Playwright: `pnpm exec playwright install chromium`.

## Execução no PowerShell

Executar na raiz, com PostgreSQL local já iniciado. Ajustar somente host/porta/usuário do banco descartável. Se houver senha local, fornecer via `PGPASSWORD`; não gravar credenciais reais neste arquivo.

```powershell
$ErrorActionPreference = 'Stop'
function Check-Exit { if ($LASTEXITCODE -ne 0) { throw "Falha na validação: $LASTEXITCODE" } }
$pgHost = '127.0.0.1'
$pgPort = 5432
$pgUser = 'postgres'
$runId = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$testDb = "pulso_test_$runId"
$evalDb = "pulso_evals_$runId"
$e2eDb = "pulso_e2e_$runId"
$restoreDb = "pulso_restore_$runId"
foreach ($db in @($testDb, $evalDb, $e2eDb, $restoreDb)) {
  createdb -h $pgHost -p $pgPort -U $pgUser $db
  Check-Exit
}
$baseUrl = "postgresql://${pgUser}@${pgHost}:$pgPort"
$env:TEST_DATABASE_URL = "$baseUrl/$testDb"
$env:DATABASE_URL = $env:TEST_DATABASE_URL
Remove-Item Env:EVAL_DATABASE_URL -ErrorAction SilentlyContinue
Remove-Item Env:BACKUP_RESTORE_DOCKER_IMAGE -ErrorAction SilentlyContinue

pnpm install --frozen-lockfile
Check-Exit
pnpm audit --prod --audit-level high
Check-Exit
python scripts/validate-preflight.py
Check-Exit
pnpm typecheck
Check-Exit
pnpm lint
Check-Exit
pnpm format:check
Check-Exit
pnpm test --no-file-parallelism
Check-Exit
$env:EVAL_DATABASE_URL = "$baseUrl/$evalDb"
pnpm evals
Check-Exit
Remove-Item Env:EVAL_DATABASE_URL
pnpm release:migrate-and-check
Check-Exit
$env:BACKUP_RESTORE_TARGET_DATABASE_URL = "$baseUrl/$restoreDb"
$env:CONTROLLED_ENVIRONMENT_NAME = 'local-disposable'
pnpm backup:restore:drill
Check-Exit
$env:VITE_API_BASE_URL = 'https://api.example.test'
pnpm --filter @pulso/web build
Check-Exit
$env:TEST_DATABASE_URL = "$baseUrl/$e2eDb"
pnpm test:e2e
Check-Exit
```

Os bancos separados evitam reutilizar IDs de mensagens, estado de autenticação e fixtures entre suíte, evals e E2E. Antes de repetir uma execução, criar novos nomes; não apagar ou reutilizar silenciosamente um banco configurado pelo usuário. O Playwright precisa das portas locais 4010, 3001 e 5173 livres para validar esta versão.

`.gitattributes` fixa LF para código/documentação. Um checkout antigo no Windows pode ainda ter CRLF; diagnosticar com `pnpm exec prettier --check . --end-of-line auto` e normalizar somente os arquivos necessários, sem esconder erros de formatação de código.

## Evidência e limites

Registrar commit/branch e diff, versões, data, comandos, contagens de testes e falhas, resultado do audit e relatório de restore (`test-results/backup-restore-drill.json`). Logs não devem conter segredos. Encerrar os serviços locais após a execução e remover bancos temporários somente por seus nomes exatos, já conferidos.

`pnpm evals` executa probes determinísticos pelo Motor real, sem cobrança de modelo. Não comprova qualidade do modelo de produção. `evals:robinson:model` e `evals:robinson:eve` são avaliações distintas, sujeitas à autorização de custo e aos controles do script. Restore local também não substitui o exercício atual no Neon nem o aceite do piloto real.
