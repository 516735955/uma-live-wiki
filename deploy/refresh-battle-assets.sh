#!/usr/bin/env bash
# Share the release lock while scanning. A waiting job must not block the old instance from retiring.
set -euo pipefail
ROOT=/var/www/umamusume
UMA_USER=alaemiryoung
exec 9<"$ROOT/.deploy.lock"
for attempt in {1..100}; do
  if flock -s -n 9; then
    # Leave at least 128 MiB for other requests above the job's 512 MiB ceiling.
    if ! (systemctl is-active --quiet umamusume@8080.service && systemctl is-active --quiet umamusume@8081.service) &&
       awk '/^MemAvailable:/ {ok=($2>=655360)} END {exit !ok}' /proc/meminfo; then
      cd "$ROOT/current"
      /usr/sbin/runuser -u "$UMA_USER" -- /usr/bin/node uma_tools/battle_assets/ingest-battle-assets.js ||
        echo "Asset reconciliation reported failures; publishing verified entries." >&2
      /usr/sbin/runuser -u "$UMA_USER" -- /usr/bin/node uma_tools/battle_assets/update-catalog.js
      PORT="$(/usr/bin/node deploy/deployment-state.js read "$ROOT" | /usr/bin/node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>console.log(JSON.parse(s).active.port))')"
      systemctl restart "umamusume@$PORT.service"
      echo "Published pool reloaded on port $PORT."
      flock -u 9
      exit 0
    fi
    flock -u 9
  fi
  if (( attempt == 1 )); then echo "Waiting for the release switch or memory pressure to clear."; fi
  sleep 30
done
echo "Resource scan deferred after 50 minutes without spare capacity." >&2
exit 1
