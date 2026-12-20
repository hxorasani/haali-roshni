import os from "node:os";
import { readFile, readdir, statfs } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec_file = promisify(execFile);
let previous_cpu = null;
let previous_network = null;

async function read_text(file_path) {
	try { return await readFile(file_path, "utf8"); } catch { return null; }
}

function parse_meminfo(content) {
	const values = Object.fromEntries((content || "").split("\n").map(line => {
		const match = line.match(/^([^:]+):\s+(\d+)\s+kB$/);
		return match ? [match[1], Number(match[2]) * 1024] : [];
	}));
	const total = values.MemTotal || os.totalmem();
	const available = values.MemAvailable ?? os.freemem();
	return { total_bytes: total, available_bytes: available, used_bytes: Math.max(0, total - available), used_percent: Number(((total - available) / total * 100).toFixed(1)) };
}

async function read_cpu_usage() {
	const line = (await read_text("/proc/stat"))?.split("\n").find(value => value.startsWith("cpu "));
	if (!line) return null;
	const values = line.trim().split(/\s+/).slice(1).map(Number);
	const idle = values[3] + (values[4] || 0);
	const total = values.reduce((sum, value) => sum + value, 0);
	const current = { idle, total };
	let usage = null;
	if (previous_cpu) {
		const total_delta = total - previous_cpu.total;
		if (total_delta > 0) usage = Number(((1 - (idle - previous_cpu.idle) / total_delta) * 100).toFixed(1));
	}
	previous_cpu = current;
	return usage;
}

async function read_temperatures() {
	const root = "/sys/class/hwmon";
	const entries = [];
	try {
		for (const item of await readdir(root)) {
			const base = `${root}/${item}`;
			const name = (await read_text(`${base}/name`))?.trim() || item;
			for (const file of await readdir(base)) {
				if (!/^temp\d+_input$/.test(file)) continue;
				const raw = Number((await read_text(`${base}/${file}`))?.trim());
				if (!Number.isFinite(raw)) continue;
				const label = (await read_text(`${base}/${file.replace("_input", "_label")}`))?.trim();
				entries.push({ source: name, label: label || file.replace("_input", ""), celsius: Number((raw / 1000).toFixed(1)) });
			}
		}
	} catch {}
	return entries;
}

function nullable_number(value) {
	const number = Number(String(value ?? "").trim());
	return String(value ?? "").trim() && Number.isFinite(number) ? number : null;
}

async function read_nvidia() {
	try {
		const fields = "name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw,fan.speed,clocks.gr";
		const { stdout } = await exec_file("nvidia-smi", [`--query-gpu=${fields}`, "--format=csv,noheader,nounits"], { timeout: 1800, maxBuffer: 4096 });
		return stdout.trim().split("\n").filter(Boolean).map(line => {
			const [name, utilization, temperature, memory_used, memory_total, power, fan, graphics_clock] = line.split(",").map(value => value.trim());
			return {
				name, utilization_percent: nullable_number(utilization), temperature_celsius: nullable_number(temperature),
				memory_used_mib: nullable_number(memory_used), memory_total_mib: nullable_number(memory_total),
				power_watts: nullable_number(power), fan_speed_percent: nullable_number(fan),
				graphics_clock_mhz: nullable_number(graphics_clock)
			};
		});
	} catch { return []; }
}

async function read_root_disk() {
	try {
		const info = await statfs("/");
		const total_bytes = Number(info.blocks) * Number(info.bsize);
		const available_bytes = Number(info.bavail) * Number(info.bsize);
		const used_bytes = Math.max(0, total_bytes - available_bytes);
		return { total_bytes, available_bytes, used_bytes, used_percent: total_bytes > 0 ? Number((used_bytes / total_bytes * 100).toFixed(1)) : null };
	} catch { return { total_bytes: null, available_bytes: null, used_bytes: null, used_percent: null }; }
}

function parse_network(content) {
	let receive_bytes = 0, transmit_bytes = 0;
	const ignored = /^(lo|docker\d*|veth.*|br-.*|virbr\d*|tun\d*|tap\d*|wg\d*)$/;
	for (const line of (content || "").split("\n").slice(2)) {
		const separator = line.indexOf(":");
		if (separator < 0) continue;
		const name = line.slice(0, separator).trim();
		if (!name || ignored.test(name)) continue;
		const values = line.slice(separator + 1).trim().split(/\s+/).map(Number);
		if (values.length < 9) continue;
		receive_bytes += values[0];
		transmit_bytes += values[8];
	}
	return { receive_bytes, transmit_bytes };
}

async function read_network_rates() {
	const current = parse_network(await read_text("/proc/net/dev"));
	const now = Date.now();
	const previous = previous_network;
	previous_network = { ...current, timestamp: now };
	if (!previous) return { receive_mib_s: null, transmit_mib_s: null };
	const elapsed_seconds = (now - previous.timestamp) / 1000;
	if (elapsed_seconds <= 0) return { receive_mib_s: null, transmit_mib_s: null };
	return {
		receive_mib_s: Number((Math.max(0, current.receive_bytes - previous.receive_bytes) / elapsed_seconds / 1048576).toFixed(2)),
		transmit_mib_s: Number((Math.max(0, current.transmit_bytes - previous.transmit_bytes) / elapsed_seconds / 1048576).toFixed(2))
	};
}

export async function collect_system_metrics() {
	const [meminfo, cpu_usage_percent, hwmon_temperatures, gpus, disk, network] = await Promise.all([
		read_text("/proc/meminfo"), read_cpu_usage(), read_temperatures(), read_nvidia(), read_root_disk(), read_network_rates()
	]);
	const temperatures = [...hwmon_temperatures];
	for (const gpu of gpus) {
		if (!Number.isFinite(gpu.temperature_celsius)) continue;
		const already_reported = temperatures.some(sensor => /nvidia|nv_gpu/i.test(sensor.source) && sensor.label.toLowerCase().includes(gpu.name.toLowerCase()));
		if (!already_reported) temperatures.push({ source: "nvidia-smi", label: gpu.name, celsius: Number(gpu.temperature_celsius.toFixed(1)) });
	}
	return {
		timestamp: new Date().toISOString(),
		host: { hostname: os.hostname(), platform: os.platform(), architecture: os.arch(), uptime_seconds: Math.floor(os.uptime()), node_version: process.version },
		cpu: { logical_cores: os.cpus().length, usage_percent: cpu_usage_percent, load_average: os.loadavg().map(value => Number(value.toFixed(2))) },
		memory: parse_meminfo(meminfo), disk, network, temperatures, gpus,
		availability: { cpu_usage: cpu_usage_percent !== null, hwmon: hwmon_temperatures.length > 0, nvidia_smi: gpus.length > 0, disk: disk.used_percent !== null, network: network.receive_mib_s !== null }
	};
}
