const by_id = id => document.getElementById(id);

let active_color_trigger = null;
let color_preview_timer = null;
let color_save_timer = null;
let color_preview_sequence = 0;
let picker_hsl = { h: 270, s: 90, l: 75, a: 100 };
let new_rule_gradient_stops = [{ position: 0, color: "#ff5733ff" }];
function hsl_to_hex(value) {
	const h=value.h%360,s=value.s/100,l=value.l/100,c=(1-Math.abs(2*l-1))*s,x=c*(1-Math.abs((h/60)%2-1)),m=l-c/2;
	const rgb=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];
	return "#"+[...rgb.map(v=>Math.round((v+m)*255)),Math.round(value.a/100*255)].map(v=>v.toString(16).padStart(2,"0")).join("");
}
function hex_to_hsl(hex) {
	const value=String(hex||"#a78bfaFF").replace(/^#/,"").padEnd(8,"f"),rgb=[0,2,4].map(i=>parseInt(value.slice(i,i+2),16)/255),max=Math.max(...rgb),min=Math.min(...rgb),d=max-min;
	let h=0;
	if(d) h=max===rgb[0]?60*(((rgb[1]-rgb[2])/d)%6):max===rgb[1]?60*((rgb[2]-rgb[0])/d+2):60*((rgb[0]-rgb[1])/d+4);
	const l=(max+min)/2,s=d?d/(1-Math.abs(2*l-1)):0;
	return {h:(h+360)%360,s:s*100,l:l*100,a:parseInt(value.slice(6,8),16)/255*100};
}
function set_color_trigger(trigger,color) {
	const value=/^#[0-9a-f]{6}$/i.test(color||"")?color+"ff":color;
	trigger.dataset.color=value;trigger.style.setProperty("--swatch",value);
}
function update_color_studio() {
	const hex=hsl_to_hex(picker_hsl),rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
	by_id("color-preview").style.setProperty("--preview-color","rgba("+rgb[0]+","+rgb[1]+","+rgb[2]+","+(picker_hsl.a/100)+")");
	by_id("color-hue").value=picker_hsl.h;by_id("color-alpha").value=picker_hsl.a;
	by_id("color-s").value=picker_hsl.s;by_id("color-l").value=picker_hsl.l;
	by_id("color-h-value").textContent=Math.round(picker_hsl.h)+"°";
	by_id("color-s-value").textContent=Math.round(picker_hsl.s)+"%";
	by_id("color-l-value").textContent=Math.round(picker_hsl.l)+"%";
	by_id("color-a-value").textContent=Math.round(picker_hsl.a)+"%";
	by_id("color-hex").value=hex.toUpperCase();
	if(active_color_trigger) {
		set_color_trigger(active_color_trigger,hex);
		active_color_trigger.dispatchEvent(new Event("change",{bubbles:true}));
		schedule_color_preview(active_color_trigger,hex);
	}
}
function position_color_studio(trigger) {
	const panel=by_id("color-picker-modal"),rect=trigger.getBoundingClientRect(),width=290;
	panel.style.left=Math.max(8,Math.min(window.innerWidth-width-8,rect.left))+"px";
	panel.style.top=Math.max(8,Math.min(window.innerHeight-390,rect.bottom+8))+"px";
}
function open_color_studio(trigger) {
	active_color_trigger=trigger;picker_hsl=hex_to_hsl(trigger.dataset.color||"#a78bfaFF");
	by_id("color-picker-status").textContent="";
	by_id("color-alpha-label").textContent="Intensity";
	by_id("color-picker-modal").classList.remove("hidden");
	position_color_studio(trigger);update_color_studio();
}
function close_color_studio() {
	by_id("color-picker-modal").classList.add("hidden");active_color_trigger=null;
}
function color_lighting_request(trigger,color) {
	const card=trigger.closest(".device-card");
	if(!card)return null;
	const device_id=Number(card.querySelector(".apply-color")?.dataset.deviceId);
	if(!Number.isFinite(device_id))return null;
	if(trigger.dataset.zoneColor!==undefined)return {path:"/api/openrgb/zone-color",payload:{device_id,zone_id:Number(trigger.dataset.zoneColor),color}};
	if(trigger.dataset.ledColor!==undefined)return {path:"/api/openrgb/led-color",payload:{device_id,led_id:Number(trigger.dataset.ledColor),color}};
	return {path:"/api/openrgb/color",payload:{device_id,color}};
}
function schedule_color_preview(trigger,color) {
	if(color_preview_timer)clearTimeout(color_preview_timer);
	const sequence=++color_preview_sequence;
	color_preview_timer=setTimeout(async()=>{
		try {
			const request=color_lighting_request(trigger,color);
			if(request)await api(request.path,{method:"POST",body:JSON.stringify(request.payload)});
			else if(trigger.id==="fallback-color") {
				const result=await api("/api/settings/fallback-color",{method:"PUT",body:JSON.stringify({color})});
				state.fallback_color=result.fallback_color;
				update_fallback_intensity_label(result.fallback_intensity);
				by_id("fallback-color-status").textContent="Saved";
			} else if (trigger.dataset.ruleStop !== undefined) {
				const rule = state.rules[Number(trigger.dataset.index)];
				const stop = rule?.gradient_stops?.[Number(trigger.dataset.ruleStop)];
				if (stop) {
					stop.color = color.slice(0, 7).toLowerCase() + "ff";
					const track = trigger.closest(".gradient-editor")?.querySelector(".gradient-track");
					if (track) {
						track.style.setProperty("--gradient", gradient_css(rule.gradient_stops));
						const handle = track.querySelector("[data-gradient-handle=\"" + trigger.dataset.ruleStop + "\"]");
						if (handle) handle.style.setProperty("--handle-color", color.slice(0, 7));
					}
					if (color_save_timer) clearTimeout(color_save_timer);
					color_save_timer = setTimeout(() => save_rules(false), 250);
				}
			} else if (trigger.dataset.newGradientStop !== undefined) {
				const stop = new_rule_gradient_stops[Number(trigger.dataset.newGradientStop)];
				if (stop) {
					stop.color = color.slice(0, 7).toLowerCase() + "ff";
					const track = trigger.closest(".gradient-editor")?.querySelector(".gradient-track");
					if (track) {
						track.style.setProperty("--gradient", gradient_css(new_rule_gradient_stops));
						const handle = track.querySelector("[data-gradient-handle=\"" + trigger.dataset.newGradientStop + "\"]");
						if (handle) handle.style.setProperty("--handle-color", color.slice(0, 7));
					}
				}
			} else if(trigger.dataset.ruleField==="color") {
				const rule=state.rules[Number(trigger.dataset.index)];
				if(rule) {
					rule.color=color;
					if(color_save_timer)clearTimeout(color_save_timer);
					color_save_timer=setTimeout(()=>save_rules(false),250);
				}
			}
			if(sequence===color_preview_sequence)by_id("color-picker-status").textContent="Previewing";
		} catch(error) {
			if(sequence===color_preview_sequence)by_id("color-picker-status").textContent="Preview failed: "+error.message;
		}
	},90);
}
document.addEventListener("click",event=>{
	const trigger=event.target.closest("[data-color-picker]");
	if(trigger){if(trigger.dataset.dragged==="true"){delete trigger.dataset.dragged;return;}open_color_studio(trigger);return;}
	if(event.target.closest("[data-color-picker-close]")){close_color_studio();return;}
	if(!event.target.closest(".color-picker-panel")&&!event.target.closest("[data-color-picker]")&&!by_id("color-picker-modal").classList.contains("hidden"))close_color_studio();
});
for(const [id,key] of [["color-hue","h"],["color-s","s"],["color-l","l"],["color-alpha","a"]])by_id(id).addEventListener("input",event=>{picker_hsl[key]=Number(event.target.value);update_color_studio();});
by_id("color-hex").addEventListener("change",event=>{
	const value=event.target.value.trim().replace(/^#/,"");
	if(!/^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)){by_id("color-picker-status").textContent="Enter #RRGGBB or #RRGGBBAA.";update_color_studio();return;}
	picker_hsl=hex_to_hsl("#"+value+(value.length===6?"ff":""));update_color_studio();
});
by_id("color-copy").addEventListener("click",()=>{
	try {
		const area=document.createElement("textarea");area.value=hsl_to_hex(picker_hsl);area.style.position="fixed";area.style.opacity="0";document.body.append(area);area.select();
		if(!document.execCommand("copy"))throw new Error();area.remove();by_id("color-picker-status").textContent="Copied.";
	} catch {by_id("color-picker-status").textContent="Copy unavailable; select the hex field.";}
});
by_id("color-paste").addEventListener("click",async()=>{
	try {
		const value=(await navigator.clipboard.readText()).trim().replace(/^#/,"");
		if(!/^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value))throw new Error();
		picker_hsl=hex_to_hsl("#"+value+(value.length===6?"ff":""));update_color_studio();
	} catch {by_id("color-picker-status").textContent="No valid hex colour could be read.";}
});
window.addEventListener("resize",()=>{if(active_color_trigger)position_color_studio(active_color_trigger);});
window.addEventListener("scroll",()=>{if(active_color_trigger)position_color_studio(active_color_trigger);},true);
document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!by_id("color-picker-modal").classList.contains("hidden"))close_color_studio();});

