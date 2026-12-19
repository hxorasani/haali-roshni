const by_id = id => document.getElementById(id);

function format_bytes(bytes) {
	const units = ["B", "KB", "MB", "GB", "TB"];
	let value = bytes;
	let unit_index = 0;
	while (value >= 1024 && unit_index < units.length - 1) {
		value /= 1024;
		unit_index++;
	}
	return `${value.toFixed(unit_index > 1 ? 1 : 0)} ${units[unit_index]}`;
}

async function refresh_dashboard() {
	try {
		const [health_response, system_response] = await Promise.all([
			fetch("/api/health", { cache: "no-store" }),
			fetch("/api/system", { cache: "no-store" })
		]);
		if (!health_response.ok || !system_response.ok) {
			throw new Error("Server returned an unsuccessful response.");
		}

		const system = await system_response.json();
		const used_percent = system.memory.used_bytes / system.memory.total_bytes * 100;

		by_id("status-dot").classList.add("online");
		by_id("service-status").textContent = "Service online";
		by_id("hostname").textContent = system.hostname;
		by_id("platform").textContent = `${system.platform} · ${system.architecture}`;
		by_id("cpu-count").textContent = system.cpu_count;
		by_id("memory-used").textContent = format_bytes(system.memory.used_bytes);
		by_id("memory-detail").textContent = `${used_percent.toFixed(1)}% of ${format_bytes(system.memory.total_bytes)}`;
		by_id("memory-meter").style.width = `${used_percent}%`;
		by_id("load-average").textContent = system.load_average[0].toFixed(2);
		by_id("last-updated").textContent = `Updated ${new Date().toLocaleTimeString()}`;
	} catch (error) {
		by_id("status-dot").classList.remove("online");
		by_id("service-status").textContent = "Connection unavailable";
		by_id("last-updated").textContent = error.message;
	}
}

refresh_dashboard();
setInterval(refresh_dashboard, 5000);
