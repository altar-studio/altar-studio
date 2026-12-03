#!/usr/bin/env bash
# Linux packages (.deb, .rpm, AppImage) for Altar Studio and Altar Studio Autopilot, built in Docker
# on this computer (x86-64 Linux, emulated on Apple Silicon) and smoke-tested on clean containers:
# the .deb on Ubuntu 22.04, the AppImage unpacked on Ubuntu 24.04, the .rpm on Fedora 41.
#
#   npm run release:linux -- [<tag or commit>] [--no-smoke]
#
# The commit defaults to HEAD. It is built from `git archive`, never from the working folder, so
# uncommitted changes are not included. Packages land in releases/v<version>/build/Linux/, beside
# the other platforms' installers; smoke-test logs and screenshots in releases/v<version>/linux-smoke/.
# SKIP_AUTOPILOT=1 builds Altar Studio only (commits from before Autopilot do so by themselves).
#
# Cached between runs: the build image (altar-linux-build:amd64) and two volumes, the Rust target
# folder (altar-linux-target-amd64) and Tauri's bundling tools (altar-linux-tauri-tools). A warm
# build takes a few minutes; the first one much longer.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HERE="$ROOT/scripts/linux"
IMAGE=altar-linux-build:amd64
PLATFORM=linux/amd64
REF=HEAD
SMOKE=1
for arg in "$@"; do
  case "$arg" in
    --no-smoke) SMOKE=0 ;;
    -h | --help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "Unknown option $arg" >&2; exit 2 ;;
    *) REF="$arg" ;;
  esac
done

log() { echo "[linux] $*"; }
# The "version" in a JSON file at a commit, or nothing when the commit doesn't have the file
# (tags from before Autopilot). Checked first: under pipefail a failing `git show` would end the script.
version_at() {
  git -C "$ROOT" cat-file -e "$1:$2" 2>/dev/null || return 0
  git -C "$ROOT" show "$1:$2" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).version)}catch{}})'
}

docker info >/dev/null 2>&1 || { echo "Docker is not running. Start Docker Desktop and try again." >&2; exit 1; }
commit=$(git -C "$ROOT" rev-parse --verify "$REF^{commit}")
version=$(version_at "$commit" src-tauri/tauri.conf.json)
[ -n "$version" ] || { echo "No version in src-tauri/tauri.conf.json at ${commit:0:7}." >&2; exit 1; }
autopilot=""
[ "${SKIP_AUTOPILOT:-0}" = "1" ] || autopilot=$(version_at "$commit" autopilot/src-tauri/tauri.conf.json)
release="$ROOT/releases/v$version"
out="$release/build/Linux"
smoke="$release/linux-smoke"
log "Altar Studio $version${autopilot:+ and Autopilot $autopilot} from ${commit:0:7}"

# Work files live under releases/ (ignored by git, and shared with Docker Desktop like all of /Users).
work="$ROOT/releases/.linux-work"
rm -rf "$work" && mkdir -p "$work/out"
trap 'rm -rf "$work"' EXIT

log "Build image (cached after the first time)"
docker build --quiet --platform "$PLATFORM" -t "$IMAGE" "$HERE" >/dev/null
git -C "$ROOT" archive --format=tar -o "$work/source.tar" "$commit"

log "Building in Docker. Output: $work/build.log"
started=$(date +%s)
if ! docker run --rm --platform "$PLATFORM" \
  -v "$work/source.tar:/src/source.tar:ro" \
  -v "$HERE/build.sh:/build.sh:ro" \
  -v "$work/out:/out" \
  -v altar-linux-target-amd64:/cache/target \
  -v altar-linux-tauri-tools:/root/.cache/tauri \
  -e CARGO_TARGET_DIR=/cache/target \
  -e SKIP_AUTOPILOT="$([ -n "$autopilot" ] && echo 0 || echo 1)" \
  "$IMAGE" /build.sh >"$work/build.log" 2>&1; then
  tail -40 "$work/build.log"
  cp "$work/build.log" "$release.linux-build-failed.log" 2>/dev/null || true
  echo "The Linux build failed. The full log is in releases/v$version.linux-build-failed.log" >&2
  exit 1
fi
log "Built in $(( ($(date +%s) - started) / 60 )) min"

# GitHub-style names (spaces become dots), as on the other platforms: Altar.Studio_0.3.0_amd64.deb.
mkdir -p "$out"
for f in "$work"/out/*; do
  name=$(basename "$f")
  cp "$f" "$out/${name// /.}"
done
ls -la "$out"

[ "$SMOKE" = "1" ] || { log "Skipping the smoke tests (--no-smoke)."; exit 0; }

# Smoke tests: each app's three packages at once, on clean containers.
mkdir -p "$smoke"
# Each app: its binary name, and the start of its package names.
apps="altar-studio:Altar.Studio"
[ -n "$autopilot" ] && apps="$apps altar-autopilot:Altar.Studio.Autopilot"
for entry in $apps; do
  app="${entry%%:*}"
  prefix="${entry#*:}"
  pkg="$work/pkg-$app"
  mkdir -p "$pkg/deb" "$pkg/rpm" "$pkg/ai"
  cp "$out/$prefix"_*.deb "$pkg/deb/"
  cp "$out/$prefix"-*.rpm "$pkg/rpm/app.rpm"
  cp "$out/$prefix"_*.AppImage "$pkg/ai/app.AppImage"
  # The AppImage's filesystem starts where its ELF runtime's section headers end.
  python3 -c 'import struct,sys
d=open(sys.argv[1],"rb").read(64)
print(struct.unpack_from("<Q",d,0x28)[0]+struct.unpack_from("<H",d,0x3A)[0]*struct.unpack_from("<H",d,0x3C)[0])' "$pkg/ai/app.AppImage" >"$pkg/ai/offset"

  log "Smoke-testing $app (about a minute)"
  docker run --rm --platform "$PLATFORM" -e APP="$app" -v "$pkg/deb:/pkg:ro" -v "$HERE/smoke-deb.sh:/smoke.sh:ro" -v "$smoke:/out" ubuntu:22.04 /smoke.sh >"$smoke/$app-deb.log" 2>&1 &
  docker run --rm --platform "$PLATFORM" -e APP="$app" -v "$pkg/ai:/pkg:ro" -v "$HERE/smoke-appimage.sh:/smoke.sh:ro" -v "$smoke:/out" ubuntu:24.04 /smoke.sh >"$smoke/$app-appimage.log" 2>&1 &
  docker run --rm --platform "$PLATFORM" -e APP="$app" -v "$pkg/rpm:/pkg:ro" -v "$HERE/smoke-rpm.sh:/smoke.sh:ro" fedora:41 /smoke.sh >"$smoke/$app-rpm.log" 2>&1 &
  wait
  for kind in deb appimage rpm; do
    echo "--- $app $kind"
    grep -E "install:|OK|EXITED|running|pgrep|screenshot|shared libraries|MISSING|not found" "$smoke/$app-$kind.log" || tail -5 "$smoke/$app-$kind.log"
  done
done
log "Packages: releases/v$version/build/Linux/  Smoke logs and screenshots: releases/v$version/linux-smoke/"
