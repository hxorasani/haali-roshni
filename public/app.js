const by_id = id => document.getElementById(id);
const state = { token: localStorage.getItem("haali_roshni_token") || "", devices: [], rules: [] };

async function api(path, options = {}) {
	const headers = { ...(options.headers || {}) };
	if (state.token) headers.authorization = `Bearer ${state.token}`;
	if (options.body) headers["content-type"] = "application/json";
	const response = await fetch(path, { ...options, headers, cache: "no-store" });
	const data = await response.json();
	if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
	return data;
}
function format_bytes(bytes) {
	const units = ["B", "KB", "MB", "GB", "TB"]; let value = bytes, index = 0;
	while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
	return `${value.toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
}
function escape_html(value) {
	return String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
function show_login(show, message = "") {
	by_id("login-panel").classList.toggle("hidden", !show);
	by_id("dashboard").classList.toggle("hidden", show);
	by_id("login-error").textContent = message;
}
function set_status(online, message) {
	by_id("status-dot").classList.toggle("online", online);
	by_id("service-status").textContent = message || (online ? "Service online" : "Connection unavailable");
}
async function refresh_metrics() {
	try {
		const metrics = await api("/api/metrics");
		const cpu = metrics.cpu.usage_percent, memory = metrics.memory.used_percent, gpu = metrics.gpus[0];
		by_id("cpu-usage").textContent = cpu === null ? "—" : `${cpu}%`;
		by_id("cpu-detail").textContent = `${metrics.cpu.logical_cores} logical cores · load ${metrics.cpu.load_average[0]}`;
		by_id("cpu-meter").style.width = `${cpu ?? 0}%`;
		by_id("memory-used").textContent = format_bytes(metrics.memory.used_bytes);
		by_id("memory-detail").textContent = `${memory}% of ${format_bytes(metrics.memory.total_bytes)}`;
		by_id("memory-meter").style.width = `${memory}%`;
		by_id("gpu-usage").textContent = gpu ? `${gpu.utilization_percent}%` : "—";
		by_id("gpu-detail").textContent = gpu ? `${gpu.name} · ${gpu.temperature_celsius}°C · ${gpu.memory_used_mib}/${gpu.memory_total_mib} MiB` : "No NVIDIA GPU data (nvidia-smi unavailable)";
		by_id("gpu-meter").style.width = `${gpu?.utilization_percent || 0}%`;
		by_id("hostname").textContent = metrics.host.hostname;
		by_id("host-detail").textContent = `${metrics.host.platform} · ${metrics.host.architecture}`;
		by_id("last-updated").textContent = `Updated ${new Date(metrics.timestamp).toLocaleTimeString()}`;
		const sensors = metrics.temperatures || [];
		by_id("temperatures").innerHTML = sensors.length ? sensors.map(sensor => `<div class="sensor-row"><span>${escape_html(sensor.source)} · ${escape_html(sensor.label)}</span><strong>${sensor.celsius.toFixed(1)}°C</strong></div>`).join("") : '<p class="muted">No hwmon temperature sensors were found. This is normal on some systems.</p>';
	} catch (error) {
		if (error.message.includes("Authentication")) show_login(true, "The token was rejected. Please try again.");
		else set_status(false, error.message);
	}
}
async function apply_lighting(path, payload, button, success_label = "Applied") {
	button.disabled = true;
	const original_label = button.textContent;
	try {
		await api(path, { method: "POST", body: JSON.stringify(payload) });
		button.textContent = success_label;
		setTimeout(() => { button.textContent = original_label; button.disabled = false; }, 1100);
	} catch (error) {
		button.textContent = error.message;
		setTimeout(() => { button.textContent = original_label; button.disabled = false; }, 2200);
	}
}
async function refresh_devices() {
	const container = by_id("devices");
	try {
		const result = await api("/api/openrgb/devices"); state.devices = result.devices || [];
		if (!state.devices.length) {
			container.innerHTML = `<article class="panel integration"><div><h3>OpenRGB is not connected</h3><p>${escape_html(result.error || "No RGB devices were found.")} Start OpenRGB with its SDK server enabled on the desktop.</p></div><span class="tag pending">Offline</span></article>`;
			return;
		}
		container.innerHTML = state.devices.map(device => {
			const zones = device.zones.map((zone, zone_id) => `
				<div class="lighting-row zone-control ${zone.leds_count ? "" : "unavailable"}">
					<div class="lighting-label"><strong>${escape_html(zone.name)}</strong><span>${zone.leds_count} LEDs</span></div>
					<input type="color" value="#a78bfa" data-zone-color="${zone_id}" aria-label="Colour for ${escape_html(zone.name)}" ${zone.leds_count ? "" : "disabled"}>
					<button data-zone-id="${zone_id}" class="apply-zone" ${zone.leds_count ? "" : "disabled"}>Apply zone</button>
				</div>`).join("");
			const leds = device.leds.map((led, led_id) => `
				<div class="led-control">
					<span class="led-number">LED ${led_id + 1}</span>
					<input type="color" value="#a78bfa" data-led-color="${led_id}" aria-label="Colour for LED ${led_id + 1}">
					<button class="apply-led secondary" data-led-id="${led_id}" aria-label="Apply colour to LED ${led_id + 1}">Apply</button>
				</div>`).join("");
			return `
				<article class="panel device-card">
					<div class="device-heading"><div><h3>${escape_html(device.display_name || device.name)}</h3><p>${escape_html(device.vendor)} · ${device.leds.length} LEDs · ${device.zones.length} zones</p></div><span class="tag online-tag">Connected</span></div>
					<div class="lighting-section">
						<div class="lighting-section-heading"><div><strong>Whole device</strong><span>Set every LED to the same colour</span></div></div>
						<div class="lighting-row"><input type="color" value="#a78bfa" id="device-color-${device.id}" aria-label="Whole device colour"><button data-device-id="${device.id}" class="apply-color">Apply to all</button></div>
					</div>
					<div class="lighting-section">
						<div class="lighting-section-heading"><div><strong>Zones</strong><span>Change one lighting zone at a time</span></div></div>
						<div class="lighting-controls">${zones}</div>
					</div>
					<div class="lighting-section">
						<div class="lighting-section-heading"><div><strong>Individual LEDs</strong><span>Choose a colour for each LED separately</span></div></div>
						<div class="led-grid">${leds}</div>
					</div>
				</article>`;
		}).join("");
		container.querySelectorAll(".apply-color").forEach(button => button.addEventListener("click", () => apply_lighting("/api/openrgb/color", {
			device_id: Number(button.dataset.deviceId), color: by_id(`device-color-${button.dataset.deviceId}`).value
		}, button)));
		container.querySelectorAll(".apply-zone").forEach(button => button.addEventListener("click", () => {
			const card = button.closest(".device-card");
			apply_lighting("/api/openrgb/zone-color", {
				device_id: Number(state.devices.find(device => card.querySelector(".apply-color")?.dataset.deviceId == device.id)?.id),
				zone_id: Number(button.dataset.zoneId),
				color: card.querySelector(`[data-zone-color="${button.dataset.zoneId}"]`).value
			}, button, "Zone updated");
		}));
		container.querySelectorAll(".apply-led").forEach(button => button.addEventListener("click", () => {
			const card = button.closest(".device-card");
			const device_id = Number(card.querySelector(".apply-color").dataset.deviceId);
			apply_lighting("/api/openrgb/led-color", {
				device_id, led_id: Number(button.dataset.ledId),
				color: card.querySelector(`[data-led-color="${button.dataset.ledId}"]`).value
			}, button);
		}));
	} catch (error) {
		container.innerHTML = `<article class="panel integration"><div><h3>OpenRGB unavailable</h3><p>${escape_html(error.message)}</p></div><span class="tag pending">Offline</span></article>`;
	}
}
function render_rules() {
	const list = by_id("rules-list");
	list.innerHTML = state.rules.length ? state.rules.map((rule, index) => `<div class="rule-item"><span class="color-swatch" style="background:${rule.color}"></span><span>${escape_html(rule.metric)} ${escape_html(rule.operator)} ${rule.threshold}</span><strong>Priority ${rule.priority}</strong><button class="remove-rule secondary" data-index="${index}">Remove</button></div>`).join("") : '<p class="muted">No rules configured.</p>';
	list.querySelectorAll(".remove-rule").forEach(button => button.addEventListener("click", () => { state.rules.splice(Number(button.dataset.index), 1); render_rules(); }));
}
async function load_rules() {
	try {
		const result = await api("/api/automation/rules"); state.rules = result.rules;
		by_id("automation-enabled").checked = result.enabled; render_rules();
	} catch {}
}
by_id("login-form").addEventListener("submit", async event => {
	event.preventDefault(); state.token = by_id("access-token").value.trim();
	try {
		await api("/api/metrics"); localStorage.setItem("haali_roshni_token", state.token);
		show_login(false); set_status(true); await Promise.all([refresh_metrics(), refresh_devices(), load_rules()]);
	} catch (error) { show_login(true, error.message); }
});
by_id("refresh-devices").addEventListener("click", refresh_devices);
by_id("add-rule").addEventListener("click", () => {
	state.rules.push({ id: crypto.randomUUID(), enabled: true, metric: by_id("rule-metric").value, operator: by_id("rule-operator").value, threshold: Number(by_id("rule-threshold").value), color: by_id("rule-color").value, priority: state.rules.length });
	render_rules();
});
by_id("save-rules").addEventListener("click", async () => {
	try { await api("/api/automation/rules", { method: "PUT", body: JSON.stringify({ rules: state.rules }) }); by_id("rules-message").textContent = "Rules saved."; }
	catch (error) { by_id("rules-message").textContent = error.message; }
});
by_id("automation-enabled").addEventListener("change", async event => {
	try { await api("/api/automation/enabled", { method: "POST", body: JSON.stringify({ enabled: event.target.checked }) }); }
	catch (error) { event.target.checked = false; by_id("rules-message").textContent = error.message; }
});
async function initialize() {
	try {
		const auth = await api("/api/auth/status");
		if (auth.required && !state.token) { show_login(true); set_status(false, "Authentication required"); return; }
		await api("/api/metrics"); show_login(false); set_status(true);
		await Promise.all([refresh_metrics(), refresh_devices(), load_rules()]);
		setInterval(refresh_metrics, 3000); setInterval(refresh_devices, 30000);
	} catch (error) {
		if (error.message.includes("Authentication")) show_login(true);
		else set_status(false, error.message);
	}
}
initialize();
