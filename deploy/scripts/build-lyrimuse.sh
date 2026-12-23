#!/usr/bin/env bash
set -euo pipefail

# Build only the upstream LyriMuse search-lyrics CLI for Linux. The upstream
# engine is a single Go package and its directory watcher is macOS-only; the
# temporary overlay below supplies the polling fallback without changing the
# checked-out upstream source.
REF=${LYRIMUSE_REF:-v1.15.1}
SOURCE_DIR=${LYRIMUSE_SOURCE:-}
OUTPUT=${LYRIMUSE_OUTPUT:-./build/lyrimuse-engine}

command -v go >/dev/null || { echo "Go is required on PATH" >&2; exit 2; }
command -v curl >/dev/null || { echo "curl is required when LYRIMUSE_SOURCE is unset" >&2; exit 2; }
command -v tar >/dev/null || { echo "tar is required when LYRIMUSE_SOURCE is unset" >&2; exit 2; }
SOURCE_ARCHIVE_DIR=''
BUILD_DIR=''
cleanup() {
  if [[ -n "$BUILD_DIR" ]]; then rm -rf "$BUILD_DIR"; fi
  if [[ -n "$SOURCE_ARCHIVE_DIR" ]]; then rm -rf "$SOURCE_ARCHIVE_DIR"; fi
}
trap cleanup EXIT
if [[ -z "$SOURCE_DIR" ]]; then
  SOURCE_ARCHIVE_DIR=$(mktemp -d "${TMPDIR:-/tmp}/lyrimuse-source.XXXXXX")
  SOURCE_ARCHIVE="$SOURCE_ARCHIVE_DIR/lyrimuse.tar.gz"
  curl --fail --location --retry 3 --silent --show-error \
    "https://github.com/Yudaotor/lyrimuse/archive/refs/tags/${REF}.tar.gz" -o "$SOURCE_ARCHIVE"
  tar -xzf "$SOURCE_ARCHIVE" -C "$SOURCE_ARCHIVE_DIR"
  SOURCE_DIR="$SOURCE_ARCHIVE_DIR/lyrimuse-${REF#v}/lyrimuse-engine"
fi
[[ -f "$SOURCE_DIR/go.mod" ]] || { echo "LyriMuse source not found: $SOURCE_DIR (ref=$REF)" >&2; exit 2; }
grep -q '^module github.com/Yudaotor/lyrimuse/lyrimuse-engine$' "$SOURCE_DIR/go.mod" || {
  echo "unexpected LyriMuse module (ref=$REF)" >&2; exit 2;
}
command -v cp >/dev/null

if [[ "$OUTPUT" != /* ]]; then OUTPUT="$PWD/$OUTPUT"; fi

BUILD_DIR=$(mktemp -d "${TMPDIR:-/tmp}/lyrimuse-linux-build.XXXXXX")

cp -a "$SOURCE_DIR/." "$BUILD_DIR/"
mv "$BUILD_DIR/dirwatch.go" "$BUILD_DIR/dirwatch_darwin.go"

# lyricswriteback.go is shared with the desktop build but its cloud-volume
# probes use Darwin-only Stat_t/Statfs_t fields. Search-lyrics never writes
# local media, so remove only those optional probes in the temporary copy and
# retain the portable hard-link and permission checks.
python3 - "$BUILD_DIR/lyricswriteback.go" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
text = path.read_text()
old = '''\tif st, ok := info.Sys().(*syscall.Stat_t); ok {
\t\tif st.Nlink > 1 {
\t\t\treturn "", nil, wbErr(wbErrHardLinked, nil)
\t\t}
\t\tif st.Flags&sfDataless != 0 {
\t\t\treturn "", nil, wbErrf(wbErrCloudLocation, "file is not downloaded")
\t\t}
\t}
\tvar sfs syscall.Statfs_t
\tif err := syscall.Statfs(real, &sfs); err == nil {
\t\tif err := volumeFlagsErr(sfs.Flags); err != nil {
\t\t\treturn "", nil, err
\t\t}
\t}
'''
new = '''\tif st, ok := info.Sys().(*syscall.Stat_t); ok && st.Nlink > 1 {
\t\treturn "", nil, wbErr(wbErrHardLinked, nil)
\t}
'''
if old not in text:
    raise SystemExit('expected Darwin lyrics writeback probe was not found')
path.write_text(text.replace(old, new, 1))
PY

cat > "$BUILD_DIR/dirwatch_linux.go" <<'EOF'
//go:build linux

package main

import (
	"context"
	"os"
	"time"
)

// Linux uses the existing timer fallback. The CLI does not need a filesystem
// event stream; returning a valid directory check preserves the caller's
// shutdown and fallback behavior without importing kqueue/syscall constants.
func watchDirWrites(ctx context.Context, dir string, out chan<- struct{}) bool {
	_, err := os.Stat(dir)
	return err == nil
}

func startDirWatch(ctx context.Context, dir string, out chan<- struct{}) (<-chan struct{}, bool) {
	if _, err := os.Stat(dir); err != nil {
		return nil, false
	}
	done := make(chan struct{})
	go func() {
		<-ctx.Done()
		close(done)
	}()
	return done, true
}

func requestWakeups(ctx context.Context, dir string, poll time.Duration) (<-chan struct{}, *time.Ticker) {
	writes := make(chan struct{}, 1)
	return writes, time.NewTicker(poll)
}
EOF

mkdir -p "$(dirname "$OUTPUT")"
cd "$BUILD_DIR"
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -p 3 -trimpath -ldflags='-s -w' -o "$OUTPUT" .
chmod 0755 "$OUTPUT"
echo "built $OUTPUT (source=$REF)"
