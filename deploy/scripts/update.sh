#!/usr/bin/env bash
# Prepare and verify a complete release while the old site keeps serving.
set -euo pipefail
ROOT="${1:-/var/www/umamusume}"
ARCHIVE="${2:-}"
PREVIOUS_ARCHIVE="${3:-}"
UMA_USER="${UMA_USER:-alaemiryoung}"
[ "$ROOT" = /var/www/umamusume ] && [ "$UMA_USER" = alaemiryoung ] || {
  echo 'Update systemd/nginx paths before changing the deployment directory.'; exit 1;
}
mkdir -p "$ROOT/releases" "$ROOT/shared" "$ROOT/slots" "$ROOT/deploy"
exec 9>"$ROOT/.deploy.lock"
flock 9
systemctl disable --now umamusume-restart.timer 2>/dev/null || true
WORK="$(mktemp -d)"
ACTIVATED=0
STARTED=0
COMPLETE=0
MEDIA_PUBLISHED=0
LEGACY_DROPIN=0
FAST_CODE_ONLY=0
SERVICE=""
cleanup() {
  if [ "$COMPLETE" = 0 ] && [ "$STARTED" = 1 ]; then systemctl stop "$SERVICE" || true; fi
  rm -rf "$WORK"
}
trap cleanup EXIT
recover() {
  if [ "$MEDIA_PUBLISHED" = 1 ] && [ -f "$WORK/media-backup/changes.json" ]; then
    node "$SRC/deploy/release/media-sync.js" rollback "$ROOT/shared" "$WORK/media-backup"
    chown "$UMA_USER:$UMA_USER" "$ROOT/shared"
  fi
  if [ "$ACTIVATED" = 1 ]; then
    node "$SRC/deploy/release/deployment-state.js" restore "$ROOT" "$WORK/previous-state.json"
    cp "$WORK/previous-nginx.conf" "$ROOT/deploy/nginx-uma-live-wiki.conf"
    nginx -t && systemctl reload nginx
    echo 'Candidate failed; previous site restored, shared news and translations retained.'
  fi
  if [ "$LEGACY_DROPIN" = 1 ]; then rm -f /run/systemd/system/umamusume.service.d/1016-drain.conf; systemctl daemon-reload; fi
}
trap recover ERR
trap 'recover; exit 1' INT TERM
require_release_memory() {
  local minimum="$1" available
  available="$(awk '/^MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo)"
  if [[ ! "$available" =~ ^[0-9]+$ ]] || (( available < minimum )); then
    echo "Deployment deferred before $2: ${available:-unknown} MiB available, need $minimum MiB. Keeping the current site." >&2
    return 1
  fi
}
fetch() { curl -fsSL --retry 2 --connect-timeout 15 --max-time 180 "$@"; }
fetch_file() {
  local url="$1" target="$2" attempt status
  for attempt in 1 2 3; do
    if curl -fsSL --connect-timeout 15 --max-time 480 --speed-time 45 --speed-limit 65536 --continue-at - "$url" -o "$target"; then return 0; else status=$?; fi
    if [ "$status" = 33 ]; then rm -f "$target"; fi
    [ "$attempt" = 3 ] || sleep 2
  done
  return 1
}
verify_checks() {
  local commit="$1" conclusion
  conclusion="$(fetch "https://api.github.com/repos/516735955/uma-live-wiki/commits/$commit/check-runs?check_name=checks&filter=latest" |
    node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{const job=JSON.parse(s).check_runs.find(row=>row.name==="checks"&&row.app?.slug==="github-actions");console.log(job?.conclusion||job?.status||"missing")})')"
  if [ "$conclusion" != success ]; then
    echo "Waiting for successful Code checks for $commit (status: $conclusion); current release retained."
    return 1
  fi
}
prepare_node_dependencies() {
  local cache="$ROOT/deploy/build-deps" node_version
  node_version="$(node --version)"
  if ! { [ -x "$cache/node_modules/.bin/esbuild" ] &&
      cmp -s "$SRC/package-lock.json" "$cache/package-lock.json" &&
      cmp -s "$SRC/package.json" "$cache/package.json" &&
      [ "$(cat "$cache/node-version" 2>/dev/null)" = "$node_version" ]; }; then
    local next
    next="$(mktemp -d "$ROOT/deploy/build-deps.XXXXXX")"
    cp "$SRC/package.json" "$SRC/package-lock.json" "$next/"
    if ! npm ci --prefix "$next" --include=dev --no-audit --no-fund; then rm -rf "$next"; return 1; fi
    printf '%s\n' "$node_version" > "$next/node-version"
    rm -rf "$cache"
    mv "$next" "$cache"
  fi
  ln -s "$cache/node_modules" "$SRC/node_modules"
}
RUNNING="$(node -p 'require(process.argv[1]).commit' "$ROOT/current/release.json")"
[[ "$RUNNING" =~ ^[a-f0-9]{40}$ ]] || { echo 'Invalid current release commit'; exit 1; }
SOURCE_CACHE="$ROOT/deploy/source-cache"
PREVIOUS_TREE="$SOURCE_CACHE/$RUNNING.prepared"
mkdir -p "$SOURCE_CACHE"
if [ -n "$ARCHIVE" ]; then
  [ -f "$ARCHIVE" ] || { echo 'Release archive not found'; exit 1; }
  require_release_memory 640 'archive preparation'
  mkdir "$WORK/source"
  tar --no-same-owner -xzf "$ARCHIVE" -C "$WORK/source"
  SRC="$WORK/source"
