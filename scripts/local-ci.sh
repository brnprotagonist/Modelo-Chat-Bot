#!/usr/bin/env bash
# Prova local de uma PR: replica o job `engineering` de .github/workflows/preflight.yml.
# Uso (Git Bash): scripts/local-ci.sh [commit]   (padrão: HEAD)
# Variáveis opcionais:
#   LOCAL_CI_PG      URL do PostgreSQL 18 local sem banco (padrão postgres://postgres@localhost:5432)
#   LOCAL_CI_PG_BIN  pasta com psql, pg_isready, pg_dump e pg_restore, posta no começo do PATH
#   LOCAL_CI_DIR     worktree descartável, num caminho só com ASCII (padrão ~/.local/pulso-local-ci)
#   LOCAL_CI_DB_PREFIX prefixo dos bancos desta run (padrão pulso_ci): _test, _evals, _restore, _e2e
# Rode uma instância por run, com LOCAL_CI_DIR e LOCAL_CI_DB_PREFIX próprios,
# para duas runs em paralelo sem colidir worktree nem banco.
set -u
REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
COMMIT="$(git -C "$REPO" rev-parse --short "${1:-HEAD}")" || exit 1
PG="${LOCAL_CI_PG:-postgres://postgres@localhost:5432}"
WT="${LOCAL_CI_DIR:-$HOME/.local/pulso-local-ci}"
DB_PREFIX="${LOCAL_CI_DB_PREFIX:-pulso_ci}"
LOGS="$WT-logs"
[ -n "${LOCAL_CI_PG_BIN:-}" ] && export PATH="$LOCAL_CI_PG_BIN:$PATH"
FAILED=0

step() { # step <nome> <comando...>
  local name="$1" start code
  shift
  start=$(date +%s)
  ("$@") >"$LOGS/$name.log" 2>&1
  code=$?
  [ "$code" -ne 0 ] && FAILED=1
  echo "$name exit=$code ($(($(date +%s) - start))s)"
}

newdb() { psql "$PG/postgres" -q -c "drop database if exists $1 with (force)" -c "create database $1"; }

pg_isready -d "$PG/postgres" >/dev/null || { echo "PostgreSQL não responde em $PG"; exit 1; }
git -C "$REPO" worktree remove --force "$WT" 2>/dev/null
# No Windows, arquivos travados podem sobrar depois do remove.
rm -rf "$WT" && git -C "$REPO" worktree prune
rm -rf "$LOGS" && mkdir -p "$LOGS"
git -C "$REPO" worktree add --detach "$WT" "$COMMIT" >/dev/null 2>&1 || { echo "worktree add falhou"; exit 1; }
cd "$WT" || exit 1
echo "head=$COMMIT node=$(node -v) pnpm=$(pnpm -v) pg=$(psql "$PG/postgres" -tAc 'show server_version')"
for db in "${DB_PREFIX}_test" "${DB_PREFIX}_evals" "${DB_PREFIX}_restore" "${DB_PREFIX}_e2e"; do
  newdb "$db" >/dev/null 2>&1 || { echo "criação de $db falhou"; exit 1; }
done

step install pnpm install --frozen-lockfile
step audit pnpm audit --prod --audit-level high
step typecheck pnpm typecheck
step lint pnpm lint
step format pnpm format:check
TEST_DATABASE_URL="$PG/${DB_PREFIX}_test" step test pnpm test
grep -E "^\s*(Test Files|Tests) " "$LOGS/test.log" | tail -2
EVAL_DATABASE_URL="$PG/${DB_PREFIX}_evals" TEST_DATABASE_URL="$PG/${DB_PREFIX}_test" step evals pnpm evals
grep -E "^Summary:" "$LOGS/evals.log" | tail -1
DATABASE_URL="$PG/${DB_PREFIX}_test" step migrate pnpm release:migrate-and-check
grep -E "release-migrate-and-check" "$LOGS/migrate.log" | tail -1
DATABASE_URL="$PG/${DB_PREFIX}_test" BACKUP_RESTORE_TARGET_DATABASE_URL="$PG/${DB_PREFIX}_restore" \
  CONTROLLED_ENVIRONMENT_NAME=ci-controlled step restore_drill pnpm backup:restore:drill
grep -E "backup-restore-drill:" "$LOGS/restore_drill.log" | tail -1
VITE_API_BASE_URL=https://api.example.test step web_build pnpm --filter @pulso/web build
step playwright_install pnpm exec playwright install chromium
# Só o e2e usa as portas fixas do Playwright: lock compartilhado ao redor dele,
# liberado pelo trap se o script sair no meio. O resto roda sem lock.
if bash scripts/e2e-lock.sh acquire "local-ci-$COMMIT"; then
  trap 'bash scripts/e2e-lock.sh release "local-ci-$COMMIT" >/dev/null 2>&1 || true' EXIT
  TEST_DATABASE_URL="$PG/${DB_PREFIX}_e2e" step e2e pnpm test:e2e
  grep -E "[0-9]+ (passed|failed|flaky|skipped)" "$LOGS/e2e.log" | tail -4
  bash scripts/e2e-lock.sh release "local-ci-$COMMIT" >/dev/null 2>&1 || true
  trap - EXIT
else
  echo "e2e exit=3 (0s) — lock de e2e ocupado por outra run; rode scripts/e2e-lock.sh status"
  FAILED=1
fi

cd "$REPO" && git worktree remove --force "$WT" 2>/dev/null
rm -rf "$WT" && git worktree prune
echo "logs=$LOGS"
[ "$FAILED" -eq 0 ] && echo "local-ci: passed" || echo "local-ci: FAILED"
exit "$FAILED"
