#!/usr/bin/env bash
set -euo pipefail
# Respect an intentional operator stop; only recover an active, unresponsive Gate.
if ! systemctl --user is-active --quiet gate-current.service; then
  exit 0
fi
for attempt in 1 2; do
  if curl --fail --silent --show-error --max-time 5 \
    http://127.0.0.1:8761/oauth/health >/dev/null; then
    exit 0
  fi
  if [[ "$attempt" == 1 ]]; then sleep 2; fi
done
# Check again before recovery, in case an operator stopped Gate during the probes.
if systemctl --user is-active --quiet gate-current.service; then
  echo 'Gate HTTP health failed twice; restarting gate-current.service'
  exec systemctl --user restart gate-current.service
fi