else
  SHA="$(fetch https://api.github.com/repos/516735955/uma-live-wiki/commits/main | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>console.log(JSON.parse(s).sha))')"
  [[ "$SHA" =~ ^[a-f0-9]{40}$ ]] || { echo 'Cannot resolve main commit'; exit 1; }
  if [ "$SHA" = "$RUNNING" ]; then echo "Already serving latest main $SHA"; COMPLETE=1; exit 0; fi
  if [ "$(cat "$ROOT/deploy/rollback-hold" 2>/dev/null || true)" = "$SHA" ]; then echo "Holding rolled-back commit $SHA"; COMPLETE=1; exit 0; fi
  verify_checks "$SHA" || { COMPLETE=1; exit 0; }
  STATUS="$(fetch "https://api.github.com/repos/516735955/uma-live-wiki/compare/$RUNNING...$SHA" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>console.log(JSON.parse(s).status))')"
  [ "$STATUS" = ahead ] || { echo 'Refusing an older or unrelated main commit'; exit 1; }
  # Let the outgoing process finish its games before downloading and building.
  if systemctl is-active --quiet umamusume@8080.service && systemctl is-active --quiet umamusume@8081.service; then
    echo 'Previous slot is still draining. The next update will retry.'
    COMPLETE=1
    exit 0
  fi
  require_release_memory 640 'source download' || { COMPLETE=1; exit 0; }
  SOURCE_ARCHIVE="$SOURCE_CACHE/$SHA.partial"
  # Keep interrupted downloads resumable across runs without blocking a prepared release.
  flock -u 9
  exec 7>"$ROOT/.source-fetch.lock"
  flock -n 7 || { COMPLETE=1; exit 0; }
  if [ -d "$PREVIOUS_TREE" ] && node "$ROOT/deploy/fetch-source.js" "$SHA" "$PREVIOUS_TREE" "$WORK/incremental"; then
    mv "$WORK/incremental" "$WORK/source"
  else
    fetch_file "https://codeload.github.com/516735955/uma-live-wiki/tar.gz/$SHA" "$SOURCE_ARCHIVE"
    mv "$SOURCE_ARCHIVE" "$WORK/source.tgz"
  fi
  flock -u 7
  flock 9
  if [ "$(node -p 'require(process.argv[1]).commit' "$ROOT/current/release.json")" != "$RUNNING" ] ||
     [ "$(cat "$ROOT/deploy/rollback-hold" 2>/dev/null || true)" = "$SHA" ]; then
    COMPLETE=1
    exit 0
  fi
  require_release_memory 640 'source build'
  if [ -f "$WORK/source.tgz" ]; then
    mkdir "$WORK/source"
    tar -xzf "$WORK/source.tgz" -C "$WORK/source" --strip-components=1
  fi
  SRC="$WORK/source"
  printf '%s\n' "$RUNNING" > "$WORK/ancestors"
  prepare_node_dependencies
  node "$SRC/deploy/release/prepare-release.js" "$SRC" "$SHA" "$WORK/ancestors"
  unlink "$SRC/node_modules"
