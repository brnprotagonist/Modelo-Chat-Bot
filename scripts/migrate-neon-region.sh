#!/usr/bin/env bash
# Migra o banco da Pulso entre projetos Neon, com ensaio e corte.
#
# Uso (todos os IDs explícitos; o script não tem projeto padrão):
#   OLD_PROJECT_ID=<origem> NEW_PROJECT_ID=<destino> \
#     CURRENT_PRODUCTION_PROJECT_ID=<produção atual> \
#     scripts/migrate-neon-region.sh rehearse|final
#
# Modos:
#   rehearse  refaz a restauração completa no projeto de destino e compara as
#             contagens. É DESTRUTIVO para o destino: derruba os schemas dele
#             (DROP SCHEMA ... CASCADE) e apaga os usuários de neon_auth do
#             projeto indicado. Nunca aponte o destino para a produção.
#   final     igual ao rehearse, mas é o passo do corte: derruba os dados do
#             banco de destino, restaura um dump fresco, copia as tabelas de
#             autenticação e imprime os NOMES das variáveis que o operador deve
#             trocar. O script nunca edita /etc/pulso.
#
# Recusa: o script sai antes de qualquer comando destrutivo quando o destino é
# o mesmo projeto da origem ou o projeto de produção atual
# (CURRENT_PRODUCTION_PROJECT_ID).
#
# Segredos: lidos só de arquivos (modo 600) ou variáveis de ambiente. Nada é
# impresso: nem URLs com senha, nem a chave da API, nem a senha do SMTP.
#
# Requisitos: bash, node 20+, curl, pg_dump/pg_restore/psql 18.
#   PG_BIN   diretório das ferramentas 18 (padrão: PATH, depois
#            C:/Users/Bryan/.local/pg18/bin neste computador).
#
# Variáveis obrigatórias (uma de cada par):
#   OLD_PROJECT_ID          projeto Neon de origem
#   NEW_PROJECT_ID          projeto Neon de destino
#   CURRENT_PRODUCTION_PROJECT_ID  projeto que o runtime usa hoje; o destino
#                           não pode ser este
#   OLD_DATABASE_URL        DATABASE_URL administrativa da origem (lida do runtime.env)
#   OLD_DATABASE_URL_FILE   arquivo 600 com essa URL
#   NEON_API_KEY            chave da API do Neon
#   NEON_API_KEY_FILE       arquivo 600 com a chave
#   RESEND_API_KEY          chave do Resend, a mesma do runtime.env
#   RESEND_API_KEY_FILE     arquivo 600 com a chave
#
# Opcionais:
#   ORG_ID                  padrão org-blue-flower-57833312
#   NEW_DB                  padrão neondb
#   NEW_ADMIN_ROLE          padrão neondb_owner
#   RUNTIME_ROLE            padrão pulso_runtime
#   RUNTIME_ENV_FILE        onde gravar DATABASE_URL/NEON_AUTH_BASE_URL/MIGRATION_DATABASE_URL
#                           (padrão ~/.config/pulso/neon-sp-runtime.env, modo 600)
set -euo pipefail
umask 077

MODE=${1:-}
case "$MODE" in
  rehearse | final) ;;
  *)
    echo "uso: $0 rehearse|final" >&2
    exit 2
    ;;
esac

