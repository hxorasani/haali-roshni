# Haali Roshni

A self-hosted hardware monitoring, RGB lighting control, and automation dashboard for Linux.

## Features

- Live CPU usage and load averages, memory and root-filesystem use, network throughput, temperatures from Linux hwmon, and NVIDIA GPU telemetry including power draw, fan speed, graphics clock, and VRAM use from `nvidia-smi`.
- OpenRGB SDK discovery and basic per-device colour control.
- Independent brightness controls for manual lighting, fallback lighting, and automation rules.
- Automation rules for CPU and memory usage, CPU/GPU temperatures, GPU utilization, power draw, fan speed, graphics clock, VRAM use, CPU load average, root-disk use, and network throughput, including range conditions and quick-start presets.
- Browser dashboard for use from another device on the LAN.
- systemd installation that starts at boot, runs without a graphical login, and automatically restarts after failures.

## Requirements

- Linux with systemd
- Node.js 20 or newer
- OpenRGB with its SDK server enabled for RGB control (optional; the dashboard and telemetry work without it)

No npm dependencies are required.

## Run in development

```bash
node src/server.js
```

Open http://127.0.0.1:8787. For LAN access:

```bash
HOST=0.0.0.0 PORT=8787 node src/server.js
```

For local development, set a token if you want API authentication:

```bash
HAALI_ROSHNI_TOKEN='choose-a-long-random-token' HOST=0.0.0.0 node src/server.js
```

## Install as a system service

From the repository directory:

```bash
git pull origin main
sudo bash scripts/install.sh
```

The installer uses colourful status messages, checks prerequisites, creates a dedicated unprivileged service account, installs to `/opt/haali-roshni`, writes configuration to `/etc/default/haali-roshni`, and enables and starts one systemd service. The service starts automatically at boot and restarts if it exits unexpectedly. It does not require a desktop session.

The installer generates an access token on first install and prints it once. Keep it private. The browser asks for this token on first access and stores it in local browser storage. To rotate it, edit `HAALI_ROSHNI_TOKEN` in `/etc/default/haali-roshni` and restart the service.

Find the server address with `hostname -I`, then open `http://SERVER_IP:8787` on your laptop.

## Update an existing installation

A normal `git pull` updates only the development checkout. The systemd service runs the separate installed copy in `/opt/haali-roshni`. After pulling changes, deploy them with:

```bash
git pull --ff-only
sudo bash scripts/update.sh
```

The update script runs the installer, copies the checkout into `/opt/haali-roshni`, and restarts the service. It preserves `/etc/default/haali-roshni` and `/var/lib/haali-roshni`, including the access token and saved settings.

## Service management

```bash
sudo systemctl status haali-roshni
sudo systemctl restart haali-roshni
sudo journalctl -u haali-roshni -f
```

## OpenRGB

Haali Roshni connects to the OpenRGB SDK at `127.0.0.1:6742`. Start OpenRGB on the desktop with its SDK server enabled. The SDK server should remain bound to localhost; do not expose port 6742 to the LAN. The dashboard talks to OpenRGB from the desktop, so only port 8787 needs to be reachable from your laptop.

OpenRGB is optional. If it is stopped or unavailable, telemetry and the rest of the dashboard continue working. Device refreshes and lighting actions report the connection error without stopping the web service.

## Automation

Rules can match CPU usage and load average, memory usage, detected CPU temperature sensors, first NVIDIA GPU temperature/utilization/power draw/fan speed/graphics clock/VRAM use, root-filesystem usage, and network receive/transmit rates. Each saved rule has a Test panel where you can enter a simulated metric value and preview that rule on its target LEDs without changing telemetry or saved rule settings. Preview mode temporarily pauses normal rule evaluation and restores the current automation result or fallback when stopped; abandoned previews automatically end after five minutes. Metrics that the host or GPU driver cannot provide are treated as unavailable and do not match rules. Rules can use above/below/equal/between/outside conditions. Rules can target a whole device, zone, or individual LED. Higher priority wins. Quick-start presets are available. Automation is disabled by default and only runs after explicitly enabling it in the dashboard. The automation intensity setting is persisted on the server and scales automation rule output only, in combination with each rule's own brightness. The fallback colour's alpha byte is treated as its own brightness level; it is not sent as transparency because OpenRGB LEDs do not support alpha. Manual device, zone, and LED colours are not affected by either automation or fallback intensity. Each rule has a colour ramp that starts as one solid colour; additional colour stops can be added, removed, recoloured, and positioned from 0–100%. The calculated rule brightness selects an interpolated colour along that ramp, while the same brightness controls LED output by default. Each rule can instead use the gradient colours' alpha/brightness directly for LED output, with the rule's intensity mode selecting the gradient position; the global automation intensity remains a master dimmer. Existing single-colour rules remain supported.

## Security

- The installer creates a random access token and protects its configuration file with root ownership and group-readable permissions.
- API endpoints require the token. The health and authentication-status endpoints are intentionally public.
- The service runs as a dedicated unprivileged account with systemd sandboxing.
- Keep the dashboard on a trusted LAN. Do not port-forward it to the public internet; use a VPN or authenticated reverse proxy for remote access.

## Uninstall

```bash
sudo bash scripts/uninstall.sh
```

The uninstaller removes the application and systemd service but preserves configuration and state so a later reinstall can reuse them.

## Development layout

- `src/server.js`: HTTP server and API routing
- `src/providers/`: system telemetry providers
- `src/integrations/`: OpenRGB SDK integration
- `src/services/`: automation engine
- `public/`: browser interface
- `scripts/`: system installation and maintenance