fi
[ -f "$SRC/release.json" ] || { echo 'Use: node deploy/release/package-release.js HEAD /tmp/uma-release.tgz'; exit 1; }
SHA="$(node -p 'require(process.argv[1]).commit' "$SRC/release.json")"
[[ "$SHA" =~ ^[a-f0-9]{40}$ ]] || { echo 'Invalid release commit'; exit 1; }
if [ "$SHA" = "$RUNNING" ]; then echo "Already serving $SHA"; COMPLETE=1; exit 0; fi
if [ -n "$ARCHIVE" ]; then
  verify_checks "$SHA" || exit 1
  MAIN_STATUS="$(fetch "https://api.github.com/repos/516735955/uma-live-wiki/compare/$SHA...main" |
    node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>console.log(JSON.parse(s).status))')"
  [[ "$MAIN_STATUS" = identical || "$MAIN_STATUS" = ahead ]] || { echo 'Release commit is outside main'; exit 1; }
fi
node - "$SRC/release.json" "$RUNNING" <<'NODE'
const incoming = require(process.argv[2]);
if (!incoming.ancestors.includes(process.argv[3])) {
  console.error('Refusing an older or unrelated archive'); process.exit(1);
}
NODE
OLD="$(readlink -f "$ROOT/current")"
if ! python3 -c 'import PIL, bs4, openpyxl, lxml, html5lib, opencc, importlib.util, shutil; opencc.OpenCC("t2s"); assert shutil.which("pdftotext") or importlib.util.find_spec("pypdf")' ||
    ! command -v ffmpeg >/dev/null || ! command -v tesseract >/dev/null ||
    ! timeout 15 yt-dlp --help > "$WORK/yt-dlp-help" || ! grep -q -- '--js-runtimes' "$WORK/yt-dlp-help"; then
  echo 'Provision the documented runtime dependencies before deploying; current release retained.'
  exit 1
fi
PREVIOUS_SOURCE="$WORK/previous-source"
PREVIOUS_PREPARED="${PREVIOUS_ARCHIVE:-$SOURCE_CACHE/$RUNNING.prepared.tgz}"
if [ -z "$PREVIOUS_ARCHIVE" ] && [ -d "$PREVIOUS_TREE" ]; then
  PREVIOUS_SOURCE="$PREVIOUS_TREE"
  [ "$(node -p 'require(process.argv[1]).commit' "$PREVIOUS_SOURCE/release.json")" = "$RUNNING" ] || { echo 'Cached source mismatch'; exit 1; }
elif [ -f "$PREVIOUS_PREPARED" ]; then
  mkdir "$PREVIOUS_SOURCE"
  tar -xzf "$PREVIOUS_PREPARED" -C "$PREVIOUS_SOURCE"
  [ "$(node -p 'require(process.argv[1]).commit' "$PREVIOUS_SOURCE/release.json")" = "$RUNNING" ] || { echo 'Previous source archive mismatch'; exit 1; }
else
  [ -z "$PREVIOUS_ARCHIVE" ] || { echo 'Previous source archive not found'; exit 1; }
  PREVIOUS_RAW="$SOURCE_CACHE/$RUNNING.raw.tgz"
  if [ ! -f "$PREVIOUS_RAW" ]; then
    PREVIOUS_RAW="$WORK/previous-source.tgz"
    flock -u 9
    fetch_file "https://codeload.github.com/516735955/uma-live-wiki/tar.gz/$RUNNING" "$PREVIOUS_RAW"
    flock 9
    if [ "$(node -p 'require(process.argv[1]).commit' "$ROOT/current/release.json")" != "$RUNNING" ] ||
       [ "$(cat "$ROOT/deploy/rollback-hold" 2>/dev/null || true)" = "$SHA" ]; then
      COMPLETE=1
      exit 0
    fi
  fi
  mkdir "$PREVIOUS_SOURCE"
  tar -xzf "$PREVIOUS_RAW" -C "$PREVIOUS_SOURCE" --strip-components=1
