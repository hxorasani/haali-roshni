#!/usr/bin/env bash
set -Eeuo pipefail

app_name="haali-roshni"
install_dir="/opt/haali-roshni"
state_dir="/var/lib/haali-roshni"
service_user="haali-roshni"
service_group="haali-roshni"
service_file="/etc/systemd/system/haali-roshni.service"
config_file="/etc/default/haali-roshni"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -t 1 ]]; then
	reset=$'\033[0m'; bold=$'\033[1m'; dim=$'\033[2m'
	purple=$'\033[38;5;141m'; cyan=$'\033[38;5;81m'; green=$'\033[38;5;114m'; yellow=$'\033[38;5;221m'; red=$'\033[38;5;203m'
else
	reset=""; bold=""; dim=""; purple=""; cyan=""; green=""; yellow=""; red=""
fi

banner() {
	printf '\n%s%s╭──────────────────────────────────────────────╮%s\n' "$purple" "$bold" "$reset"
	printf '%s%s│              HAALI ROSHNI                    │%s\n' "$purple" "$bold" "$reset"
	printf '%s%s│       Linux hardware control centre          │%s\n' "$purple" "$bold" "$reset"
	printf '%s%s╰──────────────────────────────────────────────╯%s\n\n' "$purple" "$bold" "$reset"
}
step() { printf '%s➜%s %s\n' "$cyan" "$reset" "$1"; }
success() { printf '  %s✓%s %s\n' "$green" "$reset" "$1"; }
warning() { printf '  %s!%s %s\n' "$yellow" "$reset" "$1"; }
fail() { printf '\n%s✗ Installation failed:%s %s\n' "$red" "$reset" "$1" >&2; exit 1; }
trap 'fail "An unexpected error occurred near line $LINENO. Review the output above."' ERR

banner
printf '%sThis installer will set up a persistent system service.%s\n\n' "$dim" "$reset"

[[ "$EUID" -eq 0 ]] || fail "Run with: sudo bash scripts/install.sh"
command -v node >/dev/null 2>&1 || fail "Node.js 20 or newer is required."
node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
(( node_major >= 20 )) || fail "Node.js 20 or newer is required (found $(node --version))."
[[ -f "$source_dir/src/server.js" && -d "$source_dir/public" ]] || fail "Run this script from the project checkout."
command -v systemctl >/dev/null 2>&1 || fail "systemd was not found."

step "Checking system and Node.js"
success "Node.js $(node --version) found"
success "systemd available"

step "Creating the dedicated service account"
if ! getent group "$service_group" >/dev/null; then
	groupadd --system "$service_group"
fi
if ! id "$service_user" >/dev/null 2>&1; then
	useradd --system --gid "$service_group" --home-dir "$state_dir" --no-create-home --shell /usr/sbin/nologin "$service_user"
fi
install -d -o "$service_user" -g "$service_group" -m 0750 "$state_dir"
success "Runs as unprivileged user $service_user"

step "Installing application files"
install -d -o root -g root -m 0755 "$install_dir"
cp -a "$source_dir/." "$install_dir/"
chown -R root:root "$install_dir"
find "$install_dir" -type d -exec chmod 0755 {} +
find "$install_dir" -type f -exec chmod 0644 {} +
success "Application installed in $install_dir"

step "Preparing secure access configuration"
if [[ ! -f "$config_file" ]]; then
	token="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))')"
	cat > "$config_file" <<EOF
# Haali Roshni server settings. Keep this file private.
HOST=0.0.0.0
PORT=8787
HAALI_ROSHNI_TOKEN=$token
OPENRGB_HOST=127.0.0.1
OPENRGB_PORT=6742
METRICS_INTERVAL_MS=3000
AUTOMATION_INTERVAL_MS=5000
HAALI_ROSHNI_STATE_DIR=$state_dir
EOF
	chown root:"$service_group" "$config_file"
	chmod 0640 "$config_file"
	printf '%s\n' "$token" > "$state_dir/initial-access-token"
	chown "$service_user":"$service_group" "$state_dir/initial-access-token"
	chmod 0600 "$state_dir/initial-access-token"
	warning "A new access token was generated."
else
	# Upgrade older installations while preserving any existing user settings.
	if ! grep -q '^HAALI_ROSHNI_TOKEN=' "$config_file"; then
		token="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))')"
		printf '\nHAALI_ROSHNI_TOKEN=%s\n' "$token" >> "$config_file"
		printf '%s\n' "$token" > "$state_dir/initial-access-token"
		chown "$service_user":"$service_group" "$state_dir/initial-access-token"
		chmod 0600 "$state_dir/initial-access-token"
		warning "A new access token was generated for this upgrade."
	fi
	grep -q '^OPENRGB_HOST=' "$config_file" || printf '\nOPENRGB_HOST=127.0.0.1\n' >> "$config_file"
	grep -q '^OPENRGB_PORT=' "$config_file" || printf '\nOPENRGB_PORT=6742\n' >> "$config_file"
	grep -q '^METRICS_INTERVAL_MS=' "$config_file" || printf '\nMETRICS_INTERVAL_MS=3000\n' >> "$config_file"
	grep -q '^AUTOMATION_INTERVAL_MS=' "$config_file" || printf '\nAUTOMATION_INTERVAL_MS=5000\n' >> "$config_file"
	grep -q '^HAALI_ROSHNI_STATE_DIR=' "$config_file" || printf '\nHAALI_ROSHNI_STATE_DIR=%s\n' "$state_dir" >> "$config_file"
	chown root:"$service_group" "$config_file"
	chmod 0640 "$config_file"
	success "Existing configuration preserved and missing defaults added"
fi

step "Installing resilient systemd service"
cat > "$service_file" <<EOF
[Unit]
Description=Haali Roshni hardware dashboard
Documentation=https://github.com/hxorasani/haali-roshni
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
User=$service_user
Group=$service_group
WorkingDirectory=$install_dir
EnvironmentFile=$config_file
ExecStart=$(command -v node) $install_dir/src/server.js
Restart=always
RestartSec=5
TimeoutStartSec=30
TimeoutStopSec=15
KillSignal=SIGTERM
UMask=0027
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
ReadWritePaths=$state_dir

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "$app_name.service" >/dev/null
systemctl restart "$app_name.service" 2>/dev/null || systemctl start "$app_name.service"
success "Enabled at boot and started now"

printf '\n%s%sInstallation complete!%s\n' "$green" "$bold" "$reset"
printf '  Dashboard:  %shttp://%s:8787%s\n' "$cyan" "$(hostname -I 2>/dev/null | awk '{print $1}' || echo SERVER_IP)" "$reset"
printf '  Service:    %ssudo systemctl status haali-roshni%s\n' "$cyan" "$reset"
printf '  Logs:       %ssudo journalctl -u haali-roshni -f%s\n' "$cyan" "$reset"
printf '  Config:     %s%s%s\n' "$dim" "$config_file" "$reset"

if [[ -f "$state_dir/initial-access-token" ]]; then
	printf '\n%s%sYOUR INITIAL ACCESS TOKEN%s\n' "$yellow" "$bold" "$reset"
	cat "$state_dir/initial-access-token"
	printf '\n%sSave this token somewhere private. It is only shown during the first installation.%s\n' "$yellow" "$reset"
	rm -f "$state_dir/initial-access-token"
fi

printf '\n%sOpenRGB note:%s Start OpenRGB on the desktop with its SDK server enabled (127.0.0.1:6742). The dashboard remains available if OpenRGB is offline.\n' "$purple" "$reset"
printf '%s\n' "Have a good one."
