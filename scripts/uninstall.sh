#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$EUID" -ne 0 ]]; then
	printf 'Run with: sudo bash scripts/uninstall.sh\n' >&2
	exit 1
fi

if [[ -t 1 ]]; then
	green=$'\033[38;5;114m'; yellow=$'\033[38;5;221m'; reset=$'\033[0m'
else
	green=""; yellow=""; reset=""
fi

printf '\n%sRemoving Haali Roshni system service…%s\n' "$yellow" "$reset"
systemctl disable --now haali-roshni.service 2>/dev/null || true
rm -f /etc/systemd/system/haali-roshni.service
systemctl daemon-reload
rm -rf /opt/haali-roshni

if id haali-roshni >/dev/null 2>&1; then
	userdel haali-roshni 2>/dev/null || true
fi
if getent group haali-roshni >/dev/null; then
	groupdel haali-roshni 2>/dev/null || true
fi

printf '%sApplication and service removed.%s\n' "$green" "$reset"
printf 'Configuration and state were preserved in /etc/default/haali-roshni and /var/lib/haali-roshni.\n'
printf 'Remove those directories manually if you also want to erase your settings and access token.\n\n'