fi
if [ -f "$SRC/release-delta.json" ]; then
  node "$SRC/deploy/release/release-delta.js" apply "$SRC" "$PREVIOUS_SOURCE" --base "$RUNNING"
  mv "$SRC/release-delta.json" "$WORK/applied-delta.json"
  FAST_CODE_ONLY="$(node "$SRC/deploy/release/release-scope.js" "$WORK/applied-delta.json")"
fi
if [ "$FAST_CODE_ONLY" = 0 ] && [ -z "$ARCHIVE" ] && [ ! -f "$WORK/applied-delta.json" ] &&
   [ -d "$SRC/data" ] && [ -d "$PREVIOUS_SOURCE/data" ]; then
  FAST_CODE_ONLY="$(node "$SRC/deploy/release/release-scope.js" "$SRC" "$PREVIOUS_SOURCE")"
fi
require_release_memory 640 'code staging'
STAGED_CODE="$WORK/staged-code"
mkdir "$STAGED_CODE"
find "$SRC" -mindepth 1 -maxdepth 1 ! -name data -exec cp -a -t "$STAGED_CODE" -- {} +
echo 'Waiting for source updates; the old site remains available.'
mkdir -p "$ROOT/shared/data/auto_update"
exec 8>"$ROOT/shared/data/auto_update/.lock"
flock -w 21600 8 || { echo 'Source lock remains busy after six hours; current site retained.'; exit 1; }
node "$SRC/deploy/release/deployment-state.js" initialize "$ROOT" > "$WORK/previous-state.json"
PORT="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).active.port===8080?8081:8080' "$WORK/previous-state.json")"
OLD_SERVICE="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).active.service' "$WORK/previous-state.json")"
OLD_PORT="$(node -p 'require(process.argv[1]).active.port' "$WORK/previous-state.json")"
SERVICE="umamusume@$PORT.service"
if systemctl is-active --quiet "$SERVICE"; then
  echo "Slot $PORT is still draining. The current release remains active until the next update."
  exit 1
fi
require_release_memory 640 'data staging'
RELEASE="$ROOT/releases/$SHA"
[ ! -e "$RELEASE" ] || rm -rf "$RELEASE"
mv -T "$STAGED_CODE" "$RELEASE"
GENERATION="$ROOT/shared/datasets/$SHA-$(date +%s)"
LIVE_SOURCE="$ROOT/shared"
if [ ! -f "$PREVIOUS_SOURCE/src/web/index.html" ]; then
  # Keep both historical inputs intact for rollback. Only migrate staging copies.
  require_release_memory 640 'source layout migration'
  node "$SRC/deploy/release/layout.js" "$PREVIOUS_SOURCE" "$OLD" "$WORK/migration"
  PREVIOUS_SOURCE="$WORK/migration/base"
  LIVE_SOURCE="$WORK/migration/live"
fi
node "$SRC/deploy/release/data-sync.js" stage "$SRC/data" "$PREVIOUS_SOURCE/data" "$LIVE_SOURCE/data" "$GENERATION"
node "$SRC/deploy/release/deployment-state.js" prepare-data "$ROOT" "$GENERATION"
ln -s "$GENERATION" "$RELEASE/data"
for name in trans_cache.json baidu.conf.json; do
  filename="${name//_/-}"
  if [ ! -f "$ROOT/shared/$name" ]; then
    if [ -f "$OLD/src/server/$filename" ]; then cp -aL "$OLD/src/server/$filename" "$ROOT/shared/$name";
    elif [ -f "$OLD/uma_tools/$name" ]; then cp -aL "$OLD/uma_tools/$name" "$ROOT/shared/$name";
    elif [ -f "$SRC/src/server/$filename" ]; then cp -a "$SRC/src/server/$filename" "$ROOT/shared/$name"; fi
  fi
  if [ -f "$ROOT/shared/$name" ]; then ln -sfn "$ROOT/shared/$name" "$RELEASE/src/server/$filename"; fi
done
node "$SRC/deploy/release/media-sync.js" stage "$SRC" "$PREVIOUS_SOURCE" "$LIVE_SOURCE" "$RELEASE"
if [ "$FAST_CODE_ONLY" = 1 ]; then
  if ! node - "$GENERATION/auto_update/runner.json" <<'NODE'