function create_id() {
	if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
	const bytes = new Uint8Array(16);
	if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
	else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const state = { token: localStorage.getItem("haali_roshni_token") || "", devices: [], rules: [], device_signature: "", intensity: 100, fallback_color: "#a78bfa" };
const lighting_key = "haali_roshni_lighting_v1";
const lighting_values = (() => { try { return JSON.parse(localStorage.getItem(lighting_key) || "{}"); } catch { return {}; } })();
function remember_lighting(key, value) { lighting_values[key] = value; localStorage.setItem(lighting_key, JSON.stringify(lighting_values)); }
function lighting_value(key) { return lighting_values[key] || "#a78bfa"; }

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
function set_section_preview(id, items) {
	const preview = by_id(id);
	preview.replaceChildren(...items.map(item => {
		const value = document.createElement("span");
		value.textContent = item;
		return value;
	}));
}
function update_lighting_preview() {
	set_section_preview("preview-lighting", [
		`Rules ${state.intensity}%`,
		`Fallback ${Math.round(hex_to_hsl(state.fallback_color).a)}%`
	]);
}
function update_rules_preview() {
	const enabled = state.rules.filter(rule => rule.enabled !== false).length;
	set_section_preview("preview-rules", [
		`${state.rules.length} ${state.rules.length === 1 ? "rule" : "rules"}`,
		`${enabled} active`,
		by_id("automation-enabled").checked ? "Running" : "Paused"
	]);
}
async function load_intensity() {
	const settings = await api("/api/settings");
	state.intensity = settings.intensity;
	state.fallback_color = settings.fallback_color || "#a78bfaFF";
	set_color_trigger(by_id("fallback-color"), state.fallback_color);
	update_fallback_intensity_label(settings.fallback_intensity);
	by_id("global-intensity").value = state.intensity;
	update_intensity_label();
}
function update_fallback_intensity_label(value = null) {
	const alpha = value === null ? hex_to_hsl(state.fallback_color).a : Number(value);
	by_id("fallback-intensity-value").textContent = `${Math.round(alpha)}% brightness`;
	update_lighting_preview();
}
function update_intensity_label() {
	const value = Number(by_id("global-intensity").value);
	by_id("intensity-readout-value").textContent = `${value}%`;
	by_id("header-intensity-value").textContent = `${value}%`;
	update_lighting_preview();
	by_id("intensity-status").textContent = value === 100 ? "Automation rules at full brightness" : value === 0 ? "Automation rule output off · fallback and manual colours unaffected" : `Automation rules scaled to ${value}%`;
	document.querySelectorAll("[data-intensity-preset]").forEach(button => {
		const active = Number(button.dataset.intensityPreset) === value;
		button.classList.toggle("active", active);
		button.setAttribute("aria-pressed", String(active));
	});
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
		by_id("gpu-detail").textContent = gpu ? [
			`${gpu.name}`, Number.isFinite(gpu.temperature_celsius) ? `${gpu.temperature_celsius}°C` : null,
			Number.isFinite(gpu.power_watts) ? `${gpu.power_watts} W` : null,
			Number.isFinite(gpu.fan_speed_percent) ? `Fan ${gpu.fan_speed_percent}%` : null,
			Number.isFinite(gpu.graphics_clock_mhz) ? `${gpu.graphics_clock_mhz} MHz` : null,
			Number.isFinite(gpu.memory_used_mib) && Number.isFinite(gpu.memory_total_mib) ? `${gpu.memory_used_mib}/${gpu.memory_total_mib} MiB` : null
		].filter(Boolean).join(" · ") : "No NVIDIA GPU data (nvidia-smi unavailable)";
		by_id("gpu-meter").style.width = `${gpu?.utilization_percent || 0}%`;
		by_id("disk-used").textContent = metrics.disk?.used_percent === null || metrics.disk?.used_percent === undefined ? "—" : `${metrics.disk.used_percent}%`;
		by_id("disk-detail").textContent = metrics.disk?.total_bytes ? `${format_bytes(metrics.disk.used_bytes)} of ${format_bytes(metrics.disk.total_bytes)}` : "Root filesystem unavailable";
		by_id("disk-meter").style.width = `${metrics.disk?.used_percent || 0}%`;
		const receive = metrics.network?.receive_mib_s, transmit = metrics.network?.transmit_mib_s;
		by_id("network-rate").textContent = receive === null || receive === undefined ? "—" : `↓ ${receive.toFixed(2)}`;
		by_id("network-detail").textContent = receive === null || receive === undefined ? "Sampling network activity…" : `MiB/s receive · ↑ ${transmit.toFixed(2)} MiB/s transmit`;
		by_id("hostname").textContent = metrics.host.hostname;
		by_id("host-detail").textContent = `${metrics.host.platform} · ${metrics.host.architecture}`;
		by_id("last-updated").textContent = `Updated ${new Date(metrics.timestamp).toLocaleTimeString()}`;
		const sensors = metrics.temperatures || [];
		by_id("temperatures").innerHTML = sensors.length ? sensors.map(sensor => `<div class="sensor-row"><span>${escape_html(sensor.source)} · ${escape_html(sensor.label)}</span><strong>${sensor.celsius.toFixed(1)}°C</strong></div>`).join("") : '<p class="muted">No hwmon temperature sensors were found. This is normal on some systems.</p>';
		set_section_preview("preview-system", [
			`CPU ${cpu === null ? "—" : cpu + "%"}`,
			`RAM ${memory}%`,
				gpu ? `GPU ${gpu.utilization_percent}% · ${gpu.temperature_celsius}° · ${Number.isFinite(gpu.power_watts) ? gpu.power_watts + "W" : "power n/a"}` : "GPU —"
		]);
		const hottest = [...sensors].filter(sensor => Number.isFinite(sensor.celsius)).sort((a, b) => b.celsius - a.celsius).slice(0, 3);
		set_section_preview("preview-temperatures", hottest.length
			? hottest.map(sensor => `${sensor.label}: ${sensor.celsius.toFixed(0)}°C`)
			: ["No sensor data"]);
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
		const signature = JSON.stringify(state.devices.map(device => [device.id, device.name, device.leds.map(led => led.name), device.zones.map(zone => [zone.name, zone.leds_count])]));
		set_section_preview("preview-devices", state.devices.length
			? [`${state.devices.length} ${state.devices.length === 1 ? "device" : "devices"}`, `${state.devices.reduce((total, device) => total + device.leds.length, 0)} LEDs`, ...state.devices.slice(0, 1).map(device => device.display_name || device.name)]
			: ["No devices connected"]);
		if (signature === state.device_signature && container.querySelector(".device-card")) return;
		state.device_signature = signature;
		if (!state.devices.length) {
			container.innerHTML = `<article class="panel integration"><div><h3>OpenRGB is not connected</h3><p>${escape_html(result.error || "No RGB devices were found.")} Start OpenRGB with its SDK server enabled on the desktop.</p></div><span class="tag pending">Offline</span></article>`;
			return;
		}
		container.innerHTML = state.devices.map(device => {
			const zones = device.zones.map((zone, zone_id) => `
				<div class="lighting-row zone-control ${zone.leds_count ? "" : "unavailable"}">
					<div class="lighting-label"><strong>${escape_html(zone.name)}</strong><span>${zone.leds_count} LEDs</span></div>
					<button type="button" class="color-picker-trigger" data-color-picker data-lighting-color data-color="${lighting_value(`${device.id}:zone:${zone_id}`)}" data-zone-color="${zone_id}" style="--swatch:${lighting_value(`${device.id}:zone:${zone_id}`)}" aria-label="Colour for ${escape_html(zone.name)}" ${zone.leds_count ? "" : "disabled"}></button>
					<button data-zone-id="${zone_id}" class="apply-zone" ${zone.leds_count ? "" : "disabled"}>Apply zone</button>
				</div>`).join("");
			const leds = device.leds.map((led, led_id) => `
				<div class="led-control">
					<span class="led-number">LED ${led_id + 1}</span>
					<button type="button" class="color-picker-trigger" data-color-picker data-lighting-color data-color="${lighting_value(`${device.id}:led:${led_id}`)}" data-led-color="${led_id}" style="--swatch:${lighting_value(`${device.id}:led:${led_id}`)}" aria-label="Colour for LED ${led_id + 1}"></button>
					<button class="apply-led secondary" data-led-id="${led_id}" aria-label="Apply colour to LED ${led_id + 1}">Apply</button>
				</div>`).join("");
			return `
				<article class="panel device-card">
					<div class="device-heading"><div><h3>${escape_html(device.display_name || device.name)}</h3><p>${escape_html(device.vendor)} · ${device.leds.length} LEDs · ${device.zones.length} zones</p></div><span class="tag online-tag">Connected</span></div>
					<div class="lighting-section">
						<div class="lighting-section-heading"><div><strong>Whole device</strong><span>Set every LED to the same colour</span></div></div>
						<div class="lighting-row"><button type="button" class="color-picker-trigger" data-color-picker data-lighting-color data-device-color data-color="${lighting_value(`${device.id}:device`)}" id="device-color-${device.id}" style="--swatch:${lighting_value(`${device.id}:device`)}" aria-label="Whole device colour"></button><button data-device-id="${device.id}" class="apply-color">Apply to all</button></div>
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
		container.querySelectorAll("[data-lighting-color]").forEach(input => input.addEventListener("change", () => { const card = input.closest(".device-card"); const device_id = Number(card.querySelector(".apply-color").dataset.deviceId); const key = input.dataset.deviceColor !== undefined ? `${device_id}:device` : input.dataset.zoneColor !== undefined ? `${device_id}:zone:${input.dataset.zoneColor}` : `${device_id}:led:${input.dataset.ledColor}`; remember_lighting(key, input.dataset.color); }));
		container.querySelectorAll(".apply-color").forEach(button => button.addEventListener("click", () => apply_lighting("/api/openrgb/color", {
			device_id: Number(button.dataset.deviceId), color: by_id(`device-color-${button.dataset.deviceId}`).dataset.color
		}, button)));
		container.querySelectorAll(".apply-zone").forEach(button => button.addEventListener("click", () => {
			const card = button.closest(".device-card");
			apply_lighting("/api/openrgb/zone-color", {
				device_id: Number(card.querySelector(".apply-color").dataset.deviceId),
				zone_id: Number(button.dataset.zoneId),
				color: card.querySelector(`[data-zone-color="${button.dataset.zoneId}"]`).dataset.color
			}, button, "Zone updated");
		}));
		container.querySelectorAll(".apply-led").forEach(button => button.addEventListener("click", () => {
			const card = button.closest(".device-card");
			const device_id = Number(card.querySelector(".apply-color").dataset.deviceId);
			apply_lighting("/api/openrgb/led-color", {
				device_id, led_id: Number(button.dataset.ledId),
				color: card.querySelector(`[data-led-color="${button.dataset.ledId}"]`).dataset.color
			}, button);
		}));
		const device_select = by_id("rule-device");
		const selected_device = device_select.value;
		device_select.innerHTML = '<option value="">First available</option>' + state.devices.map(device => `<option value="${device.id}">${escape_html(device.display_name || device.name)}</option>`).join("");
		device_select.value = selected_device;
		refresh_create_target_fields();
		if (state.rules.length) render_rules();
	} catch (error) {
		container.innerHTML = `<article class="panel integration"><div><h3>OpenRGB unavailable</h3><p>${escape_html(error.message)}</p></div><span class="tag pending">Offline</span></article>`;
	}
}

function rule_device(device_id) {
	return state.devices.find(device => String(device.id) === String(device_id)) || state.devices[0] || null;
}
function zone_led_indices(device, zone_id) {
	const zone = device?.zones?.[zone_id];
	if (!zone) return [];	const segments = (zone.segments || []).filter(segment => Number.isInteger(segment.start) && Number.isInteger(segment.count) && segment.count > 0);
	if (segments.length) return segments.flatMap(segment => Array.from({ length: segment.count }, (_, index) => segment.start + index)).filter(index => index >= 0 && index < device.leds.length);
	const offset = device.zones.slice(0, zone_id).reduce((total, item) => total + item.leds_count, 0);
	return Array.from({ length: zone.leds_count }, (_, index) => offset + index).filter(index => index < device.leds.length);
}
function zone_for_led(device, led_id) {
	return device?.zones?.findIndex((zone, zone_id) => zone_led_indices(device, zone_id).includes(Number(led_id))) ?? -1;
}
function zone_select_options(device, selected = 0, field = "") {
	return (device?.zones || []).map((zone, zone_id) => `<option value="${zone_id}" ${Number(selected) === zone_id ? "selected" : ""} ${zone.leds_count ? "" : "disabled"}>${escape_html(zone.name)} · ${zone.leds_count} LEDs</option>`).join("");
}
function led_checkbox_options(device, zone_id, selected = [], index = null) {
	const selected_ids = new Set((Array.isArray(selected) ? selected : [selected]).map(Number));
	return zone_led_indices(device, Number(zone_id)).map(led_id => `<label class="led-choice"><input type="checkbox" value="${led_id}" ${index === null ? 'data-rule-field="new_led_ids"' : `data-rule-field="led_ids" data-index="${index}"`} ${selected_ids.has(led_id) ? "checked" : ""}><span><strong>LED ${led_id + 1}</strong><small>${escape_html(device.leds[led_id]?.name || "Unnamed LED")}</small></span></label>`).join("");
}
function refresh_create_target_fields() {
	const target = by_id("rule-target").value;
	const device = rule_device(by_id("rule-device").value);
	const zone_select = by_id("rule-zone");
	const previous_zone = Number(zone_select.value || 0);
	zone_select.innerHTML = zone_select_options(device, previous_zone);
	if (!zone_select.options.length) zone_select.innerHTML = '<option value="">No zones available</option>';
	const zone_id = Number(zone_select.value || 0);
	by_id("rule-led-options").innerHTML = led_checkbox_options(device, zone_id, []);
	
	by_id("rule-zone-field").classList.toggle("hidden", target === "device");
	by_id("rule-led-field").classList.toggle("hidden", target !== "led");
	
}
function saved_target_fields(rule, index) {
	const device = rule_device(rule.device_id);
	let zone_id = rule.zone_id !== null && rule.zone_id !== undefined && Number.isInteger(Number(rule.zone_id)) ? Number(rule.zone_id) : -1;
	if (rule.target === "led" && zone_id < 0) zone_id = zone_for_led(device, rule.led_id);
	if (zone_id < 0) zone_id = 0;
	const zone_options = zone_select_options(device, zone_id);
	const led_options = led_checkbox_options(device, zone_id, rule.led_ids || [rule.led_id], index);
	return `
		<label class="rule-target-zone ${rule.target === "device" ? "hidden" : ""}">Zone<select data-rule-field="zone_id" data-index="${index}">${zone_options || '<option value="">No zones available</option>'}</select></label>
		<div class="rule-target-led rule-led-picker ${rule.target === "led" ? "" : "hidden"}"><strong>LEDs in this zone</strong><small>Select one or more LEDs.</small><div class="rule-led-options">${led_options || "No LEDs in this zone"}</div></div>`;
}

const metric_limits = {
	"cpu.usage_percent": { min: 0, max: 100, step: 1, unit: "%" },
	"memory.used_percent": { min: 0, max: 100, step: 1, unit: "%" },
	"cpu.temperature_celsius": { min: -20, max: 150, step: 1, unit: "°C" },
	"gpu.temperature_celsius": { min: -20, max: 150, step: 1, unit: "°C" },
	"gpu.utilization_percent": { min: 0, max: 100, step: 1, unit: "%" },
	"gpu.memory_used_percent": { min: 0, max: 100, step: 1, unit: "%" },
	"gpu.power_watts": { min: 0, max: 1000, step: 1, unit: "W" },
	"gpu.memory_used_mib": { min: 0, max: 100000, step: 1, unit: " MiB" },
	"gpu.fan_speed_percent": { min: 0, max: 100, step: 1, unit: "%" },
	"gpu.graphics_clock_mhz": { min: 0, max: 10000, step: 10, unit: " MHz" },
	"cpu.load_average_1m": { min: 0, max: 1024, step: 0.1, unit: "" },
	"disk.used_percent": { min: 0, max: 100, step: 1, unit: "%" },
	"network.receive_mib_s": { min: 0, max: 100000, step: 0.1, unit: " MiB/s" },
	"network.transmit_mib_s": { min: 0, max: 100000, step: 0.1, unit: " MiB/s" }
};
function metric_range(metric, operator, threshold, threshold_max) {
	const limits = metric_limits[metric] || { min: 0, max: 100, step: 1, unit: "" };
	let minimum = Number(threshold);
	let maximum = Number(threshold_max);
	if (!["between", "outside"].includes(operator)) {
		if (["<", "<="].includes(operator)) minimum = limits.min, maximum = Number(threshold);
		else minimum = Number(threshold), maximum = limits.max;
	}
	minimum = Math.max(limits.min, Math.min(limits.max, minimum));
	maximum = Math.max(limits.min, Math.min(limits.max, maximum));
	if (maximum <= minimum) {
		minimum = limits.min;
		maximum = limits.max;
	}
	return { minimum, maximum, limits };
}
function rule_test_default(rule) {
	const limits = metric_limits[rule.metric] || { min: 0, max: 100, step: 1 };
	const step = limits.step || 1;
	const clamp = value => Math.max(limits.min, Math.min(limits.max, value));
	if (rule.operator === ">") return clamp(Number(rule.threshold) + step);
	if (rule.operator === ">=" || rule.operator === "==") return clamp(Number(rule.threshold));
	if (rule.operator === "<") return clamp(Number(rule.threshold) - step);
	if (rule.operator === "<=") return clamp(Number(rule.threshold));
	if (rule.operator === "between") return clamp((Number(rule.threshold) + Number(rule.threshold_max)) / 2);
	if (rule.operator === "outside") return Number(rule.threshold) - step >= limits.min
		? clamp(Number(rule.threshold) - step) : clamp(Number(rule.threshold_max) + step);
	return clamp(Number(rule.threshold));
}
function apply_metric_limits(input, metric) {
	const limits = metric_limits[metric] || { min: 0, max: 100, step: 1 };
	input.min = limits.min;
	input.max = limits.max;
	input.step = limits.step;
}
function metric_label(metric) {
	return ({
		"cpu.usage_percent": "CPU usage", "memory.used_percent": "Memory usage",
		"cpu.temperature_celsius": "CPU temperature", "gpu.temperature_celsius": "GPU temperature",
		"gpu.utilization_percent": "GPU usage", "gpu.memory_used_percent": "GPU memory usage",
		"gpu.power_watts": "GPU power draw", "gpu.memory_used_mib": "GPU memory used",
		"gpu.fan_speed_percent": "GPU fan speed", "gpu.graphics_clock_mhz": "GPU graphics clock",
		"cpu.load_average_1m": "CPU load average (1 min)", "disk.used_percent": "Root disk usage",
		"network.receive_mib_s": "Network receive rate", "network.transmit_mib_s": "Network transmit rate"
	})[metric] || metric;
}
function rule_summary(rule) {
	const operators = { ">": "above", ">=": "at least", "<": "below", "<=": "at most", "==": "exactly" };
	const condition = rule.operator === "between" ? `between ${rule.threshold} and ${rule.threshold_max}` : rule.operator === "outside" ? `outside ${rule.threshold}–${rule.threshold_max}` : `${operators[rule.operator] || rule.operator} ${rule.threshold}`;
	const device = rule_device(rule.device_id);
	const zone_id = rule.zone_id !== null && rule.zone_id !== undefined && Number.isInteger(Number(rule.zone_id)) ? Number(rule.zone_id) : zone_for_led(device, rule.led_id);
	const zone_name = device?.zones?.[zone_id]?.name || `zone ${zone_id + 1}`;
	const target = rule.target === "zone" ? zone_name : rule.target === "led" ? `${zone_name} · ${(rule.led_ids || [rule.led_id]).filter(Number.isInteger).map(id => `LED ${id + 1}`).join(", ")}` : "whole device";
	const limits = metric_limits[rule.metric] || { unit: "" };
	return `${metric_label(rule.metric)} ${condition} → ${target}${rule.intensity_mode === "dynamic" ? ` · ${rule.intensity_min_value ?? rule.threshold}${limits.unit} → ${rule.intensity_min ?? 10}%; ${rule.intensity_max_value ?? rule.threshold_max}${limits.unit} → ${rule.intensity_max ?? 100}%` : ""}`;
}
let rules_save_queue = Promise.resolve();
let rules_save_revision = 0;
function save_rules() {
	const revision = ++rules_save_revision;
	by_id("rules-message").textContent = "Saving changes…";
	rules_save_queue = rules_save_queue.catch(() => {}).then(async () => {
		try {
			await api("/api/automation/rules", { method: "PUT", body: JSON.stringify({ rules: state.rules }) });
			if (revision === rules_save_revision) by_id("rules-message").textContent = "All rule changes saved.";
			return true;
		} catch (error) {
			if (revision === rules_save_revision) by_id("rules-message").textContent = `Save failed: ${error.message}`;
			return false;
		}
	});
	return rules_save_queue;
}
function dynamic_range_editor(rule, index) {
	const range = metric_range(rule.metric, rule.operator, rule.threshold, rule.threshold_max);
	const min_value = rule.intensity_range_custom ? rule.intensity_min_value : range.minimum;
	const max_value = rule.intensity_range_custom ? rule.intensity_max_value : range.maximum;
	return '<div class="rule-intensity-range"><div class="compact-section-heading"><strong>Brightness curve</strong><button type="button" class="text-button use-condition-range" data-index="' + index + '">Reset</button></div>' +
		'<p class="muted">Metric range → brightness. Defaults to the condition range.</p>' +
		'<div class="dual-range" data-dual-range style="--range-start:' + ((min_value - range.limits.min) / (range.limits.max - range.limits.min) * 100) + '%;--range-end:' + ((max_value - range.limits.min) / (range.limits.max - range.limits.min) * 100) + '%;">' +
		'<div class="dual-range-track"><span></span></div>' +
		'<input type="range" aria-label="Metric at minimum brightness" min="' + range.limits.min + '" max="' + range.limits.max + '" step="' + range.limits.step + '" data-range-endpoint="min" data-index="' + index + '" value="' + min_value + '">' +
		'<input type="range" aria-label="Metric at maximum brightness" min="' + range.limits.min + '" max="' + range.limits.max + '" step="' + range.limits.step + '" data-range-endpoint="max" data-index="' + index + '" value="' + max_value + '"></div>' +
		'<div class="range-endpoints"><label><span>Metric low</span><input type="number" min="' + range.limits.min + '" max="' + range.limits.max + '" step="' + range.limits.step + '" data-rule-field="intensity_min_value" data-index="' + index + '" value="' + min_value + '"></label>' +
		'<label><span>Metric high</span><input type="number" min="' + range.limits.min + '" max="' + range.limits.max + '" step="' + range.limits.step + '" data-rule-field="intensity_max_value" data-index="' + index + '" value="' + max_value + '"></label></div>' +
		'<div class="brightness-map"><div class="compact-section-heading"><strong>Brightness output</strong><span class="range-value-label">' + (rule.intensity_min ?? 10) + '% – ' + (rule.intensity_max ?? 100) + '%</span></div>' +
		'<div class="dual-range brightness-dual-range" data-dual-range data-range-kind="brightness" style="--range-start:' + (rule.intensity_min ?? 10) + '%;--range-end:' + (rule.intensity_max ?? 100) + '%;">' +
		'<div class="dual-range-track"><span></span></div>' +
		'<input type="range" aria-label="Minimum brightness" min="0" max="100" step="1" data-range-endpoint="min" data-range-kind="brightness" data-index="' + index + '" value="' + (rule.intensity_min ?? 10) + '">' +
		'<input type="range" aria-label="Maximum brightness" min="0" max="100" step="1" data-range-endpoint="max" data-range-kind="brightness" data-index="' + index + '" value="' + (rule.intensity_max ?? 100) + '"></div>' +
		'<div class="brightness-endpoints"><label><span>Brightness low</span><input type="number" min="0" max="100" step="1" data-rule-field="intensity_min" data-index="' + index + '" value="' + (rule.intensity_min ?? 10) + '"></label>' +
		'<label><span>Brightness high</span><input type="number" min="0" max="100" step="1" data-rule-field="intensity_max" data-index="' + index + '" value="' + (rule.intensity_max ?? 100) + '"></label></div></div></div>';
}
function gradient_css(stops) {
	const ordered = [...(stops || [])].sort((a, b) => a.position - b.position);
	if (!ordered.length) return "linear-gradient(90deg,#ff5733 0%,#ff5733 100%)";
	if (ordered.length === 1) return `linear-gradient(90deg,${ordered[0].color.slice(0, 7)} 0%,${ordered[0].color.slice(0, 7)} 100%)`;
	return "linear-gradient(90deg," + ordered.map(stop => `${stop.color.slice(0, 7)} ${stop.position}%`).join(",") + ")";
}
const gradient_memory_key = "haali_roshni_gradient_custom_v1";
let gradient_custom_memory = (() => { try { return JSON.parse(localStorage.getItem(gradient_memory_key) || "{}"); } catch { return {}; } })();

function render_new_gradient_editor() {
	const container = by_id("new-gradient-stops"); if (!container) return;
	const stops = new_rule_gradient_stops;
	container.innerHTML = `<div class="gradient-track" data-gradient-track="new" title="Click a marker to edit its colour · Double-click the bar to add a stop · Drag a marker up or down off the bar to remove it" aria-label="Colour gradient editor" style="--gradient:${gradient_css(stops)}">${stops.map((stop,index)=>`<button type="button" class="gradient-handle" data-gradient-handle="${index}" data-new-gradient="true" data-color-picker data-new-gradient-stop="${index}" data-color="${stop.color}" style="left:${stop.position}%;--handle-color:${stop.color.slice(0,7)}" aria-label="Edit colour stop ${index+1}"></button>`).join("")}</div><select class="gradient-preset-select" data-new-gradient-preset aria-label="Gradient presets"><option value="">Presets…</option><option>Sunset</option><option>Ocean</option><option>Heat</option><option>Arctic</option><option>Neon</option></select><button type="button" class="gradient-restore" data-new-gradient-restore title="Restore custom gradient" aria-label="Restore custom gradient" ${gradient_custom_memory.new?"":"disabled"}>↶</button>`;
}
function ensure_rule_gradient_stops(rule) {
	if (!Array.isArray(rule.gradient_stops) || !rule.gradient_stops.length) {
		rule.gradient_stops = [{ position: 0, color: (rule.color || "#ff5733").slice(0, 7) + "ff" }];
	}
	return rule.gradient_stops;
}
function render_gradient_editor(rule,index) {
	const stops=ensure_rule_gradient_stops(rule);
	return `<div class="gradient-editor"><div class="gradient-track" data-gradient-track="${index}" title="Click a marker to edit its colour · Double-click the bar to add a stop · Drag a marker up or down off the bar to remove it" aria-label="Colour gradient editor" style="--gradient:${gradient_css(stops)}">${stops.map((stop,stop_index)=>`<button type="button" class="gradient-handle" data-gradient-handle="${stop_index}" data-index="${index}" data-color-picker data-rule-stop="${stop_index}" data-color="${stop.color}" style="left:${stop.position}%;--handle-color:${stop.color.slice(0,7)}" aria-label="Edit colour stop ${stop_index+1}"></button>`).join("")}</div><select class="gradient-preset-select" data-gradient-preset-select="${index}" aria-label="Gradient presets"><option value="">Presets…</option><option>Sunset</option><option>Ocean</option><option>Heat</option><option>Arctic</option><option>Neon</option></select><button type="button" class="gradient-restore" data-gradient-restore="${index}" title="Restore custom gradient" aria-label="Restore custom gradient" ${gradient_custom_memory[rule.id]?"":"disabled"}>↶</button></div>`;
}
function render_rules() {
	const list = by_id("rules-list");
	list.innerHTML = state.rules.length ? state.rules.map((rule, index) => `
		<article class="rule-card">
			<div class="rule-card-top">
				<label class="toggle rule-enabled"><input type="checkbox" data-rule-field="enabled" data-index="${index}" ${rule.enabled ? "checked" : ""}><span class="sr-only">Enabled</span></label>
				<input class="rule-name-input" aria-label="Rule name" data-rule-field="name" data-index="${index}" value="${escape_html(rule.name || `Rule ${index + 1}`)}" maxlength="64">
				<span class="rule-color-chip" aria-label="Rule colour" style="--swatch:${gradient_css(rule.gradient_stops?.length ? rule.gradient_stops : [{ position: 0, color: rule.color }])}"></span>
				<span class="rule-priority">#${index + 1}</span>
				<button class="icon-button rule-move" data-move="-1" data-index="${index}" ${index === 0 ? "disabled" : ""} title="Increase priority" aria-label="Move rule up">↑</button>
				<button class="icon-button rule-move" data-move="1" data-index="${index}" ${index === state.rules.length - 1 ? "disabled" : ""} title="Decrease priority" aria-label="Move rule down">↓</button>
				<button class="icon-button rule-test-toggle" data-rule-test-toggle="${index}" title="Simulate this rule">Test</button>
				<button class="icon-button remove-rule" data-index="${index}" title="Remove rule" aria-label="Remove rule">×</button>
			</div>
			<p class="rule-summary">${escape_html(rule_summary(rule))}</p>
			<details class="rule-details" data-persist-key="rule-edit-${escape_html(rule.id || index)}"><summary><span>Edit rule</span><span class="rule-details-hint">Condition · brightness · target</span></summary>
			<div class="rule-edit-grid">
				${render_gradient_editor(rule, index)}
				<label>Metric<select data-rule-field="metric" data-index="${index}">
					<option value="cpu.usage_percent" ${rule.metric === "cpu.usage_percent" ? "selected" : ""}>CPU usage</option>
					<option value="memory.used_percent" ${rule.metric === "memory.used_percent" ? "selected" : ""}>Memory usage</option>
					<option value="cpu.temperature_celsius" ${rule.metric === "cpu.temperature_celsius" ? "selected" : ""}>CPU temperature</option>
					<option value="gpu.temperature_celsius" ${rule.metric === "gpu.temperature_celsius" ? "selected" : ""}>GPU temperature</option>
					<option value="gpu.utilization_percent" ${rule.metric === "gpu.utilization_percent" ? "selected" : ""}>GPU usage</option>
					<option value="gpu.memory_used_percent" ${rule.metric === "gpu.memory_used_percent" ? "selected" : ""}>GPU memory (%)</option>
					<option value="gpu.power_watts" ${rule.metric === "gpu.power_watts" ? "selected" : ""}>GPU power (W)</option>
					<option value="gpu.memory_used_mib" ${rule.metric === "gpu.memory_used_mib" ? "selected" : ""}>GPU memory used (MiB)</option>
					<option value="gpu.fan_speed_percent" ${rule.metric === "gpu.fan_speed_percent" ? "selected" : ""}>GPU fan speed (%)</option>
					<option value="gpu.graphics_clock_mhz" ${rule.metric === "gpu.graphics_clock_mhz" ? "selected" : ""}>GPU graphics clock (MHz)</option>
					<option value="cpu.load_average_1m" ${rule.metric === "cpu.load_average_1m" ? "selected" : ""}>CPU load average (1 min)</option>
					<option value="disk.used_percent" ${rule.metric === "disk.used_percent" ? "selected" : ""}>Disk usage (root, %)</option>
					<option value="network.receive_mib_s" ${rule.metric === "network.receive_mib_s" ? "selected" : ""}>Network receive (MiB/s)</option>
					<option value="network.transmit_mib_s" ${rule.metric === "network.transmit_mib_s" ? "selected" : ""}>Network transmit (MiB/s)</option>
				</select></label>
				<label>Condition<select data-rule-field="operator" data-index="${index}">
					<option value=">=" ${rule.operator === ">=" ? "selected" : ""}>At least</option><option value=">" ${rule.operator === ">" ? "selected" : ""}>Above</option><option value="<=" ${rule.operator === "<=" ? "selected" : ""}>At most</option><option value="<" ${rule.operator === "<" ? "selected" : ""}>Below</option><option value="==" ${rule.operator === "==" ? "selected" : ""}>Exactly</option><option value="between" ${rule.operator === "between" ? "selected" : ""}>Between</option><option value="outside" ${rule.operator === "outside" ? "selected" : ""}>Outside range</option>
				</select></label>
				<label>Threshold<input type="number" data-rule-field="threshold" data-index="${index}" value="${rule.threshold}" step="any"></label><label class="rule-range-field ${["between", "outside"].includes(rule.operator) ? "" : "hidden"}">And<input type="number" data-rule-field="threshold_max" data-index="${index}" value="${rule.threshold_max ?? 90}" step="any"></label>
				<label>Intensity mode<select data-rule-field="intensity_mode" data-index="${index}"><option value="fixed" ${rule.intensity_mode !== "dynamic" ? "selected" : ""}>Fixed brightness</option><option value="dynamic" ${rule.intensity_mode === "dynamic" ? "selected" : ""}>Dynamic brightness</option></select></label>
				<label>Gradient output<select data-rule-field="gradient_output_mode" data-index="${index}"><option value="brightness" ${rule.gradient_output_mode !== "raw" ? "selected" : ""}>Brightness setting controls output</option><option value="raw" ${rule.gradient_output_mode === "raw" ? "selected" : ""}>Gradient colours control brightness</option></select></label>
				${rule.gradient_output_mode === "raw" ? '<p class="rule-output-hint">Each gradient stop’s alpha/brightness is used directly. Your intensity mode still selects the gradient position.</p>' : ""}
				${rule.intensity_mode !== "dynamic" ? `<label>Fixed brightness (%)<input type="number" min="0" max="100" data-rule-field="fixed_intensity" data-index="${index}" value="${rule.fixed_intensity ?? 100}"></label>` : ""}
				${rule.intensity_mode === "dynamic" ? dynamic_range_editor(rule, index) : ""}
				<label>Target<select data-rule-field="target" data-index="${index}">
					<option value="device" ${(rule.target || "device") === "device" ? "selected" : ""}>All LEDs on device</option><option value="zone" ${rule.target === "zone" ? "selected" : ""}>Entire zone</option><option value="led" ${rule.target === "led" ? "selected" : ""}>One LED in a zone</option>
				</select></label>
				<label>Device<select data-rule-field="device_id" data-index="${index}"><option value="">First available</option>${state.devices.map(device => `<option value="${device.id}" ${String(rule.device_id) === String(device.id) ? "selected" : ""}>${escape_html(device.display_name || device.name)}</option>`).join("")}</select></label>
				${saved_target_fields(rule, index)}
			</div>
			<div class="rule-test-panel hidden" data-rule-test-panel="${index}">
				<div class="rule-test-heading"><strong>Simulate rule behaviour</strong><span>Test values do not change real telemetry or saved settings.</span></div>
				<div class="rule-test-controls">
					<label>${escape_html(metric_label(rule.metric))} (${escape_html(metric_limits[rule.metric]?.unit || "value")})<input type="number" step="any" data-rule-test-value="${index}" value="${rule_test_default(rule)}" min="${metric_limits[rule.metric]?.min ?? 0}" max="${metric_limits[rule.metric]?.max ?? 100}"></label>
					<button type="button" data-rule-test="${index}">Preview on LEDs</button>
					<button type="button" class="secondary" data-rule-test-stop>Stop test</button>
				</div>
				<p class="rule-test-status muted" data-rule-test-status="${index}">Choose a simulated value, then preview the rule on your lighting.</p>
			</div>
		</details>
		</article>`).join("") : '<p class="muted">No rules yet. Add a rule below to automate your lighting.</p>';
	restore_disclosures(list);
	update_rules_preview();
	list.querySelectorAll("[data-gradient-position]").forEach(input => input.addEventListener("change", async () => {
		const rule = state.rules[Number(input.dataset.index)];
		const stop = rule?.gradient_stops?.[Number(input.dataset.stopIndex)];
		if (!stop) return;
		stop.position = Math.max(0, Math.min(100, Number(input.value) || 0));
		rule.gradient_stops.sort((a, b) => a.position - b.position);
		render_rules();
		await save_rules();
	}));
	list.querySelectorAll("[data-add-gradient-stop]").forEach(button => button.addEventListener("click", async () => {
		const rule = state.rules[Number(button.dataset.index)];
		if (!rule || rule.gradient_stops.length >= 12) return;
		const ordered = [...rule.gradient_stops].sort((a, b) => a.position - b.position);
		const position = ordered.length === 1 ? 100 : Math.round((ordered[ordered.length - 1].position + (ordered[ordered.length - 2]?.position ?? 0)) / 2);
		rule.gradient_stops.push({ position, color: ordered[ordered.length - 1].color });
		render_rules();
		await save_rules();
	}));
	list.querySelectorAll("[data-remove-gradient-stop]").forEach(button => button.addEventListener("click", async () => {
		const rule = state.rules[Number(button.dataset.index)];
		if (!rule || rule.gradient_stops.length <= 1) return;
		rule.gradient_stops.splice(Number(button.dataset.stopIndex), 1);
		render_rules();
		await save_rules();
	}));
	list.querySelectorAll("[data-range-endpoint]").forEach(input => input.addEventListener("input", () => {
		const index = Number(input.dataset.index), rule = state.rules[index];
		const control = input.closest("[data-dual-range]");
		const low = control.querySelector('[data-range-endpoint="min"]');
		const high = control.querySelector('[data-range-endpoint="max"]');
		const step = Number(input.step) || 1;
		if (input.dataset.rangeEndpoint === "min" && Number(low.value) >= Number(high.value)) {
			if (Number(low.value) >= Number(high.max)) low.value = Number(high.max) - step;
			else high.value = Number(low.value) + step;
		}
		if (input.dataset.rangeEndpoint === "max" && Number(high.value) <= Number(low.value)) {
			if (Number(high.value) <= Number(low.min)) high.value = Number(low.min) + step;
			else low.value = Number(high.value) - step;
		}
		const minimum = Number(low.value), maximum = Number(high.value);
		const is_brightness = control.dataset.rangeKind === "brightness";
		const bounds = is_brightness ? { min: 0, max: 100 } : metric_limits[rule.metric];
		control.style.setProperty("--range-start", ((minimum - bounds.min) / (bounds.max - bounds.min) * 100) + "%");
		control.style.setProperty("--range-end", ((maximum - bounds.min) / (bounds.max - bounds.min) * 100) + "%");
		const card = input.closest(".rule-card");
		if (is_brightness) {
			rule.intensity_min = minimum; rule.intensity_max = maximum;
			card.querySelector('[data-rule-field="intensity_min"]').value = minimum;
			card.querySelector('[data-rule-field="intensity_max"]').value = maximum;
			card.querySelector(".range-value-label").textContent = minimum + "% – " + maximum + "%";
			const summary = card.querySelector(".rule-summary");
			if (summary) summary.textContent = rule_summary(rule);
		} else {
			rule.intensity_min_value = minimum; rule.intensity_max_value = maximum; rule.intensity_range_custom = true;
			card.querySelector('[data-rule-field="intensity_min_value"]').value = minimum;
			card.querySelector('[data-rule-field="intensity_max_value"]').value = maximum;
			const summary = card.querySelector(".rule-summary");
			if (summary) summary.textContent = rule_summary(rule);
		}
	}));
	list.querySelectorAll("[data-range-endpoint]").forEach(input => input.addEventListener("change", async () => save_rules(false)));
	list.querySelectorAll("[data-rule-field]").forEach(input => input.addEventListener("change", async () => {
		const rule = state.rules[Number(input.dataset.index)];
		const field = input.dataset.ruleField;
		rule[field] = input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) : field === "color" ? input.dataset.color : input.value;
		if (field === "zone_id" || field === "led_id") rule[field] = Number(input.value);
		if (input.type === "number" && !Number.isFinite(rule[field])) return;
		if (["intensity_min", "intensity_max"].includes(field)) {
			rule[field] = Math.max(0, Math.min(100, rule[field]));
			const range = input.closest(".brightness-map")?.querySelector("[data-dual-range]");
			if (range) {
				const low = range.querySelector('[data-range-endpoint="min"]'), high = range.querySelector('[data-range-endpoint="max"]');
				if (field === "intensity_min" && rule.intensity_min >= rule.intensity_max) {
					if (rule.intensity_min >= 100) rule.intensity_min = 99;
					else rule.intensity_max = rule.intensity_min + 1;
				}
				if (field === "intensity_max" && rule.intensity_max <= rule.intensity_min) {
					if (rule.intensity_max <= 0) rule.intensity_max = 1;
					else rule.intensity_min = rule.intensity_max - 1;
				}
				low.value = rule.intensity_min; high.value = rule.intensity_max;
				input.closest(".brightness-map").querySelector('[data-rule-field="intensity_min"]').value = rule.intensity_min;
				input.closest(".brightness-map").querySelector('[data-rule-field="intensity_max"]').value = rule.intensity_max;
				range.style.setProperty("--range-start", rule.intensity_min + "%");
				range.style.setProperty("--range-end", rule.intensity_max + "%");
				input.closest(".rule-card").querySelector(".range-value-label").textContent = rule.intensity_min + "% – " + rule.intensity_max + "%";
			}
		}
		if (["intensity_min_value", "intensity_max_value"].includes(field)) {
			rule.intensity_range_custom = true;
			const range = input.closest(".rule-intensity-range")?.querySelector("[data-dual-range]");
			if (range) {
				const slider = range.querySelector(field === "intensity_min_value" ? '[data-range-endpoint="min"]' : '[data-range-endpoint="max"]');
				if (slider) slider.value = input.value;
				const low = range.querySelector('[data-range-endpoint="min"]'), high = range.querySelector('[data-range-endpoint="max"]');
				range.style.setProperty("--range-start", ((Number(low.value) - Number(low.min)) / (Number(low.max) - Number(low.min)) * 100) + "%");
				range.style.setProperty("--range-end", ((Number(high.value) - Number(high.min)) / (Number(high.max) - Number(high.min)) * 100) + "%");
			}
		}
		if (field === "led_ids") { const group = input.closest(".rule-led-options"); rule.led_ids = [...group.querySelectorAll("input:checked")].map(item => Number(item.value)); rule.led_id = rule.led_ids[0] ?? null; }
		if (field === "new_led_ids") return;
		if (field === "device_id" && input.value === "") rule.device_id = null;
		if (field === "device_id") {
			rule.zone_id = 0;
			const device = rule_device(rule.device_id);
			if (rule.target === "led") { rule.led_ids = zone_led_indices(device, 0).slice(0, 1); rule.led_id = rule.led_ids[0] ?? null; }
		}
		if (field === "zone_id" && rule.target === "led") {
			const device = rule_device(rule.device_id);
			rule.led_ids = zone_led_indices(device, rule.zone_id).slice(0, 1);
			rule.led_id = rule.led_ids[0] ?? null;
		}
		if (field === "target" && rule.target !== "device") {
			const device = rule_device(rule.device_id);
			if (rule.zone_id === null || rule.zone_id === undefined || !Number.isInteger(Number(rule.zone_id))) rule.zone_id = rule.target === "led" ? zone_for_led(device, rule.led_id) : 0;
			if (rule.zone_id < 0) rule.zone_id = 0;
			if (rule.target === "led") {
				const selected_leds = Array.isArray(rule.led_ids) ? rule.led_ids : (Number.isInteger(rule.led_id) ? [rule.led_id] : []);
				if (!selected_leds.length || !selected_leds.every(id => zone_led_indices(device, rule.zone_id).includes(Number(id)))) {
					rule.led_ids = zone_led_indices(device, rule.zone_id).slice(0, 1);
					rule.led_id = rule.led_ids[0] ?? null;
				}
			}
		}
		if (field === "metric") {
			const limits = metric_limits[rule.metric];
			for (const key of ["threshold", "threshold_max"]) {
				if (rule[key] !== undefined) rule[key] = Math.max(limits.min, Math.min(limits.max, Number(rule[key])));
			}
		}
		if (["metric", "operator", "threshold", "threshold_max"].includes(field)) {
			const range = metric_range(rule.metric, rule.operator, rule.threshold, rule.threshold_max);
			rule.intensity_min_value = range.minimum;
			rule.intensity_max_value = range.maximum;
			rule.intensity_range_custom = false;
		}
		if (["target", "device_id", "zone_id", "intensity_mode", "gradient_output_mode", "metric"].includes(field)) render_rules();
		else if (field === "led_ids") input.closest(".rule-card").querySelector(".rule-summary").textContent = rule_summary(rule);
		else {
			const card = input.closest(".rule-card");
			card.querySelector(".rule-summary").textContent = rule_summary(rule);
		}
		if (field !== "color") await save_rules();
	}));
	list.querySelectorAll(".use-condition-range").forEach(button => button.addEventListener("click", async () => {
		const rule = state.rules[Number(button.dataset.index)];
		const range = metric_range(rule.metric, rule.operator, rule.threshold, rule.threshold_max);
		rule.intensity_min_value = range.minimum;
		rule.intensity_max_value = range.maximum;
		rule.intensity_range_custom = false;
		render_rules();
		await save_rules();
	}));
	list.querySelectorAll(".remove-rule").forEach(button => button.addEventListener("click", async () => {
		state.rules.splice(Number(button.dataset.index), 1);
		state.rules.forEach((rule, index) => rule.priority = state.rules.length - index);
		render_rules(); await save_rules();
	}));
	list.querySelectorAll(".rule-move").forEach(button => button.addEventListener("click", async () => {
		const index = Number(button.dataset.index), next = index + Number(button.dataset.move);
		if (next < 0 || next >= state.rules.length) return;
		[state.rules[index], state.rules[next]] = [state.rules[next], state.rules[index]];
		state.rules.forEach((rule, order) => rule.priority = state.rules.length - order);
		render_rules(); await save_rules();
	}));
}
async function load_rules() {
	try {
		const result = await api("/api/automation/rules"); state.rules = result.rules;
		by_id("automation-enabled").checked = result.enabled; render_rules(); update_rules_preview();
	} catch (error) { by_id("rules-message").textContent = error.message; }
}
const disclosure_key = "haali_roshni_disclosures_v1";
const disclosure_values = (() => { try { return JSON.parse(localStorage.getItem(disclosure_key) || "{}"); } catch { return {}; } })();
function restore_disclosures(root = document) {
	root.querySelectorAll("details[data-persist-key]").forEach(details => {
		const key = details.dataset.persistKey;
		if (Object.prototype.hasOwnProperty.call(disclosure_values, key)) details.open = disclosure_values[key] === true;
		details.addEventListener("toggle", () => {
			disclosure_values[key] = details.open;
			localStorage.setItem(disclosure_key, JSON.stringify(disclosure_values));
		});
	});
}
restore_disclosures();
const dashboard_layout_key = "haali_roshni_dashboard_columns_v3";
const dashboard_order_key = "haali_roshni_dashboard_order_v1";
const dashboard = by_id("dashboard");
const dashboard_section_ids = ["section-system", "section-sensors", "section-global-lighting", "section-devices", "section-automation"];
let dashboard_dragged_section = null;
function dashboard_sections() {
	return [...dashboard.querySelectorAll(".global-section")];
}
function save_dashboard_order() {
	const layout = [...dashboard.querySelectorAll(".dashboard-column")].map(column => [...column.querySelectorAll(":scope > .global-section")].map(section => section.dataset.persistKey));
	try { localStorage.setItem(dashboard_order_key, JSON.stringify(layout)); } catch {}
}
function attach_dashboard_drag(section) {
	if (section.dataset.dragReady === "true") return;
	section.dataset.dragReady = "true";
	section.draggable = false;
	section.addEventListener("dragstart", event => {
		if (!event.target.closest(".section-drag-handle")) { event.preventDefault(); return; }
		dashboard_dragged_section = section;
		section.classList.add("dragging");
		event.dataTransfer.effectAllowed = "move";
		event.dataTransfer.setData("text/plain", section.dataset.persistKey);
	});
	section.addEventListener("dragend", () => {
		section.classList.remove("dragging");
		dashboard.querySelectorAll(".drop-before, .drop-after").forEach(item => item.classList.remove("drop-before", "drop-after"));
		dashboard_dragged_section = null;
		save_dashboard_order();
	});
	section.addEventListener("dragover", event => {
		if (!dashboard_dragged_section || dashboard_dragged_section === section) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		const rect = section.getBoundingClientRect();
		const after = event.clientY > rect.top + rect.height / 2;
		section.classList.toggle("drop-before", !after);
		section.classList.toggle("drop-after", after);
	});
	section.addEventListener("dragleave", event => {
		if (!section.contains(event.relatedTarget)) section.classList.remove("drop-before", "drop-after");
	});
	section.addEventListener("drop", event => {
		if (!dashboard_dragged_section || dashboard_dragged_section === section) return;
		event.preventDefault();
		const after = section.classList.contains("drop-after");
		section.classList.remove("drop-before", "drop-after");
		section.parentElement.insertBefore(dashboard_dragged_section, after ? section.nextElementSibling : section);
		save_dashboard_order();
	});
	const summary = section.querySelector(":scope > summary");
	if (summary && !summary.querySelector(".section-drag-handle")) {
		const handle = document.createElement("span");
		handle.className = "section-drag-handle";
		handle.draggable = true;
		handle.textContent = "⠿";
		handle.title = "Drag to move section";
		handle.setAttribute("role", "button");
		handle.setAttribute("tabindex", "0");
		handle.setAttribute("aria-label", "Reorder section");
		handle.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
		handle.addEventListener("keydown", event => {
			if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
			event.preventDefault();
			const sibling = event.key === "ArrowUp" ? section.previousElementSibling : section.nextElementSibling;
			if (!sibling?.classList.contains("global-section")) return;
			section.parentElement.insertBefore(section, event.key === "ArrowUp" ? sibling : sibling.nextElementSibling);
			save_dashboard_order();
			handle.focus();
		});
		summary.insertBefore(handle, summary.querySelector(".section-chevron"));
	}
}
function arrange_dashboard_columns(count, saved_layout = null) {
	const sections = dashboard_sections();
	const columns = Array.from({ length: count }, () => {
		const column = document.createElement("div");
		column.className = "dashboard-column";
		column.addEventListener("dragover", event => { if (dashboard_dragged_section) event.preventDefault(); });
		column.addEventListener("drop", event => {
			if (!dashboard_dragged_section || event.target.closest(".global-section")) return;
			event.preventDefault();
			column.append(dashboard_dragged_section);
			save_dashboard_order();
		});
		return column;
	});
	if (saved_layout) {
		const by_key = new Map(sections.map(section => [section.dataset.persistKey, section]));
		const placed = new Set();
		saved_layout.forEach((keys, index) => {
			if (!columns[index]) return;
			keys.forEach(key => {
				const section = by_key.get(key);
				if (section && !placed.has(section)) { columns[index].append(section); placed.add(section); }
			});
		});
		sections.forEach(section => { if (!placed.has(section)) columns[columns.reduce((best, column, index) => column.children.length < columns[best].children.length ? index : best, 0)].append(section); });
	} else {
		sections.forEach((section, index) => columns[index % count].append(section));
	}
	dashboard.replaceChildren(...columns);
	columns.forEach(column => column.querySelectorAll(".global-section").forEach(attach_dashboard_drag));
	dashboard.dataset.columns = String(count);
	dashboard.style.setProperty("--dashboard-columns", count);
	save_dashboard_order();
}
function set_dashboard_columns(value) {
	const columns = Math.max(1, Math.min(3, Number(value) || 1));
	document.querySelectorAll("[data-dashboard-columns]").forEach(button => button.setAttribute("aria-pressed", String(Number(button.dataset.dashboardColumns) === columns)));
	arrange_dashboard_columns(columns);
	try { localStorage.setItem(dashboard_layout_key, String(columns)); } catch {}
}
let saved_dashboard_columns = 3;
let saved_dashboard_order = null;
try {
	saved_dashboard_columns = Number(localStorage.getItem(dashboard_layout_key)) || 3;
	saved_dashboard_order = JSON.parse(localStorage.getItem(dashboard_order_key) || "null");
} catch {}
arrange_dashboard_columns(Math.max(1, Math.min(3, saved_dashboard_columns)), saved_dashboard_order);
document.querySelectorAll("[data-dashboard-columns]").forEach(button => button.addEventListener("click", () => set_dashboard_columns(button.dataset.dashboardColumns)));

by_id("login-form").addEventListener("submit", async event => {
	event.preventDefault(); state.token = by_id("access-token").value.trim();
	try {
		await api("/api/metrics"); localStorage.setItem("haali_roshni_token", state.token);
		show_login(false); set_status(true); await Promise.all([refresh_metrics(), refresh_devices(), load_rules(), load_intensity()]);
		refresh_create_target_fields();
	} catch (error) { show_login(true, error.message); }
});
let intensity_timer = null;
let intensity_save_running = false;
let pending_intensity = null;
async function save_intensity(value) {
	pending_intensity = value;
	if (intensity_save_running) return;
	intensity_save_running = true;
	try {
		while (pending_intensity !== null) {
			const next_value = pending_intensity;
			pending_intensity = null;
			try {
				const result = await api("/api/settings/intensity", {
					method: "PUT",
					body: JSON.stringify({ intensity: next_value })
				});
				state.intensity = result.intensity;
				const cycle = result.lighting_status?.last_cycle;
				by_id("intensity-status").textContent = !result.automation_enabled
					? "Saved · automation is disabled"
					: cycle?.winner
						? `Applied · ${result.intensity}%`
						: "Saved · no rule currently matches; fallback is unchanged";
			} catch (error) {
				by_id("intensity-status").textContent = `Could not apply: ${error.message}`;
			}
		}
	} finally {
		intensity_save_running = false;
	}
}
by_id("global-intensity").addEventListener("input", () => {
	update_intensity_label();
	if (intensity_timer) clearTimeout(intensity_timer);
	intensity_timer = setTimeout(() => {
		intensity_timer = null;
		save_intensity(Number(by_id("global-intensity").value));
	}, 180);
});
by_id("global-intensity").addEventListener("change", () => {
	if (intensity_timer) clearTimeout(intensity_timer);
	intensity_timer = null;
	save_intensity(Number(by_id("global-intensity").value));
});
document.querySelectorAll("[data-intensity-preset]").forEach(button => button.addEventListener("click", () => {
	const value = Number(button.dataset.intensityPreset);
	by_id("global-intensity").value = value;
	update_intensity_label();
	if (intensity_timer) clearTimeout(intensity_timer);
	intensity_timer = null;
	save_intensity(value);
}));
by_id("refresh-devices").addEventListener("click", event => {
	event.stopPropagation();
	refresh_devices();
});
by_id("automation-enabled").addEventListener("click", event => event.stopPropagation());
by_id("new-gradient-stops").addEventListener("change", event => {
	const index = Number(event.target.dataset.newGradientPosition);
	if (!Number.isInteger(index) || !new_rule_gradient_stops[index]) return;
	new_rule_gradient_stops[index].position = Math.max(0, Math.min(100, Number(event.target.value) || 0));
	new_rule_gradient_stops.sort((a, b) => a.position - b.position);
	render_new_gradient_editor();
});
by_id("new-gradient-stops").addEventListener("click", event => {
	const button = event.target.closest("[data-remove-new-gradient-stop]");
	if (!button || new_rule_gradient_stops.length <= 1) return;
	new_rule_gradient_stops.splice(Number(button.dataset.removeNewGradientStop), 1);
	render_new_gradient_editor();
});
render_new_gradient_editor();
by_id("add-rule").addEventListener("click", async () => {
	const target = by_id("rule-target").value;
	state.rules.push({
		id: create_id(), name: by_id("rule-name").value.trim() || `Rule ${state.rules.length + 1}`,
		enabled: true, metric: by_id("rule-metric").value, operator: by_id("rule-operator").value,
		threshold: Number(by_id("rule-threshold").value), threshold_max: Number(by_id("rule-threshold-max").value), color: new_rule_gradient_stops[0].color, gradient_stops: new_rule_gradient_stops.map(stop => ({ ...stop })),
		intensity_mode: by_id("rule-intensity-mode").value,
		intensity_min_value: Number(by_id("rule-intensity-min-value").value),
		intensity_max_value: Number(by_id("rule-intensity-max-value").value),
		intensity_range_custom: false,
		intensity_min: Number(by_id("rule-intensity-min").value),
		intensity_max: Number(by_id("rule-intensity-max").value),
		fixed_intensity: Number(by_id("rule-fixed-intensity").value),
		target, device_id: by_id("rule-device").value === "" ? null : Number(by_id("rule-device").value),
		zone_id: Math.max(0, Number(by_id("rule-zone").value || 0)),
		led_ids: [...by_id("rule-led-options").querySelectorAll("input:checked")].map(input => Number(input.value)), led_id: Number(by_id("rule-led-options").querySelector("input:checked")?.value ?? -1), priority: 100 - state.rules.length
	});
	render_rules(); await save_rules();
	new_rule_gradient_stops = [{ position: 0, color: "#ff5733ff" }]; render_new_gradient_editor();
});
by_id("save-rules").addEventListener("click", () => save_rules());
by_id("automation-enabled").addEventListener("change", async event => {
	update_rules_preview();
	try { await api("/api/automation/enabled", { method: "POST", body: JSON.stringify({ enabled: event.target.checked }) }); by_id("rules-message").textContent = event.target.checked ? "Automation enabled." : "Automation paused."; }
	catch (error) { event.target.checked = !event.target.checked; update_rules_preview(); by_id("rules-message").textContent = error.message; }
});
function update_create_metric_limits() {
	const metric = by_id("rule-metric").value;
	const limits = metric_limits[metric];
	for (const id of ["rule-threshold", "rule-threshold-max", "rule-intensity-min-value", "rule-intensity-max-value"]) {
		const input = by_id(id);
		apply_metric_limits(input, metric);
		if (Number(input.value) < limits.min) input.value = limits.min;
		if (Number(input.value) > limits.max) input.value = limits.max;
	}
	const threshold = by_id("rule-threshold");
	if (["between", "outside"].includes(by_id("rule-operator").value)) {
		const max_input = by_id("rule-threshold-max");
		max_input.min = Math.max(limits.min, Number(threshold.value) + limits.step);
		if (Number(max_input.value) <= Number(threshold.value)) max_input.value = Math.min(limits.max, Number(threshold.value) + limits.step);
	}
	const range = metric_range(metric, by_id("rule-operator").value, Number(threshold.value), Number(by_id("rule-threshold-max").value));
	by_id("rule-intensity-min-value").value = range.minimum;
	by_id("rule-intensity-max-value").value = range.maximum;
}
by_id("rule-operator").addEventListener("change", () => {
	by_id("rule-range-field").classList.toggle("hidden", !["between", "outside"].includes(by_id("rule-operator").value));
	update_create_metric_limits();
});
by_id("rule-metric").addEventListener("change", update_create_metric_limits);
by_id("rule-threshold").addEventListener("change", update_create_metric_limits);
by_id("rule-threshold-max").addEventListener("change", update_create_metric_limits);
update_create_metric_limits();
by_id("rule-intensity-mode").addEventListener("change", () => {
	const dynamic = by_id("rule-intensity-mode").value === "dynamic";
	by_id("rule-dynamic-fields").classList.toggle("hidden", !dynamic);
	by_id("rule-fixed-field").classList.toggle("hidden", dynamic);
});
by_id("rules-list").addEventListener("change", event => {
	if (event.target.dataset.ruleField === "operator") {
		const card = event.target.closest(".rule-card");
		card?.querySelector(".rule-range-field")?.classList.toggle("hidden", !["between", "outside"].includes(event.target.value));
	}
	if (event.target.matches("[data-gradient-position]")) {
		const rule = state.rules[Number(event.target.dataset.index)];
		const stop = rule?.gradient_stops?.[Number(event.target.dataset.stopIndex)];
		if (!stop) return;
		remember_gradient_custom(rule);
		stop.position = Math.max(0, Math.min(100, Number(event.target.value) || 0));
		rule.gradient_stops.sort((left, right) => left.position - right.position);
		render_rules(); save_rules(false);
	}
});
function remember_gradient_custom(rule,key=rule.id) { gradient_custom_memory[key] = rule.gradient_stops.map(stop => ({...stop})); localStorage.setItem(gradient_memory_key,JSON.stringify(gradient_custom_memory)); }
function gradient_color_at(stops,position) {
	const ordered=[...stops].sort((left,right)=>left.position-right.position);
	if(position<=ordered[0].position)return ordered[0].color;
	if(position>=ordered.at(-1).position)return ordered.at(-1).color;
	const upper_index=ordered.findIndex(stop=>stop.position>=position),lower=ordered[upper_index-1],upper=ordered[upper_index],ratio=(position-lower.position)/(upper.position-lower.position);
	return "#"+[0,2,4].map(offset=>Math.round(parseInt(lower.color.slice(offset+1,offset+3),16)+(parseInt(upper.color.slice(offset+1,offset+3),16)-parseInt(lower.color.slice(offset+1,offset+3),16))*ratio).toString(16).padStart(2,"0")).join("")+"ff";
}
const gradient_palettes={"Sunset":[["#3420a8",0],["#ef4770",48],["#ffb347",100]],"Ocean":[["#062c70",0],["#00a6c7",52],["#8df3d0",100]],"Heat":[["#20c878",0],["#ffe04b",50],["#f04438",100]],"Arctic":[["#173b9c",0],["#35c8ea",55],["#e7fbff",100]],"Neon":[["#7c3aed",0],["#ec4899",50],["#facc15",100]]};
function gradient_target(index) {
	if (index === "new") return { stops: new_rule_gradient_stops };
	const rule = state.rules[Number(index)];
	return rule ? { rule, stops: ensure_rule_gradient_stops(rule) } : {};
}
document.addEventListener("change",event=>{
	const select=event.target.closest("[data-gradient-preset-select],[data-new-gradient-preset]"); if(!select||!select.value)return;
	const index=select.hasAttribute("data-new-gradient-preset")?"new":select.dataset.gradientPresetSelect,target=gradient_target(index);if(!target.stops)return;
	if(index==="new"){gradient_custom_memory.new=new_rule_gradient_stops.map(stop=>({...stop}));}else remember_gradient_custom(target.rule);
	const palette=gradient_palettes[select.value];if(!palette)return;
	if(index==="new"){new_rule_gradient_stops=palette.map(([color,position])=>({color:color+"ff",position}));render_new_gradient_editor();}else{target.rule.gradient_stops=palette.map(([color,position])=>({color:color+"ff",position}));render_rules();save_rules(false);}
	localStorage.setItem(gradient_memory_key,JSON.stringify(gradient_custom_memory));
});
document.addEventListener("click", async event => {
	const toggle = event.target.closest("[data-rule-test-toggle]");
	if (toggle) {
		const index = Number(toggle.dataset.ruleTestToggle);
		const card = toggle.closest(".rule-card");
		const details = card?.querySelector(".rule-details");
		const panel = card?.querySelector("[data-rule-test-panel]");
		if (details) details.open = true;
		panel?.classList.toggle("hidden");
		return;
	}
	const test = event.target.closest("[data-rule-test]");
	if (test) {
		const index = Number(test.dataset.ruleTest);
		const rule = state.rules[index];
		const input = by_id("rules-list").querySelector(`[data-rule-test-value="${index}"]`);
		const status = by_id("rules-list").querySelector(`[data-rule-test-status="${index}"]`);
		if (!rule || !input || !status) return;
		test.disabled = true;
		status.textContent = "Applying simulated value…";
		try {
			const result = await api("/api/automation/test", { method: "POST", body: JSON.stringify({ rule_id: rule.id, metric_value: Number(input.value) }) });
			if (!result.matched) status.textContent = "This value does not match the rule. No test colour was applied.";
			else if (!result.wins && result.winner) status.textContent = `Matched and previewed ${result.color} at ${result.intensity}% on ${result.device}. ${result.winner} has higher priority in normal automation.`;
			else if (!result.wins) status.textContent = `Matched and previewed ${result.color} at ${result.intensity}% on ${result.device}. This rule is disabled, so normal automation will not select it.`;
			else status.textContent = `Matched — previewing ${result.color} at ${result.intensity}% output brightness on ${result.device}. Normal automation is paused until you stop the test.`;
		} catch (error) { status.textContent = "Test failed: " + error.message; }
		finally { test.disabled = false; }
		return;
	}
	if (event.target.closest("[data-rule-test-stop]")) {
		const button = event.target.closest("[data-rule-test-stop]");
		button.disabled = true;
		const status = button.closest(".rule-test-panel")?.querySelector(".rule-test-status");
		try {
			await api("/api/automation/test/stop", { method: "POST", body: "{}" });
			if (status) status.textContent = "Test stopped. Normal automation or fallback lighting has been restored.";
		} catch (error) { if (status) status.textContent = "Could not stop test: " + error.message; }
		finally { button.disabled = false; }
		return;
	}
});
document.addEventListener("click",event=>{
	const restore=event.target.closest("[data-gradient-restore],[data-new-gradient-restore]");if(restore){const index=restore.hasAttribute("data-new-gradient-restore")?"new":restore.dataset.gradientRestore,saved=gradient_custom_memory[index==="new"?"new":state.rules[Number(index)]?.id];if(!saved)return;if(index==="new"){new_rule_gradient_stops=saved.map(stop=>({...stop}));render_new_gradient_editor();}else{state.rules[Number(index)].gradient_stops=saved.map(stop=>({...stop}));render_rules();save_rules(false);}return;}
});
let active_gradient_drag=null;
document.addEventListener("pointerdown",event=>{const handle=event.target.closest(".gradient-handle");if(!handle)return;active_gradient_drag={index:handle.dataset.newGradient?"new":handle.dataset.index,stop_index:Number(handle.dataset.gradientHandle),pointer_id:event.pointerId,track:handle.parentElement,handle,start_x:event.clientX,start_y:event.clientY,moved:false};handle.setPointerCapture(event.pointerId);});
document.addEventListener("pointermove",event=>{const drag=active_gradient_drag;if(!drag||event.pointerId!==drag.pointer_id)return;if(Math.abs(event.clientX-drag.start_x)>3||Math.abs(event.clientY-drag.start_y)>3)drag.moved=true;const target=gradient_target(drag.index),stop=target.stops?.[drag.stop_index];if(!stop)return;const rect=drag.track.getBoundingClientRect();
	const outside = event.clientY < rect.top - 12 || event.clientY > rect.bottom + 12 || event.clientX < rect.left - 20 || event.clientX > rect.right + 20;
	drag.handle.classList.toggle("removing", outside && target.stops.length > 1);
	stop.position=Math.round(Math.max(0,Math.min(100,(event.clientX-rect.left)/rect.width*100)));
	const handle=drag.track.querySelector(`[data-gradient-handle="${drag.stop_index}"]`);
	if(handle)handle.style.left=stop.position+"%";
	drag.track.style.setProperty("--gradient",gradient_css(target.stops));});
document.addEventListener("pointerup",event=>{
	const drag=active_gradient_drag;
	if(!drag||event.pointerId!==drag.pointer_id)return;
	active_gradient_drag=null;
	const target=gradient_target(drag.index);
	if(!target.stops)return;
	const rect=drag.track.getBoundingClientRect();
	const outside=event.clientX<rect.left-20||event.clientX>rect.right+20||event.clientY<rect.top-12||event.clientY>rect.bottom+12;
	if(!drag.moved&&!outside) {
		drag.handle.dataset.dragged="true";
		open_color_studio(drag.handle);
		return;
	}
	drag.handle.dataset.dragged="true";
	if(outside&&target.stops.length>1)target.stops.splice(drag.stop_index,1);
	target.stops.sort((left,right)=>left.position-right.position);
	if(drag.index==="new") {
		gradient_custom_memory.new=target.stops.map(stop=>({...stop}));
		localStorage.setItem(gradient_memory_key,JSON.stringify(gradient_custom_memory));
		render_new_gradient_editor();
	} else {
		remember_gradient_custom(target.rule);
		render_rules();
		save_rules(false);
	}
});
document.addEventListener("dblclick",event=>{const track=event.target.closest("[data-gradient-track]");if(!track)return;event.preventDefault();event.stopPropagation();const index=track.dataset.gradientTrack,target=gradient_target(index);if(!target.stops||target.stops.length>=12)return;const rect=track.getBoundingClientRect(),position=Math.round(Math.max(0,Math.min(100,(event.clientX-rect.left)/rect.width*100)));if(index==="new"){gradient_custom_memory.new=target.stops.map(stop=>({...stop}));new_rule_gradient_stops.push({position,color:gradient_color_at(target.stops,position)});new_rule_gradient_stops.sort((left,right)=>left.position-right.position);localStorage.setItem(gradient_memory_key,JSON.stringify(gradient_custom_memory));render_new_gradient_editor();}else{remember_gradient_custom(target.rule);target.stops.push({position,color:gradient_color_at(target.stops,position)});target.stops.sort((left,right)=>left.position-right.position);render_rules();save_rules(false);}});
const rule_presets = {
	cpu: { name: "High CPU load", metric: "cpu.usage_percent", operator: ">=", threshold: 85, color: "#ff9b42" },
	gpu: { name: "GPU temperature warning", metric: "gpu.temperature_celsius", operator: ">=", threshold: 75, color: "#ff5733" },
	memory: { name: "High memory usage", metric: "memory.used_percent", operator: ">=", threshold: 85, color: "#c084fc" }
};
document.querySelectorAll(".rule-preset").forEach(button => button.addEventListener("click", async () => {
	const preset = rule_presets[button.dataset.preset];
	if (!preset) return;
	state.rules.push({ id: create_id(), ...preset, enabled: true, target: "device", device_id: null, priority: 100 - state.rules.length });
	render_rules();
	await save_rules();
}));
by_id("rule-target").addEventListener("change", refresh_create_target_fields);
by_id("rule-device").addEventListener("change", refresh_create_target_fields);
by_id("rule-zone").addEventListener("change", refresh_create_target_fields);
async function initialize() {
	try {
		const auth = await api("/api/auth/status");
		if (auth.required && !state.token) { show_login(true); set_status(false, "Authentication required"); return; }
		await api("/api/metrics"); show_login(false); set_status(true);
		await Promise.all([refresh_metrics(), refresh_devices(), load_rules(), load_intensity()]);
		refresh_create_target_fields();
		setInterval(refresh_metrics, 3000); setInterval(refresh_devices, 30000);
	} catch (error) {
		if (error.message.includes("Authentication")) show_login(true);
		else set_status(false, error.message);
	}
}
initialize();