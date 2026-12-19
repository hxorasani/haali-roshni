import os from "node:os";
import { readFile, readdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec_file = promisify(execFile);
let previous_cpu = null;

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

async function read_nvidia() {
	try {
		const { stdout } = await exec_file("nvidia-smi", ["--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw", "--format=csv,noheader,nounits"], { timeout: 1800, maxBuffer: 4096 });
		return stdout.trim().split("\n").filter(Boolean).map(line => {
			const [name, utilization, temperature, memory_used, memory_total, power] = line.split(",").map(value => value.trim());
			return { name, utilization_percent: Number(utilization), temperature_celsius: Number(temperature), memory_used_mib: Number(memory_used), memory_total_mib: Number(memory_total), power_watts: Number.isFinite(Number(power)) ? Number(power) : null };
		});
	} catch { return []; }
}

export async function collect_system_metrics() {
	const [meminfo, cpu_usage_percent, hwmon_temperatures, gpus] = await Promise.all([read_text("/proc/meminfo"), read_cpu_usage(), read_temperatures(), read_nvidia()]);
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
		memory: parse_meminfo(meminfo),
		temperatures,
		gpus,
		availability: { cpu_usage: cpu_usage_percent !== null, hwmon: hwmon_temperatures.length > 0, nvidia_smi: gpus.length > 0 }
	};
}