const state = JSON.parse(require('fs').readFileSync(process.argv[2], 'utf8'));
if (state.pending_dependencies?.length || state.collecting || state.steps?.catalogs?.status !== 'ok') process.exit(1);
NODE
  then
    echo 'Active sources have pending work. Running full builders.'
    FAST_CODE_ONLY=0
  fi
fi
if [ "$FAST_CODE_ONLY" = 1 ]; then
  # data-sync deliberately excludes SQLite and WAL sidecars. Reconstruct the
  # candidate index from the six staged exports before using the fast path.
  # Any missing or inconsistent input falls back to the full builders.
  for catalog_file in \
    generated/catalog-manifest.json generated/events-catalog.json generated/song-catalog.json \
    generated/creator-catalog.json generated/appearance-index.json generated/voice-actor-profiles.json \
    sources/events/venues.json generated/anime-catalog.json generated/anime-relation-index.json \
    generated/pedigree-data.js sources/battle/song-pool.json; do
    if [ ! -s "$GENERATION/$catalog_file" ]; then
      echo "Code-only fast path lacks $catalog_file; falling back to full catalog builders."
      FAST_CODE_ONLY=0
      break
    fi
  done
  if [ "$FAST_CODE_ONLY" = 1 ] &&
     ! python3 "$RELEASE/pipelines/builders/catalog_database.py" "$GENERATION"; then
    echo 'Code-only catalog reconstruction failed; falling back to full catalog builders.'
    FAST_CODE_ONLY=0
    rm -f "$GENERATION/.catalog.sqlite3" "$GENERATION/.catalog.sqlite3-wal" "$GENERATION/.catalog.sqlite3-shm"
  fi
fi
if [ "$FAST_CODE_ONLY" = 0 ]; then
  python3 "$RELEASE/pipelines/builders/update_events.py"
  python3 "$RELEASE/pipelines/battle_assets/build_song_pool.py"
else
  echo 'Reused staged exports and rebuilt the database for a code-only release.'
fi
if [ "$FAST_CODE_ONLY" = 0 ] && [ -f "$RELEASE/data/sources/battle/solo-manifest.json" ]; then
  if ! timeout 1800 python3 "$RELEASE/pipelines/battle_assets/refresh_audible_segments.py" \
      "$RELEASE/data/sources/battle/solo-manifest.json" "$ROOT/shared/assets/battle" \
      --cache "$ROOT/shared/assets/battle/.solo-acoustic-cache.json"; then
    echo 'Solo vocal acoustic measurement incomplete; refusing to publish the candidate release.' >&2
    exit 1
  fi
fi
if [ "$FAST_CODE_ONLY" = 0 ] && [ ! -f "$RELEASE/data/auto_update/entity_localizations.json" ]; then
  node "$RELEASE/pipelines/localization/localize-entities.js" --initialize --no-api
fi
if [ "$FAST_CODE_ONLY" = 0 ] && ! timeout 120 python3 "$RELEASE/pipelines/synchronization/sync_event_images.py" --missing-only; then
  echo 'Event artwork prefetch incomplete; retaining verified cached artwork and local default covers.'
fi
if [ "$FAST_CODE_ONLY" = 0 ]; then
  python3 "$RELEASE/pipelines/builders/build_anime_catalog.py"
  python3 "$RELEASE/pipelines/builders/build_pedigree.py"
fi
node - "$RELEASE/src/server" "$GENERATION" <<'NODE'
const [tools, data] = process.argv.slice(2);
const { CatalogStore } = require(tools + '/catalog-store');
const { AnimeStore } = require(tools + '/anime-store');
const catalog = new CatalogStore(data);
Promise.all([catalog.get(), catalog.home(), new AnimeStore(data).response('index')]).then(([snapshot]) => {
  if (snapshot.storage_source !== 'sqlite') throw new Error('Candidate did not read the migrated SQLite catalog');
  console.log('Verified SQLite catalog', snapshot.buildId, snapshot.eventRows.length, 'events', snapshot.songRows.length, 'songs');
}).catch(error => { console.error(error); process.exitCode = 1; });
NODE
mkdir -p "$ROOT/shared/assets" "$ROOT/shared/backups"
cp -a "$RELEASE/assets/." "$ROOT/shared/assets/"
rm -rf "$RELEASE/assets"
ln -s "$ROOT/shared/assets" "$RELEASE/assets"
if [ -f "$ROOT/shared/runtime/auto_update/news.sqlite" ]; then
  python3 "$RELEASE/pipelines/shared/archive_news.py" --database "$ROOT/shared/runtime/auto_update/news.sqlite" --backup "$ROOT/shared/backups/news-$(date +%Y%m%d-%H%M%S).sqlite"
