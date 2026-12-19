# Haali Roshni

A self-hosted hardware monitoring, RGB lighting control, and automation dashboard for Linux.

## Current status

This is the initial runnable scaffold. It provides a small web dashboard, read-only system information, a health endpoint, and a systemd installer. Hardware sensors and OpenRGB control are intentionally provider placeholders for the next development step.

## Requirements

- Linux with systemd
- Node.js 20 or newer
- A network connection between the server and your browser

No npm dependencies are required.

## Run in development

```bash
node src/server.js
```

Open http://127.0.0.1:8787. To make it reachable from another device on your LAN:

```bash
HOST=0.0.0.0 PORT=8787 node src/server.js
```

## Install as a system service

From the repository directory:

```bash
sudo bash scripts/install.sh
```

The installer copies the application to `/opt/haali-roshni`, creates a dedicated unprivileged system account, installs a systemd unit, and enables it at boot. The service does not depend on a graphical login.

Find the server address with `hostname -I`, then open:

```text
http://SERVER_IP:8787
```

Configuration is stored in `/etc/default/haali-roshni`. Defaults are `HOST=0.0.0.0` and `PORT=8787`.

Manage the service:

```bash
sudo systemctl status haali-roshni
sudo systemctl restart haali-roshni
sudo journalctl -u haali-roshni -f
```

Uninstall:

```bash
sudo bash scripts/uninstall.sh
```

The uninstall script removes the application, service, and dedicated account. It asks before removing the configuration file.

## Security note

The initial dashboard is read-only and has no login system. Only expose it on a trusted LAN for now. Do not forward its port to the internet. Authentication and authorization must be added before introducing actions that can change hardware state.

## Planned architecture

- `src/server.js`: HTTP server and API routing
- `src/providers/`: system and hardware data providers
- `src/integrations/`: OpenRGB and other integrations
- `public/`: browser interface
- `scripts/`: installation and maintenance helpers

OpenRGB is not started, reconfigured, or controlled by this scaffold. The intended integration is its local SDK server, normally on `127.0.0.1:6742`.
