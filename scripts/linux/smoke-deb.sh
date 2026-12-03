#!/usr/bin/env bash
# Fresh Ubuntu: install the .deb with apt (resolves its declared dependencies), then launch the app
# on a virtual display, screenshot it after it settles, and report whether it is still running.
#   APP  the binary name (altar-studio or altar-autopilot)
# libasound2 is added by hand: the packages do not declare ALSA yet, and minimal containers lack it
# (every desktop has it).
set -uo pipefail
APP="${APP:-altar-studio}"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends /pkg/*.deb libasound2 xvfb imagemagick dbus-x11 >/tmp/apt.log 2>&1 \
  && echo "deb install: OK" || { echo "deb install: FAILED"; tail -20 /tmp/apt.log; exit 1; }
dpkg -s "$(dpkg-deb -f /pkg/*.deb Package)" | grep -E "^(Package|Version|Depends):"
bin=$(command -v "$APP"); echo "binary: $bin"
Xvfb :99 -screen 0 1600x1000x24 >/dev/null 2>&1 &
sleep 2
export DISPLAY=:99 WEBKIT_DISABLE_DMABUF_RENDERER=1 HOME=/root
dbus-launch --exit-with-session "$bin" >/tmp/app.log 2>&1 &
sleep 25
if pgrep -x "$APP" >/dev/null; then echo "app: still running after 25s"; else echo "app: EXITED"; fi
import -window root "/out/$APP-deb.png" 2>/dev/null && echo "screenshot saved"
echo "--- app stderr (last 15 lines)"; tail -15 /tmp/app.log