fi
install -d -o "$UMA_USER" -g "$UMA_USER" "$ROOT/shared/runtime/auto_update"
chown -R "$UMA_USER:$UMA_USER" "$RELEASE" "$GENERATION"
chown "$UMA_USER:$UMA_USER" "$ROOT/shared" "$ROOT/shared/assets" "$ROOT/shared/runtime"
# The image sync replaces this private runtime file as root, outside the release tree.
EVENT_STATE="$ROOT/shared/runtime/auto_update/event-images.json"
if [ -f "$EVENT_STATE" ]; then chown --no-dereference "$UMA_USER:$UMA_USER" "$EVENT_STATE"; fi
find "$GENERATION" -type d -exec chmod 0755 {} +
find "$GENERATION" -type f \( -name '*.json' -o -name '*.js' \) -exec chmod 0644 {} +
runuser -u "$UMA_USER" -- env NEWS_RUNTIME_DIR="$ROOT/shared/runtime" python3 "$RELEASE/pipelines/synchronization/sync_news_sources.py" --restore-reviewed --database "$ROOT/shared/runtime/auto_update/news.sqlite"
node --check "$RELEASE/src/server/index.js"
require_release_memory 640 'candidate startup'
install -m 0644 "$RELEASE/deploy/systemd/umamusume@.service" /etc/systemd/system/umamusume@.service
install -m 0644 "$RELEASE/deploy/systemd/umamusume-battle-assets.service" /etc/systemd/system/umamusume-battle-assets.service
install -m 0644 "$RELEASE/deploy/systemd/umamusume-battle-assets.timer" /etc/systemd/system/umamusume-battle-assets.timer
install -m 0644 "$RELEASE/deploy/systemd/umamusume-knowledge.service" /etc/systemd/system/umamusume-knowledge.service
install -m 0644 "$RELEASE/deploy/systemd/umamusume-knowledge.timer" /etc/systemd/system/umamusume-knowledge.timer
if [ "$OLD_SERVICE" = umamusume.service ]; then
  mkdir -p /run/systemd/system/umamusume.service.d
  printf '[Service]\nRestart=no\n' > /run/systemd/system/umamusume.service.d/1016-drain.conf
  LEGACY_DROPIN=1
fi
ln -sfn "$RELEASE" "$ROOT/slots/$PORT"
systemctl daemon-reload
if [ "$PORT" = 8080 ] && systemctl is-active --quiet umamusume.service; then
  systemctl stop umamusume.service
fi
systemctl start "$SERVICE"
STARTED=1
for attempt in {1..30}; do
  if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/release" >/dev/null; then break; fi
  sleep 1
done
runuser -u "$UMA_USER" -- python3 "$RELEASE/pipelines/battle_assets/prepare_song_audio.py" \
  "$RELEASE/data/sources/battle/song-pool.json" "$ROOT/shared/assets/battle" --origin "http://127.0.0.1:$PORT"
node "$RELEASE/deploy/release/check-deployment.js" "http://127.0.0.1:$PORT" "$SHA"
require_release_memory 384 'media publication'
if [ ! -e "$ROOT/shared/media" ]; then
  mv "$RELEASE/media" "$ROOT/shared/media"
else
  MEDIA_PUBLISHED=1
  node "$SRC/deploy/release/media-sync.js" publish "$RELEASE" "$ROOT/shared" "$WORK/media-backup"
  rm -rf "$RELEASE/media"
fi
ln -s "$ROOT/shared/media" "$RELEASE/media"
require_release_memory 256 'traffic switch'
cp "$ROOT/deploy/nginx-uma-live-wiki.conf" "$WORK/previous-nginx.conf"
sed -e "s|root /var/www/umamusume/current;|root $RELEASE;|" \
    -e "s|127.0.0.1:8080|127.0.0.1:$PORT|" \
    -e "s|UMA_DRAIN_COMMIT|$RUNNING|" -e "s|UMA_DRAIN_ADDRESS|127.0.0.1:$OLD_PORT|" \
    "$RELEASE/deploy/nginx/nginx-uma-live-wiki.conf" > "$ROOT/deploy/nginx-uma-live-wiki.conf.next"
