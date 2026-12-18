#!/usr/bin/env bash
# Runs inside the build container (scripts/linux/release-linux.sh starts it):
#   /src/source.tar  `git archive` of the release commit
#   /out             receives the packages
#   CARGO_TARGET_DIR a cached volume shared by both apps, so rebuilds are quick
# Builds Altar Studio, then Altar Studio Autopilot when the commit has it.
set -euo pipefail
rm -rf /build && mkdir -p /build
tar -xf /src/source.tar -C /build
cd /build
npm ci --no-audit --no-fund
# linuxdeploy (AppImage) is itself an AppImage; containers have no FUSE, so let it self-extract.
export APPIMAGE_EXTRACT_AND_RUN=1
b="${CARGO_TARGET_DIR:-/build/src-tauri/target}/release/bundle"
mkdir -p /out

# Each app's packages are copied out right after its build: the AppImage step empties its folder,
# and the cached target folder keeps earlier versions' packages, so the folders start empty too.
build_app() {
  rm -rf "$b/deb" "$b/rpm" "$b/appimage"
  (cd "$1" && npm run tauri build -- --bundles deb,rpm,appimage)
  cp "$b"/deb/*.deb "$b"/rpm/*.rpm "$b"/appimage/*.AppImage /out/
}

build_app .
if [ -f autopilot/src-tauri/tauri.conf.json ] && [ "${SKIP_AUTOPILOT:-0}" != "1" ]; then
  build_app autopilot
fi
ls -la /out
