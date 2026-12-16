#!/bin/sh
# Lock de e2e compartilhado entre as runs desta máquina (POSIX, Git Bash).
#
# As portas do Playwright são fixas (3001, 4010, 5173), então só uma run roda
# e2e por vez. Uso:
#   scripts/e2e-lock.sh acquire <dono> [max_tries] [intervalo_s]
#   scripts/e2e-lock.sh release <dono> [pid]
#   scripts/e2e-lock.sh status
# O caminho vem de PULSO_E2E_LOCK (padrão $HOME/.pulso-e2e.lock). `acquire`
# tenta o mkdir do lock até max_tries vezes (padrão 240), esperando
# intervalo_s entre tentativas (padrão 30), e grava dono, pid e started_at
# (UTC) num arquivo `info` dentro do lock; ao desistir, imprime o info atual
# e sai com 3. `release` só remove o lock quando o dono confere (e o pid,
# quando informado) e sai com 4 se não conferir. Até `status` (held/free,
# info e idade em minutos) é só leitura.
#
# Nunca apague o lock de outra run nem o remova por idade: se travar, rode
# `status`, mostre a saída e avise o Brian.
set -u

LOCK_DIR="${PULSO_E2E_LOCK:-$HOME/.pulso-e2e.lock}"
INFO_FILE="$LOCK_DIR/info"

info_value() { # info_value <chave>: valor ou vazio
  [ -f "$INFO_FILE" ] || return 0
  while IFS='=' read -r key value; do
    if [ "$key" = "$1" ]; then
      printf '%s\n' "$value"
      return 0
    fi
  done <"$INFO_FILE"
  return 0
}

print_info() {
  if [ -f "$INFO_FILE" ]; then
    cat "$INFO_FILE"
  else
    echo "(sem info)"
  fi
}

acquire() {
  owner="${1:-}"
  if [ -z "$owner" ]; then
    echo "uso: e2e-lock.sh acquire <dono> [max_tries] [intervalo_s]" >&2
    exit 2
  fi
  max_tries="${2:-240}"
  interval="${3:-30}"
  tries=0
  while :; do
    if mkdir "$LOCK_DIR" 2>/dev/null; then
      {
        printf 'owner=%s\n' "$owner"
        printf 'pid=%s\n' "$$"
        printf 'started_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      } >"$INFO_FILE"
      echo "e2e lock adquirido por $owner ($LOCK_DIR)"
      exit 0
    fi
    tries=$((tries + 1))
    if [ "$tries" -ge "$max_tries" ]; then
      echo "e2e lock ocupado; aquisição desistiu após $max_tries tentativa(s). Info atual:"
      print_info
      exit 3
    fi
    sleep "$interval"
  done
}

release() {
  owner="${1:-}"
  pid_arg="${2:-}"
  if [ -z "$owner" ]; then
    echo "uso: e2e-lock.sh release <dono> [pid]" >&2
    exit 2
  fi
  case "$LOCK_DIR" in
  '' | / | . | ..)
    echo "release recusado: PULSO_E2E_LOCK inseguro ($LOCK_DIR)" >&2
    exit 4
    ;;
  esac
  if [ ! -d "$LOCK_DIR" ]; then
    echo "release recusado: e2e lock livre, nada a liberar" >&2
    exit 4
  fi
  held_owner="$(info_value owner)"
  held_pid="$(info_value pid)"
  if [ "$held_owner" != "$owner" ] || { [ -n "$pid_arg" ] && [ "$held_pid" != "$pid_arg" ]; }; then
    echo "release recusado: lock de '$held_owner' (pid $held_pid), não de '$owner'" >&2
    exit 4
  fi
  rm -f "$INFO_FILE"
  rmdir "$LOCK_DIR" 2>/dev/null || rm -rf "$LOCK_DIR"
  echo "e2e lock liberado por $owner"
  exit 0
}

status() {
  if [ ! -d "$LOCK_DIR" ]; then
    echo "free"
    exit 0
  fi
  echo "held"
  print_info
  started="$(info_value started_at)"
  start_epoch=""
  [ -n "$started" ] && start_epoch="$(date -u -d "$started" +%s 2>/dev/null || true)"
  # Lock antigo sem info: a idade vem da modificação do diretório.
  [ -z "$start_epoch" ] && start_epoch="$(date -u -r "$LOCK_DIR" +%s 2>/dev/null || true)"
  if [ -n "$start_epoch" ]; then
    age_minutes=$((($(date -u +%s) - start_epoch) / 60))
    [ "$age_minutes" -lt 0 ] && age_minutes=0
    echo "age_minutes=$age_minutes"
  fi
  exit 0
}

command="${1:-}"
[ $# -gt 0 ] && shift
case "$command" in
acquire) acquire "$@" ;;
release) release "$@" ;;
status) status ;;
*)
  echo "uso: e2e-lock.sh acquire <dono> [max_tries] [intervalo_s] | release <dono> [pid] | status" >&2
  exit 2
  ;;
esac
