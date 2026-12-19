import http from "node:http";
import os from "node:os";
import path from "node:path";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const project_dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const public_dir = path.join(project_dir, "public");
const host = process.env.HOST || "127.0.0.1";
const port = Number.parseInt(process.env.PORT || "8787", 10);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
	throw new Error("PORT must be an integer between 1 and 65535.");
}

function send_json(response, status_code, data) {
	response.writeHead(status_code, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		"x-content-type-options": "nosniff"
	});
	response.end(JSON.stringify(data));
}

function get_system_info() {
	const total_memory = os.totalmem();
	const free_memory = os.freemem();
	const load_average = os.loadavg();

	return {
		hostname: os.hostname(),
		platform: os.platform(),
		architecture: os.arch(),
		uptime_seconds: Math.floor(os.uptime()),
		cpu_count: os.cpus().length,
		load_average: load_average.map(value => Number(value.toFixed(2))),
		memory: {
			total_bytes: total_memory,
			free_bytes: free_memory,
			used_bytes: total_memory - free_memory
		},
		node_version: process.version
	};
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

	const content_types = {
		".html": "text/html; charset=utf-8",
		".css": "text/css; charset=utf-8",
		".js": "text/javascript; charset=utf-8",
		".svg": "image/svg+xml"
	};

	try {
		const content = await readFile(file_path);
		const content_type = content_types[path.extname(file_path)] || "application/octet-stream";
		response.writeHead(200, {
			"content-type": content_type,
			"x-content-type-options": "nosniff",
			"cache-control": "no-cache"
		});
		response.end(content);
	} catch {
		send_json(response, 404, { error: "Not found." });
	}
}

const server = http.createServer(async (request, response) => {
	const request_url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

	if (request.method !== "GET") {
		send_json(response, 405, { error: "Method not allowed." });
		return;
	}

	if (request_url.pathname === "/api/health") {
		send_json(response, 200, {
			status: "ok",
			service: "haali-roshni",
			version: "0.1.0",
			timestamp: new Date().toISOString()
		});
		return;
	}

	if (request_url.pathname === "/api/system") {
		send_json(response, 200, get_system_info());
		return;
	}

	await serve_static(response, request_url.pathname);
});

server.listen(port, host, () => {
	console.log(`Haali Roshni listening on http://${host}:${port}`);
});

function shutdown(signal) {
	console.log(`Received ${signal}; shutting down.`);
	server.close(() => process.exit(0));
	setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
