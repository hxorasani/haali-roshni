#!/usr/bin/env bash
set -euo pipefail

app_name="haali-roshni"
install_dir="/opt/haali-roshni"
service_user="haali-roshni"
service_file="/etc/systemd/system/haali-roshni.service"
config_file="/etc/default/haali-roshni"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "${EUID}" -ne 0 ]]; then
	printf 'Please run this installer with sudo: sudo %s\n' "$0" >&2
	exit 1
fi

if ! command -v node >/dev/null 2>&1; then
	echo "Node.js is required but was not found in PATH." >&2
	exit 1
fi

node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
if (( node_major < 20 )); then
	echo "Node.js 20 or newer is required." >&2
	exit 1
fi

if [[ ! -f "$source_dir/src/server.js" || ! -d "$source_dir/public" ]]; then
	echo "Run this script from a complete Haali Roshni source checkout." >&2
	exit 1
fi

if ! id "$service_user" >/dev/null 2>&1; then
	useradd --system --home-dir "$install_dir" --no-create-home --shell /usr/sbin/nologin "$service_user"
fi

install -d -o root -g root -m 0755 "$install_dir"
cp -a "$source_dir/." "$install_dir/"
chown -R root:root "$install_dir"
find "$install_dir" -type d -exec chmod 0755 {} +
find "$install_dir" -type f -exec chmod 0644 {} +
chmod 0755 "$install_dir/src/server.js"

if [[ ! -f "$config_file" ]]; then
	cat > "$config_file" <<'EOF'
# Listen on all network interfaces so other devices on the LAN can connect.
HOST=0.0.0.0
PORT=8787
EOF
	chmod 0644 "$config_file"
fi

cat > "$service_file" <<EOF
[Unit]
Description=Haali Roshni hardware dashboard
Documentation=https://github.com/hxorasani/haali-roshni
After=network.target

[Service]
Type=simple
User=$service_user
Group=$service_user
WorkingDirectory=$install_dir
EnvironmentFile=-$config_file
ExecStart=$(command -v node) $install_dir/src/server.js
Restart=on-failure
RestartSec=3
TimeoutStopSec=10
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=
AmbientCapabilities=

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now "$app_name.service"

echo
echo "Haali Roshni has been installed and enabled."
echo "Service status:"
systemctl --no-pager --full status "$app_name.service" || true
echo
echo "Open http://SERVER_IP:8787 from another device on your LAN."
echo "Find SERVER_IP with: hostname -I"
echo "Configuration: $config_file"