mv -f "$ROOT/deploy/nginx-uma-live-wiki.conf.next" "$ROOT/deploy/nginx-uma-live-wiki.conf"
ACTIVATED=1
nginx -t
node "$SRC/deploy/release/deployment-state.js" activate "$ROOT" "$RELEASE" "$PORT"
systemctl reload nginx
PUBLIC_URL="${UMA_PUBLIC_URL:-https://umamusumelivewiki.top}"
# A graceful reload can still serve the previous slot to a fresh connection.
# Wait for the new public route, then exercise the complete release checker.
for attempt in {1..20}; do
  if public_commit="$(curl -fsS --connect-timeout 2 --max-time 4 "${PUBLIC_URL%/}/api/release" |
      node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).commit' 2>/dev/null)" && [ "$public_commit" = "$SHA" ]; then
    break
  fi
  sleep 1
done
node "$RELEASE/deploy/release/check-deployment.js" "$PUBLIC_URL" "$SHA"
systemctl is-active "$SERVICE"
systemctl disable --now umamusume-restart.timer 2>/dev/null || true
for name in update.sh rollback.sh drain-release.sh; do install -m 0755 "$RELEASE/deploy/scripts/$name" "$ROOT/deploy/$name"; done
install -m 0644 "$RELEASE/deploy/release/deployment-state.js" "$ROOT/deploy/deployment-state.js"
install -m 0644 "$RELEASE/deploy/release/fetch-source.js" "$ROOT/deploy/fetch-source.js"
install -m 0644 "$RELEASE/src/server/news-content.js" "$ROOT/deploy/news-content.js"
install -m 0644 "$RELEASE/deploy/release/check-deployment.js" "$ROOT/deploy/check_deployment.js"
install -m 0644 "$RELEASE/deploy/nginx/nginx-uma-live-wiki.conf" "$ROOT/deploy/nginx-template.conf"
install -m 0644 "$RELEASE/deploy/systemd/umamusume-update.service" /etc/systemd/system/umamusume-update.service
install -m 0644 "$RELEASE/deploy/systemd/umamusume-update.timer" /etc/systemd/system/umamusume-update.timer
systemctl daemon-reload
systemctl enable umamusume-update.timer
systemctl restart umamusume-update.timer
systemctl enable --now umamusume-battle-assets.timer
systemctl enable --now umamusume-knowledge.timer
if crontab -l > "$WORK/root-cron" 2>/dev/null; then
  awk '!(/\/var\/www\/umamusume(\/|[[:space:]\042\047]|$)/ && /git pull/)' "$WORK/root-cron" > "$WORK/root-cron-next"
  crontab "$WORK/root-cron-next"
fi
systemd-run --collect --unit="uma-drain-$PORT-$(date +%s)" --on-active=5s --timer-property=AccuracySec=1s /bin/bash "$ROOT/deploy/drain-release.sh" "$OLD" "$OLD_SERVICE" "$(date +%s)"
node "$RELEASE/deploy/release/cleanup-releases.js" "$ROOT" "$SHA" "$OLD"
systemctl enable "$SERVICE"
systemctl disable "$OLD_SERVICE" 2>/dev/null || true
ACTIVATED=0
MEDIA_PUBLISHED=0
COMPLETE=1
# Cache the complete reconstructed input separately from mutable live files.
CACHE_TARGET="$SOURCE_CACHE/$SHA.prepared"
if mv -T "$SRC" "$CACHE_TARGET"; then
  if [ -d "$PREVIOUS_TREE" ]; then rm -rf "$PREVIOUS_TREE"; fi
  find "$SOURCE_CACHE" -maxdepth 1 -type f -name '*.tgz' -delete
else
  echo 'Previous source cache retained. The next update can retrieve the committed source.'
fi
echo "Published $SHA on $PORT. The previous instance retires when idle. New main commits are checked every 15 minutes."
