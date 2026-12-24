#!/usr/bin/env bash
# Retire the outgoing process only when its sessions and connections are idle.
set -euo pipefail
ROOT=/var/www/umamusume
RELEASE="$1"
SERVICE="$2"
SWITCHED_AT="${3:-0}"
[[ "$RELEASE" =~ ^/var/www/umamusume/releases/[a-f0-9]{40}$ ]] || exit 1
[[ "$SERVICE" =~ ^umamusume(@808[01])?\.service$ ]] || exit 1
exec 9>"$ROOT/.deploy.lock"
PORT=8080
if [[ "$SERVICE" =~ @([0-9]+)\.service$ ]]; then
  PORT="${BASH_REMATCH[1]}"
fi
probe() {
  curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/release?drain=1" |
    node -e '
      const state=JSON.parse(require("fs").readFileSync(0,"utf8"));
      if (state.commit !== process.argv[1]) process.exit(1);
      console.log(state.canRetire === true ? "idle" : "canRetire" in state ? "busy" : "legacy");
    ' "${RELEASE##*/}"
}
idle=0
while true; do
  flock 9
  ACTIVE="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).active.service' "$ROOT/shared/deployment.json")"
  [ "$ACTIVE" != "$SERVICE" ] || exit 0
  if [[ "$SERVICE" == *@* ]]; then
    [ "$(readlink -f "$ROOT/slots/$PORT")" = "$RELEASE" ] || exit 0
  fi
  systemctl is-active --quiet "$SERVICE" || exit 0
  status="$(probe 2>/dev/null)" || status=unknown
  # Old builds have no session signal. Preserve their full recovery window.
  if [ "$status" = legacy ] && (( $(date +%s) - SWITCHED_AT >= 1800 )); then
    connections="$(ss -Htn state established "( sport = :$PORT )")" || connections=unknown
    if [ -z "$connections" ]; then status=idle; fi
  fi
  if [ "$status" = idle ]; then
    (( ++idle >= 2 )) && break
  else
    idle=0
  fi
  flock -u 9
  if [ "$status" = legacy ]; then sleep 30; else sleep 5; fi
done
# With both slots alive and the deployment lock held, retire only the old
# battle routing rules. A failed validation or reload leaves the slot serving.
RETIRED_COMMIT="${RELEASE##*/}"
CONF="$ROOT/deploy/nginx-uma-live-wiki.conf"
if grep -Fq "$RETIRED_COMMIT:/api/battle/" "$CONF"; then
  ACTIVE_PORT="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).active.port' "$ROOT/shared/deployment.json")"
  [[ "$ACTIVE_PORT" =~ ^808[01]$ && "$ACTIVE_PORT" != "$PORT" ]] || exit 1
  cp -p "$CONF" "$CONF.before-drain"
  sed "/set .*uma_battle_upstream /s|127\.0\.0\.1:$PORT|127.0.0.1:$ACTIVE_PORT|g" "$CONF" > "$CONF.drain"
  mv -f "$CONF.drain" "$CONF"
  if ! nginx -t || ! systemctl reload nginx; then
    mv -f "$CONF.before-drain" "$CONF"
    exit 1
  fi
  rm "$CONF.before-drain"
fi
systemctl stop "$SERVICE"
node "$ROOT/deploy/deployment-state.js" merge-legacy-news "$ROOT" "$RELEASE"

# The knowledge timer may have collected sources while the old slot was still
# serving a game. Once that process exits, retry a deferred catalog build
# without blocking this drain unit or interrupting the active slot.
retry_deferred_catalog() {
  local state="$ROOT/current/data/auto_update/runner.json"
  local available
  [ -f "$state" ] || return 0
  if ! node - "$state" <<'NODE'
const fs = require('fs');
const state = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
process.exit(state.pending_dependencies?.includes('catalogs') ? 0 : 1);
NODE
  then
    return 0
  fi
  available="$(awk '/^MemAvailable:/ {print int($2/1024); exit}' /proc/meminfo)"
  if [ "${available:-0}" -lt 512 ]; then
    echo "Deferred catalog retry; ${available:-0} MiB available"
    return 0
  fi
  if ! systemctl is-active --quiet umamusume-knowledge.service; then
    systemctl start --no-block umamusume-knowledge.service
    echo "Started deferred catalog retry after draining ${SERVICE}"
  fi
}
retry_deferred_catalog
