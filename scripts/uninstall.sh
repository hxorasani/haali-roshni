#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
	printf 'Please run this script with sudo: sudo %s\n' "$0" >&2
	exit 1
fi

systemctl disable --now haali-roshni.service 2>/dev/null || true
rm -f /etc/systemd/system/haali-roshni.service
systemctl daemon-reload
rm -rf /opt/haali-roshni

if id haali-roshni >/dev/null 2>&1; then
	userdel haali-roshni || true
fi

if [[ -f /etc/default/haali-roshni ]]; then
	read -r -p "Remove /etc/default/haali-roshni? [y/N] " answer
	if [[ "$answer" =~ ^[Yy]$ ]]; then
		rm -f /etc/default/haali-roshni
	fi
fi

echo "Haali Roshni service and application files removed."
