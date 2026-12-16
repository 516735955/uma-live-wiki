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
systemctl stop "$SERVICE"
node "$ROOT/deploy/deployment-state.js" merge-legacy-news "$ROOT" "$RELEASE"
