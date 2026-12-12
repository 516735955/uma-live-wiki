#!/usr/bin/env bash
# Run on the server. Default to inspection only, including after an interrupted update.
set -euo pipefail
ROOT=/var/www/umamusume
cd "$ROOT/current"
case "${1:---status}" in
  --status|--refresh|--verify) ;;
  *) echo 'Usage: bash deploy/check-battle-server.sh [--status|--refresh|--verify]' >&2; exit 2 ;;
esac

date
uptime
free -h
df -h "$ROOT"
systemctl show umamusume@8080 umamusume@8081 umamusume-battle-assets.service \
  -p Id -p ActiveState -p Result -p MemoryCurrent -p MemoryPeak
systemctl list-timers --no-pager umamusume-battle-assets.timer
journalctl -k --since '24 hours ago' --no-pager -g 'oom-kill|Out of memory|Killed process' -n 8 || true
journalctl -u umamusume-battle-assets.service -n 10 --no-pager || true

PORT="$(node -p 'require(process.argv[1]).active.port' "$ROOT/shared/deployment.json")"
SHA="$(node -p 'require("./release.json").commit')"
[[ "$PORT" =~ ^808[01]$ ]]
printf 'Active %s on %s\n' "$SHA" "$PORT"
BASE="http://127.0.0.1:$PORT"
curl -fsS --max-time 10 "$BASE/api/release" | node -e '
  const info = JSON.parse(require("fs").readFileSync(0));
  require("node:assert/strict").equal(info.commit, process.argv[1]);
' "$SHA"
if [[ "${1:---status}" == --status ]]; then exit 0; fi

if [[ "$1" == --refresh ]]; then
  systemctl start umamusume-battle-assets.service
fi
systemctl is-active --quiet umamusume-battle-assets.timer
ASSETS="$ROOT/shared/assets/battle"
nice -n 12 node deploy/verify-battle-library.js "$ASSETS"
curl -fsS --max-time 30 "$BASE/api/battle/bootstrap?shape=compact&deferVoice=1" | node -e '
  const assert = require("node:assert/strict");
  const data = JSON.parse(require("fs").readFileSync(0));
  const full = Object.keys(require(process.argv[1]).tracks).length;
  assert.equal(data.pools.song.recordings, full);
  assert.equal(data.practiceSongPool.recordings, full);
  console.log("Online timed and practice pools", full);
' "$ASSETS/song/full/index.json"
node uma_tools/check_deployment.js "$BASE" "$SHA"
