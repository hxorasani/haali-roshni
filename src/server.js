import http from "node:http";
import path from "node:path";
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { collect_system_metrics } from "./providers/system.js";
import { OpenRgb } from "./integrations/openrgb.js";
import { RuleEngine } from "./services/rules.js";

const project_dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const public_dir = path.join(project_dir, "public");
const openrgb = new OpenRgb({ host: config.openrgb_host, port: config.openrgb_port });
const automation_state_file = path.join(config.state_dir, "automation.json");
const settings_file = path.join(config.state_dir, "settings.json");
let global_intensity = 100;
let fallback_color = "#a78bfa";
let cached_metrics = null;
let last_metrics_error = null;
let metrics_refreshing = false;
let automation_enabled = false;
let automation_engine = null;

async function refresh_metrics() {
	if (metrics_refreshing) return;
	metrics_refreshing = true;
	try { cached_metrics = await collect_system_metrics(); last_metrics_error = null; }
	catch (error) { last_metrics_error = error.message; }
	finally { metrics_refreshing = false; }
}
await refresh_metrics();
const metrics_timer = setInterval(refresh_metrics, config.metrics_interval_ms);
metrics_timer.unref?.();

function rgba_to_rgb(color) {
	const value = String(color || "").replace(/^#/, "");
	if (!/^[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)) throw new Error("Colour must be a six- or eight-digit hex value.");
	const alpha = value.length === 8 ? parseInt(value.slice(6, 8), 16) / 255 : 1;
	return "#" + [0, 2, 4].map(index => Math.round(parseInt(value.slice(index, index + 2), 16) * alpha).toString(16).padStart(2, "0")).join("");
}

function send_json(response, status_code, data) {
	response.writeHead(status_code, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer"
	});
	response.end(JSON.stringify(data));
}
function authorized(request) {
	if (!config.auth_token) return true;
	const header = request.headers.authorization || "";
	const token = header.startsWith("Bearer ") ? header.slice(7) : "";
	return token.length === config.auth_token.length && Buffer.from(token).equals(Buffer.from(config.auth_token));
}
async function read_json(request, max_bytes = 16384) {
	const chunks = [];
	let total = 0;
	for await (const chunk of request) {
		total += chunk.length;
		if (total > max_bytes) throw new Error("Request body is too large.");
		chunks.push(chunk);
	}
	return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
async function serve_static(response, pathname) {
	const requested_path = pathname === "/" ? "/index.html" : pathname;
	const normalized_path = path.posix.normalize(requested_path);
	if (!normalized_path.startsWith("/") || normalized_path.includes("..")) {
		send_json(response, 400, { error: "Invalid path." });
		return;
	}
	const file_path = path.join(public_dir, normalized_path);
	if (!file_path.startsWith(public_dir + path.sep)) {
		send_json(response, 403, { error: "Forbidden." });
		return;
	}
	const content_types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };
	try {
		const content = await readFile(file_path);
		response.writeHead(200, { "content-type": content_types[path.extname(file_path)] || "application/octet-stream", "x-content-type-options": "nosniff", "cache-control": "no-cache" });
		response.end(content);
	} catch { send_json(response, 404, { error: "Not found." }); }
}

automation_engine = new RuleEngine({
	metrics_provider: collect_system_metrics,
	lighting_provider: async () => openrgb.get_devices(),
	interval_ms: config.automation_interval_ms,
	logger: console
});
openrgb.on_reconnect = () => {
	automation_engine.invalidate_lighting_state();
	setImmediate(() => automation_engine.tick());
};
automation_engine.lighting_provider.apply = (device_id, color, rule, intensity = null) => {
	const output_intensity = intensity === null ? undefined : intensity;
	return rule.target === "zone" ? openrgb.set_zone_color(device_id, rule.zone_id, color, output_intensity, rule.device_snapshot)
		: rule.target === "led" ? openrgb.set_led_colors(device_id, rule.led_ids?.length ? rule.led_ids : [rule.led_id], color, output_intensity, rule.device_snapshot)
		: openrgb.set_device_color(device_id, color, output_intensity, rule.device_snapshot);
};

