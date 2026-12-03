#!/usr/bin/env bash
# Newer Ubuntu: unpack the AppImage's filesystem (the emulator cannot exec the AppImage runtime
# itself) and launch its AppRun on a virtual display, as the runtime would on a real machine.
#   APP          the binary name (altar-studio or altar-autopilot)
#   /pkg/app.AppImage, /pkg/offset  the AppImage and where its filesystem starts
set -uo pipefail
APP="${APP:-altar-studio}"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends squashfs-tools xvfb imagemagick dbus-x11 libgl1 libegl1 fonts-dejavu-core >/dev/null 2>&1 && echo "tools: OK"
# Libraries AppImages always take from the host (present on every desktop): graphics stack and fonts.
apt-get install -y -qq --no-install-recommends libx11-xcb1 libx11-6 libdrm2 libexpat1 libfontconfig1 libfreetype6 libfribidi0 libgbm1 libharfbuzz0b libwayland-client0 libxcb1 libasound2t64 >/dev/null 2>&1 && echo "desktop base libs: OK"
unsquashfs -q -o "$(cat /pkg/offset)" -d /tmp/app /pkg/app.AppImage >/dev/null && echo "unpacked: $(du -sh /tmp/app | cut -f1)"
Xvfb :99 -screen 0 1600x1000x24 >/dev/null 2>&1 &
sleep 2
export DISPLAY=:99 WEBKIT_DISABLE_DMABUF_RENDERER=1 HOME=/root APPDIR=/tmp/app
dbus-launch --exit-with-session /tmp/app/AppRun >/tmp/app.log 2>&1 &
sleep 30
# The emulator's pgrep can miss the process; the screenshot is the real check.
if pgrep -f "usr/bin/$APP" >/dev/null; then echo "app: still running after 30s"; else echo "app: not seen by pgrep (check the screenshot)"; fi
import -window root "/out/$APP-appimage.png" 2>/dev/null && echo "screenshot saved"
echo "--- app stderr (last 10 lines)"; tail -10 /tmp/app.log
