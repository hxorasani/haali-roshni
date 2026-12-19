import os from "node:os";

export const config = {
	host: process.env.HOST || "127.0.0.1",
	port: Number.parseInt(process.env.PORT || "8787", 10),
	auth_token: process.env.HAALI_ROSHNI_TOKEN || "",
	openrgb_host: process.env.OPENRGB_HOST || "127.0.0.1",
	openrgb_port: Number.parseInt(process.env.OPENRGB_PORT || "6742", 10),
	metrics_interval_ms: Number.parseInt(process.env.METRICS_INTERVAL_MS || "3000", 10),
	automation_interval_ms: Number.parseInt(process.env.AUTOMATION_INTERVAL_MS || "5000", 10),
	hostname: os.hostname(),
	state_dir: process.env.HAALI_ROSHNI_STATE_DIR || "/var/lib/haali-roshni"
};

if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error("PORT must be between 1 and 65535.");
if (!Number.isInteger(config.openrgb_port) || config.openrgb_port < 1 || config.openrgb_port > 65535) throw new Error("OPENRGB_PORT must be between 1 and 65535.");