API=https://console.neon.tech/api/v2
ORG_ID=${ORG_ID:-org-blue-flower-57833312}
OLD_PROJECT_ID=${OLD_PROJECT_ID:-}
NEW_PROJECT_ID=${NEW_PROJECT_ID:-}
CURRENT_PRODUCTION_PROJECT_ID=${CURRENT_PRODUCTION_PROJECT_ID:-}
NEW_DB=${NEW_DB:-neondb}
NEW_ADMIN_ROLE=${NEW_ADMIN_ROLE:-neondb_owner}
RUNTIME_ROLE=${RUNTIME_ROLE:-pulso_runtime}
RUNTIME_ENV_FILE=${RUNTIME_ENV_FILE:-$HOME/.config/pulso/neon-sp-runtime.env}
AUTH_DOMAIN=${AUTH_DOMAIN:-https://pulsoadm.dashblock.fun}
AUTH_WEBHOOK=${AUTH_WEBHOOK:-https://pulso-api.dashblock.fun/webhooks/neon-auth}

die() {
  echo "erro: $*" >&2
  exit 1
}

read_secret() {
  local value=$1 file=$2
  if [[ -n ${!value:-} ]]; then
    printf '%s' "${!value}"
  elif [[ -n ${!file:-} ]]; then
    tr -d '\r\n' < "${!file}"
  else
    die "defina $value ou $file"
  fi
}

# Desde a migração de 10/12/2026 os IDs não têm valor padrão: o projeto de
# destino virou a produção. Esta checagem vem antes de qualquer segredo,
# ferramenta ou declaração destrutiva.
for project_var in OLD_PROJECT_ID NEW_PROJECT_ID CURRENT_PRODUCTION_PROJECT_ID; do
  [[ -n ${!project_var:-} ]] || die "defina $project_var (o script não tem projeto padrão)"
done
[[ $OLD_PROJECT_ID != "$NEW_PROJECT_ID" ]] ||
  die "recusado: origem e destino são o mesmo projeto ($NEW_PROJECT_ID)"
[[ $NEW_PROJECT_ID != "$CURRENT_PRODUCTION_PROJECT_ID" ]] ||
  die "recusado: $NEW_PROJECT_ID é o projeto de produção atual; o ensaio e o corte derrubam os dados do destino (DROP SCHEMA ... CASCADE) e não podem apontar para a produção"

OLD_DATABASE_URL=$(read_secret OLD_DATABASE_URL OLD_DATABASE_URL_FILE)
NEON_API_KEY=$(read_secret NEON_API_KEY NEON_API_KEY_FILE)
RESEND_API_KEY=$(read_secret RESEND_API_KEY RESEND_API_KEY_FILE)
[[ $OLD_DATABASE_URL == postgres* ]] || die "OLD_DATABASE_URL inválida"
[[ $NEON_API_KEY == *[![:space:]]* ]] || die "NEON_API_KEY vazia"
[[ $RESEND_API_KEY == re_* ]] || die "RESEND_API_KEY inválida"
# O dump e as contagens usam sempre o host direto.
OLD_DIRECT_URL=${OLD_DATABASE_URL/-pooler./.}

if [[ -n ${PG_BIN:-} ]]; then
  :
elif command -v pg_dump > /dev/null 2>&1 && pg_dump --version | grep -q ' 18\.'; then
  PG_BIN=$(dirname "$(command -v pg_dump)")
elif [[ -d /c/Users/Bryan/.local/pg18/bin ]]; then
  PG_BIN=/c/Users/Bryan/.local/pg18/bin
else
  die "pg_dump 18 não encontrado; defina PG_BIN"
fi
PG_DUMP=$PG_BIN/pg_dump
PG_RESTORE=$PG_BIN/pg_restore
PSQL=$PG_BIN/psql
for tool in "$PG_DUMP" "$PG_RESTORE" "$PSQL"; do
  [[ -x $tool ]] || die "ferramenta ausente: $tool"
done
"$PG_DUMP" --version | grep -q ' 18\.' || die "pg_dump precisa ser da versão 18"
command -v node > /dev/null 2>&1 || die "node não encontrado"
command -v curl > /dev/null 2>&1 || die "curl não encontrado"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/pulso-neon-sp.XXXXXX")
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

# Caminho no formato que os binários do Windows entendem.
winpath() {
  if command -v cygpath > /dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi
}

api() {
  local method=$1 path=$2 out=$3 body=${4:-}
  local extra=()
  [[ -n $body ]] && extra=(--data "$body")
  curl -sS -o "$out" -w '%{http_code}' -X "$method" \
    -H "Authorization: Bearer $NEON_API_KEY" \
    -H 'Content-Type: application/json' \
    "${extra[@]}" "$API$path"
}

json_expr() {
  node -e '
    const fs = require("node:fs");
    const value = new Function("j", "return (" + process.argv[2] + ")")(JSON.parse(fs.readFileSync(process.argv[1], "utf8")));
    if (value === undefined || value === null) process.exit(3);
    console.log(typeof value === "string" ? value : JSON.stringify(value));
  ' "$1" "$2"
}

echo "== projeto novo =="
code=$(api GET "/projects/$NEW_PROJECT_ID?org_id=$ORG_ID" "$WORK/project.json")
[[ $code == 200 ]] || die "não foi possível ler o projeto novo (HTTP $code)"
project_summary=$(node -e '
  const j = require(process.argv[1]).project;
  console.log([j.id, j.name, j.region_id, "pg" + j.pg_version, j.owner?.subscription_type].join(" | "));
' "$WORK/project.json")
echo "projeto: $project_summary"
[[ $(json_expr "$WORK/project.json" 'j.project.pg_version') == 18 ]] || die "projeto novo não é PG18"
[[ $(json_expr "$WORK/project.json" 'j.project.region_id') == aws-sa-east-1 ]] || die "projeto novo não está em aws-sa-east-1"

code=$(api GET "/projects/$NEW_PROJECT_ID/branches?org_id=$ORG_ID" "$WORK/branches.json")
[[ $code == 200 ]] || die "não foi possível listar branches (HTTP $code)"
BRANCH_ID=$(json_expr "$WORK/branches.json" '(j.branches.find((b) => b.primary) || j.branches[0]).id')
echo "branch: $BRANCH_ID  banco: $NEW_DB"

api GET "/projects/$NEW_PROJECT_ID/connection_uri?branch_id=$BRANCH_ID&database_name=$NEW_DB&role_name=$NEW_ADMIN_ROLE&pooled=false" "$WORK/uri.json" > /dev/null
NEW_ADMIN_URL=$(json_expr "$WORK/uri.json" 'j.uri')
[[ $NEW_ADMIN_URL == postgres* ]] || die "não foi possível obter a URL direta do banco novo"

# Credenciais do runtime: reaproveita a senha do arquivo privado para o ensaio
# poder repetir sem trocar a senha do papel a cada execução.
mkdir -p "$(dirname "$RUNTIME_ENV_FILE")"
chmod 700 "$(dirname "$RUNTIME_ENV_FILE")" 2> /dev/null || true
RUNTIME_URL=""
if [[ -f $RUNTIME_ENV_FILE ]]; then
  RUNTIME_URL=$(sed -n 's/^DATABASE_URL=//p' "$RUNTIME_ENV_FILE" | head -n 1 | sed -E 's/^"(.*)"$/\1/')
fi
if [[ $RUNTIME_URL == postgres* ]]; then
  RUNTIME_PASSWORD=$(node -e 'console.log(decodeURIComponent(new URL(process.argv[1]).password))' "$RUNTIME_URL")
else
  RUNTIME_PASSWORD=$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
fi
RUNTIME_URL=$(node -e '
  const u = new URL(process.argv[1]);
  u.username = process.argv[2];
  u.password = process.argv[3];
  console.log(u.toString());
' "$NEW_ADMIN_URL" "$RUNTIME_ROLE" "$RUNTIME_PASSWORD")

echo
echo "== Neon Auth =="
NEON_API_KEY=$NEON_API_KEY OLD_PROJECT_ID=$OLD_PROJECT_ID NEW_PROJECT_ID=$NEW_PROJECT_ID \
  BRANCH_ID=$BRANCH_ID AUTH_DOMAIN=$AUTH_DOMAIN AUTH_WEBHOOK=$AUTH_WEBHOOK \
  RESEND_API_KEY=$RESEND_API_KEY node --input-type=module - "$WORK/auth.log" <<'NODE'
import fs from 'node:fs';

const API = 'https://console.neon.tech/api/v2';
const key = process.env.NEON_API_KEY;
const oldId = process.env.OLD_PROJECT_ID;
const newId = process.env.NEW_PROJECT_ID;
const branch = process.env.BRANCH_ID;
const domain = process.env.AUTH_DOMAIN;
const webhook = process.env.AUTH_WEBHOOK;
const resend = process.env.RESEND_API_KEY;
const logFile = process.argv[2];
const lines = [];
const say = (line) => {
  lines.push(line);
  console.log(line);
};
let failures = 0;

async function call(projectId, path, method = 'GET', body, branchId = branch) {
  const r = await fetch(`${API}/projects/${projectId}/branches/${branchId}/auth${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: r.status, json };
}

async function oldBranch() {
  const r = await fetch(`${API}/projects/${oldId}/branches`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  const json = await r.json();
  const id = (json.branches ?? []).find((b) => b.primary)?.id;
  if (!id) throw new Error('branch principal do projeto antigo não encontrada');
  return id;
}
const oldBranchId = await oldBranch();
const callOld = (path, method = 'GET', body) => call(oldId, path, method, body, oldBranchId);

// 1. Habilita se ainda não estiver habilitado.
let auth = await call(newId, '');
let enabledNow = false;
if (auth.status === 404) {
  const created = await call(newId, '', 'POST', { auth_provider: 'better_auth' });
  if (created.status !== 201) throw new Error(`POST auth: HTTP ${created.status}`);
  auth = { status: 200, json: created.json };
  enabledNow = true;
}
if (auth.status !== 200) throw new Error(`GET auth novo: HTTP ${auth.status}`);
say(`auth_habilitado_agora=${enabledNow} base_url=${auth.json.base_url.replace(/^https:\/\//, '')}`);

// 2. Configuração desejada, igual à de produção.
const emailAndPassword = {
  enabled: true,
  email_verification_method: 'otp',
  require_email_verification: true,
  auto_sign_in_after_verification: true,
  send_verification_email_on_sign_up: true,
  send_verification_email_on_sign_in: true,
  disable_sign_up: false,
  revoke_sessions_on_password_reset: true,
};
const emailProvider = {
  type: 'standard',
  host: 'smtp.resend.com',
  port: 465,
  username: 'resend',
  password: resend,
  sender_email: 'nao-responda@dashblock.fun',
  sender_name: 'Pulso',
};
const hooks = {
  enabled: true,
  webhook_url: webhook,
  enabled_events: ['send.otp'],
  timeout_seconds: 5,
};

async function expectOk(label, promise) {
  const r = await promise;
  if (r.status >= 300) throw new Error(`${label}: HTTP ${r.status}`);
  return r.json;
}
await expectOk('PATCH email_and_password', call(newId, '/email_and_password', 'PATCH', emailAndPassword));
await expectOk('PATCH email_provider', call(newId, '/email_provider', 'PATCH', emailProvider));
await expectOk('PUT webhooks', call(newId, '/webhooks', 'PUT', hooks));
const domains = await expectOk('GET domains', call(newId, '/domains'));
if (!(domains.domains ?? []).some((d) => d.domain === domain)) {
  await expectOk(
    'POST domain',
    call(newId, '/domains', 'POST', { auth_provider: 'better_auth', domain }),
  );
}
const providers = await expectOk('GET oauth_providers', call(newId, '/oauth_providers'));
if ((providers.providers ?? []).some((p) => p.id === 'google')) {
  await expectOk('DELETE google', call(newId, '/oauth_providers/google', 'DELETE'));
}
await expectOk('PATCH config', call(newId, '/config', 'PATCH', { name: 'pulso-producao-sp' }));

// 3. Comparação campo a campo com o projeto antigo.
const [oldPlugins, newPlugins, oldEap, newEap, oldHooks, newHooks, oldDomains, newDomains] =
  await Promise.all([
    callOld('/plugins').then((r) => r.json ?? {}),
    call(newId, '/plugins').then((r) => r.json ?? {}),
    callOld('/email_and_password').then((r) => r.json ?? {}),
    call(newId, '/email_and_password').then((r) => r.json ?? {}),
    callOld('/webhooks').then((r) => r.json ?? {}),
    call(newId, '/webhooks').then((r) => r.json ?? {}),
    callOld('/domains').then((r) => r.json ?? {}),
    call(newId, '/domains').then((r) => r.json ?? {}),
  ]);

function compare(label, a, b, { secret = false } = {}) {
  const av = secret ? (a ? 'definida(' + String(a).slice(-4) + ')' : 'vazia') : JSON.stringify(a);
  const bv = secret ? (b ? 'definida(' + String(b).slice(-4) + ')' : 'vazia') : JSON.stringify(b);
  const ok = secret ? Boolean(a) === Boolean(b) && String(a).slice(-4) === String(b).slice(-4) : av === bv;
  if (!ok) failures += 1;
  say(`${ok ? 'ok    ' : 'DIVERGE'} ${label}: antigo=${av} novo=${bv}`);
}

for (const field of Object.keys(emailAndPassword)) {
  compare(`email_and_password.${field}`, oldEap[field], newEap[field]);
}
const orgFields = ['enabled', 'organization_limit', 'membership_limit', 'creator_role', 'send_invitation_email'];
for (const field of orgFields) {
  compare(`organization.${field}`, oldPlugins.organization?.[field], newPlugins.organization?.[field]);
}
compare('magic_link.enabled', oldPlugins.magic_link?.enabled, newPlugins.magic_link?.enabled);
compare('phone_number.enabled', oldPlugins.phone_number?.enabled, newPlugins.phone_number?.enabled);
compare('oauth_provider.enabled', oldPlugins.oauth_provider?.enabled, newPlugins.oauth_provider?.enabled);
compare('allow_localhost', oldPlugins.allow_localhost, newPlugins.allow_localhost);
for (const field of ['type', 'host', 'port', 'username', 'sender_email', 'sender_name']) {
  compare(`email_provider.${field}`, oldPlugins.email_provider?.[field], newPlugins.email_provider?.[field]);
}
compare(
  'email_provider.password (sufixo)',
  oldPlugins.email_provider?.password,
  newPlugins.email_provider?.password,
  { secret: true },
);
compare('webhooks.enabled', oldHooks.enabled, newHooks.enabled);
compare('webhooks.webhook_url', oldHooks.webhook_url, newHooks.webhook_url);
compare('webhooks.enabled_events', oldHooks.enabled_events, newHooks.enabled_events);
compare('webhooks.timeout_seconds', oldHooks.timeout_seconds, newHooks.timeout_seconds);
compare('domains', (oldDomains.domains ?? []).map((d) => d.domain).sort(), (newDomains.domains ?? []).map((d) => d.domain).sort());
compare('oauth_providers', (oldPlugins.oauth_providers ?? []).map((p) => p.id).sort(), (newPlugins.oauth_providers ?? []).map((p) => p.id).sort());
compare('logs_export.enabled', oldPlugins.logs_export?.enabled ?? false, newPlugins.logs_export?.enabled ?? false);

fs.writeFileSync(logFile, lines.join('\n') + '\n');
if (failures > 0) {
  console.error(`auth: ${failures} configuração(ões) divergente(s)`);
  process.exit(1);
}
say('auth: todas as configurações conferem com o projeto antigo');
fs.appendFileSync(logFile, `BASE_URL=${auth.json.base_url}\n`);
NODE
AUTH_BASE_URL=$(sed -n 's/^BASE_URL=//p' "$WORK/auth.log")
[[ $AUTH_BASE_URL == https://* ]] || die "base URL do Neon Auth não obtida"

echo
echo "== roles e permissões =="
role_exists=$("$PSQL" "$NEW_ADMIN_URL" -At -c "select 1 from pg_roles where rolname='$RUNTIME_ROLE'")
if [[ $role_exists != 1 ]]; then
  # Senha hexadecimal gerada localmente; nunca é impressa.
  "$PSQL" "$NEW_ADMIN_URL" -v ON_ERROR_STOP=1 -q -c \
    "CREATE ROLE $RUNTIME_ROLE LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '$RUNTIME_PASSWORD'" \
    || die "não foi possível criar $RUNTIME_ROLE"
else
  # Mantém a senha do arquivo privado como a senha válida no banco novo.
  "$PSQL" "$NEW_ADMIN_URL" -v ON_ERROR_STOP=1 -q -c \
    "ALTER ROLE $RUNTIME_ROLE PASSWORD '$RUNTIME_PASSWORD'"
fi

echo
echo "== dump do projeto antigo =="
DUMP=$WORK/pulso.dump
"$PG_DUMP" --format=custom --no-owner --no-privileges --exclude-schema=neon_auth \
  --file "$(winpath "$DUMP")" "$OLD_DIRECT_URL" || die "pg_dump falhou"
echo "dump: $(du -h "$DUMP" | cut -f1)"

echo
echo "== restauração no projeto novo =="
SCHEMAS=$("$PSQL" "$OLD_DIRECT_URL" -At -c \
  "select nspname from pg_namespace where nspname not like 'pg\_%' and nspname not in ('information_schema','neon_auth') order by 1")
for schema in $SCHEMAS; do
  [[ $schema == public || $schema =~ ^[a-z_][a-z0-9_]*$ ]] || die "schema inesperado: $schema"
  "$PSQL" "$NEW_ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "SET client_min_messages=warning; DROP SCHEMA IF EXISTS \"$schema\" CASCADE"
done
"$PSQL" "$NEW_ADMIN_URL" -v ON_ERROR_STOP=1 -q -c 'CREATE SCHEMA IF NOT EXISTS public'
"$PG_RESTORE" --no-owner --no-privileges --exit-on-error --dbname "$NEW_ADMIN_URL" "$DUMP" \
  || die "pg_restore falhou"

echo
echo "== tabelas de autenticação =="
for table in organization user account member invitation; do
  exists=$("$PSQL" "$NEW_ADMIN_URL" -At -c \
    "select 1 from pg_tables where schemaname='neon_auth' and tablename='$table'")
  [[ $exists == 1 ]] || die "tabela neon_auth.$table não existe no projeto novo"
done
"$PSQL" "$NEW_ADMIN_URL" -v ON_ERROR_STOP=1 -q -c \
  'DELETE FROM neon_auth.session; DELETE FROM neon_auth.verification; DELETE FROM neon_auth.invitation; DELETE FROM neon_auth.member; DELETE FROM neon_auth.account; DELETE FROM neon_auth.organization; DELETE FROM neon_auth."user"'
# Ordem que respeita as chaves estrangeiras: organization, user, account, member, invitation.
for table in organization user account member invitation; do
  AUTH_DUMP=$WORK/auth-$table.dump
  "$PG_DUMP" --format=custom --no-owner --no-privileges --data-only \
    --table "neon_auth.$table" --file "$(winpath "$AUTH_DUMP")" "$OLD_DIRECT_URL" \
    || die "dump de neon_auth.$table falhou"
  "$PG_RESTORE" --no-owner --no-privileges --exit-on-error --data-only \
    --dbname "$NEW_ADMIN_URL" "$AUTH_DUMP" || die "restore de neon_auth.$table falhou"
done

echo
echo "== permissões do runtime =="
"$PSQL" "$NEW_ADMIN_URL" -v ON_ERROR_STOP=1 -q <<SQL
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO $RUNTIME_ROLE;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO $RUNTIME_ROLE;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO $RUNTIME_ROLE;
REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM $RUNTIME_ROLE;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO $RUNTIME_ROLE;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO $RUNTIME_ROLE;
SQL

umask 077
{
  echo "# Gerado por scripts/migrate-neon-region.sh em $(date -u +%Y-%m-%dT%H:%M:%SZ)."
  echo "# Aplicar no cutover e apagar depois. Valores são segredos."
  echo "DATABASE_URL=$RUNTIME_URL"
  echo "NEON_AUTH_BASE_URL=$AUTH_BASE_URL"
  echo "MIGRATION_DATABASE_URL=$NEW_ADMIN_URL"
} > "$RUNTIME_ENV_FILE"
chmod 600 "$RUNTIME_ENV_FILE"

echo
echo "== contagens por tabela =="
COUNT_SQL=$("$PSQL" "$OLD_DIRECT_URL" -At -c "
  select string_agg(format('select %L as t, count(*)::bigint as n from %I.%I', n.nspname||'.'||c.relname, n.nspname, c.relname), ' union all ')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r','p') and n.nspname not in ('information_schema')
    and n.nspname not like 'pg\_%'")
[[ -n $COUNT_SQL ]] || die "não foi possível montar a consulta de contagens"
printf '%s;\n' "$COUNT_SQL" > "$WORK/counts.sql"
"$PSQL" "$OLD_DIRECT_URL" -At -F'|' -f "$(winpath "$WORK/counts.sql")" | sort > "$WORK/old.counts"
"$PSQL" "$NEW_ADMIN_URL" -At -F'|' -f "$(winpath "$WORK/counts.sql")" | sort > "$WORK/new.counts"

TOTAL=$(wc -l < "$WORK/new.counts" | tr -d ' ')
EXPECTED_DIFF='neon_auth\.(session|verification|jwks|project_config)'
MISMATCH=$(
  comm -3 "$WORK/old.counts" "$WORK/new.counts" \
    | grep -vE "$EXPECTED_DIFF" || true
)
echo "tabelas comparadas: $TOTAL (public, neon_auth e demais schemas de aplicação)"
if [[ -n $MISMATCH ]]; then
  echo "DIVERGÊNCIAS:"
  printf '%s\n' "$MISMATCH"
  die "contagens diferentes entre antigo e novo"
fi
echo "contagens iguais em todas as tabelas migradas"
echo "não migradas por desenho (sessões e JWKS): neon_auth.session, neon_auth.verification, neon_auth.jwks, neon_auth.project_config"

echo
echo "== pronto ($MODE) =="
echo "arquivo privado com os valores novos: $RUNTIME_ENV_FILE (modo 600)"
echo "Troque somente estes nomes:"
echo "  /etc/pulso/runtime.env:            DATABASE_URL, NEON_AUTH_BASE_URL"
echo "  /etc/pulso/administration.json:    migrationDatabaseUrl"
echo "Este script não edita /etc/pulso nem reinicia serviços."