let automation_save_queue = Promise.resolve();
function save_automation_state() {
	const snapshot = JSON.stringify({ enabled: automation_enabled, rules: automation_engine.get_rules() }, null, 2);
	automation_save_queue = automation_save_queue.catch(() => {}).then(async () => {
		await mkdir(config.state_dir, { recursive: true });
		const temporary_file = `${automation_state_file}.tmp-${process.pid}`;
		await writeFile(temporary_file, snapshot, { mode: 0o600 });
		await rename(temporary_file, automation_state_file);
	});
	return automation_save_queue;
}
try {
	const saved_state = JSON.parse(await readFile(automation_state_file, "utf8"));
	if (Array.isArray(saved_state.rules)) automation_engine.set_rules(saved_state.rules);
	automation_enabled = saved_state.enabled === true;
} catch (error) {
	if (error.code !== "ENOENT") console.warn(`Could not load saved automation state: ${error.message}`);
}
try {
	const saved_settings = JSON.parse(await readFile(settings_file, "utf8"));
	if (Number.isFinite(saved_settings.intensity)) global_intensity = Math.max(0, Math.min(100, saved_settings.intensity));
	if (/^#?[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(saved_settings.fallback_color || "")) fallback_color = `#${saved_settings.fallback_color.replace(/^#/, "")}`;
} catch (error) {
	if (error.code !== "ENOENT") console.warn(`Could not load saved settings: ${error.message}`);
}
automation_engine.set_automation_intensity(global_intensity);
automation_engine.set_fallback_color(fallback_color);
fallback_color = automation_engine.fallback_color;
try {
	const lighting_status = await automation_engine.refresh_lighting({ automation_enabled });
	const cycle = lighting_status.last_cycle;
	console.log(`[automation] startup lighting refresh: ${cycle.status} at ${cycle.stage}; ${cycle.devices.length} device(s)`);
	if (cycle.error) console.error(`[automation] startup refresh failed: ${cycle.error}`);
} catch (error) {
	console.error(`[automation] startup lighting refresh failed: ${error.stack || error.message}`);
}
if (automation_enabled) automation_engine.start();

const server = http.createServer(async (request, response) => {
	try {
		const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
		const pathname = url.pathname;

		if (request.method === "GET" && pathname === "/api/health") {
			send_json(response, 200, { status: "ok", service: "haali-roshni", version: "0.2.1", timestamp: new Date().toISOString() });
			return;
		}
		if (request.method === "GET" && pathname === "/api/auth/status") {
			send_json(response, 200, { required: Boolean(config.auth_token) });
			return;
		}
		if (pathname.startsWith("/api/")) {
			if (!authorized(request)) { send_json(response, 401, { error: "Authentication required." }); return; }
			if (request.method === "GET" && pathname === "/api/automation/status") {
				send_json(response, 200, { enabled: automation_enabled, ...automation_engine.get_status() });
				return;
			}
			if (request.method === "GET" && pathname === "/api/settings") {
				send_json(response, 200, { intensity: global_intensity, fallback_color, fallback_intensity: automation_engine.fallback_intensity });
				return;
			}
			if (request.method === "PUT" && pathname === "/api/settings/fallback-color") {
				const body = await read_json(request);
				const color = String(body.color || "");
				automation_engine.set_fallback_color(color);
				fallback_color = automation_engine.fallback_color;
				await mkdir(config.state_dir, { recursive: true });
				const temporary_file = `${settings_file}.tmp-${process.pid}`;
				await writeFile(temporary_file, JSON.stringify({ intensity: global_intensity, fallback_color }, null, 2), { mode: 0o600 });
				await rename(temporary_file, settings_file);
				const lighting_status = await automation_engine.refresh_lighting({ automation_enabled });
				send_json(response, 200, { saved: true, fallback_color, fallback_intensity: automation_engine.fallback_intensity, lighting_status });
				return;
			}
			if (request.method === "PUT" && pathname === "/api/settings/intensity") {
				const body = await read_json(request);
				const intensity = Number(body.intensity);
				if (!Number.isFinite(intensity) || intensity < 0 || intensity > 100) throw new Error("Intensity must be between 0 and 100.");
				global_intensity = intensity;
				automation_engine.set_automation_intensity(intensity);
				const lighting_status = automation_enabled
					? await automation_engine.tick()
					: automation_engine.get_status();
				await mkdir(config.state_dir, { recursive: true });
				const temporary_file = `${settings_file}.tmp-${process.pid}`;
				await writeFile(temporary_file, JSON.stringify({ intensity, fallback_color }, null, 2), { mode: 0o600 });
				await rename(temporary_file, settings_file);
				send_json(response, 200, { saved: true, intensity, automation_enabled, lighting_status });
				return;
			}
			if (request.method === "GET" && pathname === "/api/metrics") {
				send_json(response, 200, { ...cached_metrics, metrics_error: last_metrics_error });
				return;
			}
			if (request.method === "GET" && pathname === "/api/openrgb/devices") {
				try { send_json(response, 200, await openrgb.get_devices()); }
				catch (error) { send_json(response, 503, { connected: false, error: error.message, host: config.openrgb_host, port: config.openrgb_port, devices: [] }); }
				return;
			}
			if (request.method === "POST" && pathname === "/api/openrgb/color") {
				const body = await read_json(request);
				const device_id = Number(body.device_id);
				if (!Number.isInteger(device_id) || device_id < 0) throw new Error("A valid device_id is required.");
				send_json(response, 200, await openrgb.set_device_color(device_id, rgba_to_rgb(String(body.color || ""))));
				return;
			}
			if (request.method === "POST" && pathname === "/api/openrgb/zone-color") {
				const body = await read_json(request);
				const device_id = Number(body.device_id), zone_id = Number(body.zone_id);
				if (!Number.isInteger(device_id) || device_id < 0 || !Number.isInteger(zone_id) || zone_id < 0) throw new Error("A valid device_id and zone_id are required.");
				send_json(response, 200, await openrgb.set_zone_color(device_id, zone_id, rgba_to_rgb(String(body.color || ""))));
				return;
			}
			if (request.method === "POST" && pathname === "/api/openrgb/led-color") {
				const body = await read_json(request);
				const device_id = Number(body.device_id), led_id = Number(body.led_id);
				if (!Number.isInteger(device_id) || device_id < 0 || !Number.isInteger(led_id) || led_id < 0) throw new Error("A valid device_id and led_id are required.");
				send_json(response, 200, await openrgb.set_led_color(device_id, led_id, rgba_to_rgb(String(body.color || ""))));
				return;
			}
			if (request.method === "GET" && pathname === "/api/automation/rules") {
				send_json(response, 200, { enabled: automation_enabled, rules: automation_engine.get_rules() });
				return;
			}
			if (request.method === "PUT" && pathname === "/api/automation/rules") {
				const body = await read_json(request);
				automation_engine.set_rules(body.rules);
				await save_automation_state();
				send_json(response, 200, { saved: true, rules: automation_engine.get_rules() });
				return;
			}
			if (request.method === "POST" && pathname === "/api/automation/test") {
				const body = await read_json(request);
				const result = await automation_engine.test_rule(body.rule_id, body.metric_value);
				send_json(response, 200, result);
				return;
			}
			if (request.method === "POST" && pathname === "/api/automation/test/stop") {
				await automation_engine.stop_test();
				send_json(response, 200, { stopped: true });
				return;
			}
			if (request.method === "POST" && pathname === "/api/automation/enabled") {
				const body = await read_json(request);
				automation_enabled = Boolean(body.enabled);
				if (automation_enabled) automation_engine.start();
				else await automation_engine.stop();
				await save_automation_state();
				send_json(response, 200, { enabled: automation_enabled });
				return;
			}
			send_json(response, 404, { error: "API endpoint not found." });
			return;
		}
		if (request.method !== "GET") { send_json(response, 405, { error: "Method not allowed." }); return; }
		await serve_static(response, pathname);
	} catch (error) {
		send_json(response, 400, { error: error.message || "Request failed." });
	}
});

server.listen(config.port, config.host, () => {
	console.log(`Haali Roshni 0.2.1 listening on http://${config.host}:${config.port}`);
	console.log(`OpenRGB SDK target: ${config.openrgb_host}:${config.openrgb_port}`);
	if (!config.auth_token) console.warn("WARNING: HAALI_ROSHNI_TOKEN is empty; API authentication is disabled.");
});
function shutdown(signal) {
	console.log(`Received ${signal}; shutting down.`);
	automation_engine.stop();
	clearInterval(metrics_timer);
	server.close(() => process.exit(0));
	setTimeout(() => process.exit(1), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
