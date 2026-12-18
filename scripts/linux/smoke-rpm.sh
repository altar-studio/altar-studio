#!/usr/bin/env bash
# Fedora: install the .rpm with dnf (resolves its declared dependencies) and check every shared
# library the binary needs is present.
#   APP  the binary name (altar-studio or altar-autopilot)
set -uo pipefail
APP="${APP:-altar-studio}"
dnf install -y -q --setopt=install_weak_deps=False /pkg/app.rpm >/tmp/dnf.log 2>&1 \
  && echo "rpm install: OK" || { echo "rpm install: FAILED"; tail -20 /tmp/dnf.log; exit 1; }
name=$(rpm -qp --qf "%{NAME}" /pkg/app.rpm)
rpm -q --qf "%{NAME} %{VERSION}-%{RELEASE} %{ARCH}\n" "$name"
echo "requires: $(rpm -qR "$name" | grep -v '^rpmlib' | tr '\n' ' ')"
missing=$(ldd "/usr/bin/$APP" | grep "not found")
[ -z "$missing" ] && echo "shared libraries: all found" || { echo "MISSING:"; echo "$missing"; }
cat /etc/fedora-release
