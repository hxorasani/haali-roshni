function rgba_to_rgb(color) {
	const value = String(color || "").replace(/^#/, "");
	const alpha = value.length === 8 ? parseInt(value.slice(6, 8), 16) / 255 : 1;
	return "#" + [0, 2, 4].map(index => Math.round(parseInt(value.slice(index, index + 2), 16) * alpha).toString(16).padStart(2, "0")).join("");
}

const METRIC_LIMITS = {
	"cpu.usage_percent": { min: 0, max: 100 }, "memory.used_percent": { min: 0, max: 100 },
	"cpu.temperature_celsius": { min: -20, max: 150 }, "gpu.temperature_celsius": { min: -20, max: 150 },
	"gpu.utilization_percent": { min: 0, max: 100 }, "gpu.memory_used_percent": { min: 0, max: 100 },
	"gpu.power_watts": { min: 0, max: 1000 }, "gpu.memory_used_mib": { min: 0, max: 100000 },
	"gpu.fan_speed_percent": { min: 0, max: 100 }, "gpu.graphics_clock_mhz": { min: 0, max: 10000 },
	"cpu.load_average_1m": { min: 0, max: 1024 }, "disk.used_percent": { min: 0, max: 100 },
	"network.receive_mib_s": { min: 0, max: 100000 }, "network.transmit_mib_s": { min: 0, max: 100000 }
};
const METRICS = Object.keys(METRIC_LIMITS);
const OPERATORS = [">", ">=", "<", "<=", "==", "between", "outside"];
const TARGETS = ["device", "zone", "led"];

export class RuleEngine {
	constructor({ metrics_provider, lighting_provider, interval_ms = 5000, logger = console }) {
		this.metrics_provider = metrics_provider;
		this.lighting_provider = lighting_provider;
		this.interval_ms = interval_ms;
		this.logger = logger;
		this.rules = [];
		this.timer = null;
		this.running = false;
		this.test_active = false;
		this.test_timeout = null;
		this.last_applied = null;
		this.fallback_color = "#a78bfaFF";
		this.fallback_intensity = 100;
		this.automation_intensity = 100;
		this.active_application = null;
		this.active_applications = new Map();
		this.last_applied_by_device = new Map();
		this.fallback_devices = new Map();
		this.last_cycle = { status: "not-run", at: null, stage: "startup", devices: [], error: null };
		this.rerun_requested = false;
		this.cycle_promise = null;
	}

	set_rules(rules) {
		if (!Array.isArray(rules) || rules.length > 32) throw new Error("Rules must be an array containing at most 32 rules.");
		this.rules = rules.map((rule, index) => {
			const metric = METRICS.includes(rule.metric) ? rule.metric : null;
			const operator = OPERATORS.includes(rule.operator) ? rule.operator : null;
			const threshold = Number(rule.threshold);
			const threshold_max = Number(rule.threshold_max);
			const metric_limits = METRIC_LIMITS[metric] || { min: 0, max: 100 };
			const in_metric_range = value => Number.isFinite(value) && value >= metric_limits.min && value <= metric_limits.max;
			const color = /^#?[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(rule.color || "") ? rule.color.replace(/^#/, "") : null;
			const raw_stops = Array.isArray(rule.gradient_stops) ? rule.gradient_stops : [];
			if (raw_stops.length > 12) throw new Error(`Rule ${index + 1} can have at most 12 colour stops.`);
			const gradient_stops = raw_stops.map(stop => {
				const stop_color = String(stop?.color || "").replace(/^#/, "");
				const position = Number(stop?.position);
				if (!/^([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.test(stop_color) || !Number.isFinite(position) || position < 0 || position > 100) {
					throw new Error(`Rule ${index + 1} has an invalid gradient stop.`);
				}
				return { position, color: `#${stop_color.toLowerCase().padEnd(8, "f")}` };
			}).sort((a, b) => a.position - b.position);
			if (!gradient_stops.length && color) gradient_stops.push({ position: 0, color: `#${color.length === 6 ? color + "ff" : color}` });
			if (!gradient_stops.length) throw new Error(`Rule ${index + 1} needs at least one colour.`);
			const target = TARGETS.includes(rule.target) ? rule.target : "device";
			const device_id = rule.device_id === null || rule.device_id === undefined || rule.device_id === "" ? null : Number(rule.device_id);
			const zone_id = rule.zone_id === null || rule.zone_id === undefined || rule.zone_id === "" ? null : Number(rule.zone_id);
			const led_id = rule.led_id === null || rule.led_id === undefined || rule.led_id === "" ? null : Number(rule.led_id);
			const led_ids = Array.isArray(rule.led_ids) ? [...new Set(rule.led_ids.map(Number).filter(Number.isInteger))] : (led_id === null ? [] : [led_id]);
			const intensity_mode = rule.intensity_mode === "dynamic" ? "dynamic" : "fixed";
			let default_min = ["<", "<="].includes(operator) ? metric_limits.min : threshold;
			let default_max = ["between", "outside"].includes(operator) && threshold_max > threshold
				? threshold_max
				: ["<", "<="].includes(operator) ? threshold : metric_limits.max;
			if (default_max <= default_min) default_min = metric_limits.min, default_max = metric_limits.max;
			const intensity_range_custom = rule.intensity_range_custom === true;
			const requested_intensity_min = Number(rule.intensity_min_value ?? default_min);
			const requested_intensity_max = Number(rule.intensity_max_value ?? default_max);
			let intensity_min_value = intensity_range_custom && Number.isFinite(requested_intensity_min)
				? Math.max(metric_limits.min, Math.min(metric_limits.max, requested_intensity_min)) : default_min;
			let intensity_max_value = intensity_range_custom && Number.isFinite(requested_intensity_max)
				? Math.max(metric_limits.min, Math.min(metric_limits.max, requested_intensity_max)) : default_max;
			if (intensity_max_value <= intensity_min_value) {
				intensity_min_value = default_min;
				intensity_max_value = default_max;
			}
			const intensity_min = Number(rule.intensity_min ?? 10);
			const intensity_max = Number(rule.intensity_max ?? 100);
			const fixed_intensity = Number(rule.fixed_intensity ?? 100);
			const priority = Number.isFinite(Number(rule.priority)) ? Math.max(0, Math.min(1000, Number(rule.priority))) : index;
			if (!metric || !operator || !in_metric_range(threshold) || !color || (["between", "outside"].includes(operator) && (!in_metric_range(threshold_max) || threshold_max <= threshold)) || intensity_max_value <= intensity_min_value || !Number.isFinite(intensity_min) || !Number.isFinite(intensity_max) || intensity_min < 0 || intensity_min > 100 || intensity_max < 0 || intensity_max > 100 || intensity_max < intensity_min || !Number.isFinite(fixed_intensity) || fixed_intensity < 0 || fixed_intensity > 100) throw new Error(`Rule ${index + 1} has an invalid metric, condition, threshold, range, or colour.`);
			if ((target === "zone" && (!Number.isInteger(zone_id) || zone_id < 0)) || (target === "led" && (!led_ids.length || led_ids.some(id => id < 0)))) throw new Error(`Rule ${index + 1} needs a valid ${target} index.`);
			if (device_id !== null && (!Number.isInteger(device_id) || device_id < 0)) throw new Error(`Rule ${index + 1} has an invalid device.`);
			return {
				id: String(rule.id || index + 1).slice(0, 48),
				name: String(rule.name || `Rule ${index + 1}`).trim().slice(0, 64) || `Rule ${index + 1}`,
				enabled: rule.enabled !== false,
				metric, operator, threshold, threshold_max: Number.isFinite(threshold_max) ? threshold_max : null, color: gradient_stops[0]?.color || `#${color.length === 6 ? color + "ff" : color}`, gradient_stops,
				priority, target, device_id, zone_id, led_id: led_ids[0] ?? led_id, led_ids, intensity_mode, gradient_output_mode: rule.gradient_output_mode === "raw" ? "raw" : "brightness", intensity_min_value, intensity_max_value, intensity_range_custom, intensity_min, intensity_max, fixed_intensity
			};
		});
	}

	get_rules() { return this.rules.map(rule => ({ ...rule, gradient_stops: rule.gradient_stops.map(stop => ({ ...stop })) })); }

	color_at_intensity(stops, intensity) {
		const ordered = [...(stops || [])].sort((a, b) => a.position - b.position);
		if (!ordered.length) return "#ffffff";
		if (ordered.length === 1 || intensity <= ordered[0].position) return ordered[0].color;
		if (intensity >= ordered[ordered.length - 1].position) return ordered[ordered.length - 1].color;
		const upper_index = ordered.findIndex(stop => stop.position >= intensity);
		const lower = ordered[upper_index - 1], upper = ordered[upper_index];
		const ratio = (intensity - lower.position) / (upper.position - lower.position);
		const lower_rgba = [1, 3, 5, 7].map(index => parseInt(lower.color.slice(index, index + 2), 16));
		const upper_rgba = [1, 3, 5, 7].map(index => parseInt(upper.color.slice(index, index + 2), 16));
		return "#" + lower_rgba.map((value, index) => Math.round(value + (upper_rgba[index] - value) * ratio).toString(16).padStart(2, "0")).join("");
	}

	set_fallback_color(color) {
		if (!/^#?[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(color || "")) throw new Error("Fallback colour must be a six- or eight-digit hex colour.");
		const value = color.replace(/^#/, "").toLowerCase();
		const normalized = value.length === 6 ? value + "ff" : value;
		this.fallback_color = `#${normalized}`;
		this.fallback_intensity = Math.round(parseInt(normalized.slice(6, 8), 16) / 255 * 100);
		this.fallback_devices.clear();
		this.last_applied = null;
		this.last_applied_by_device.clear();
		this.request_rerun();
	}

	invalidate_lighting_state() {
		this.fallback_devices.clear();
		this.last_applied = null;
		this.last_applied_by_device.clear();
		this.request_rerun();
	}

	set_automation_intensity(value) {
		const intensity = Number(value);
		if (!Number.isFinite(intensity) || intensity < 0 || intensity > 100) throw new Error("Automation intensity must be between 0 and 100.");
		this.automation_intensity = intensity;
		this.request_rerun();
	}

	request_rerun() {
		if (this.cycle_promise) this.rerun_requested = true;
	}

	get_status() {
		return {
			running: this.running,
			test_active: this.test_active,
			automation_intensity: this.automation_intensity,
			fallback_color: this.fallback_color,
			fallback_intensity: this.fallback_intensity,
			last_cycle: structuredClone(this.last_cycle)
		};
	}

	async apply_fallback_to_all_devices() {
		const result = await this.lighting_provider();
		const devices = result.devices || [];
		this.active_application = null;
		this.active_applications.clear();
		this.last_applied = null;
		this.last_applied_by_device.clear();
		const applied = [];
		for (const device of devices) {
			const intensity = this.fallback_intensity;
			const output = await this.apply_fallback(device.id, { target: "device" });
			this.fallback_devices.set(device.id, `${this.fallback_color}:${this.fallback_intensity}`);
			applied.push({ device_id: device.id, device: device.name, fallback: "sent", color: this.fallback_color.slice(0, 7), intensity, output });
		}
		this.last_cycle = { status: "fallback-applied", at: new Date().toISOString(), stage: "fallback-complete", devices: applied, error: null };
		return this.get_status();
	}

	async refresh_lighting({ automation_enabled = true } = {}) {
		this.fallback_devices.clear();
		this.last_applied = null;
		this.last_applied_by_device.clear();
		if (this.test_timeout) clearTimeout(this.test_timeout);
		this.test_timeout = null;
		this.test_active = false;
		if (automation_enabled) {
			await this.tick();
			return this.get_status();
		}
		return this.apply_fallback_to_all_devices();
	}

	apply_fallback(device_id, target) {
		const intensity = this.fallback_intensity;
		return this.lighting_provider.apply(device_id, this.fallback_color.slice(0, 7), target, intensity);
	}

	resolve(metrics, device_id = undefined, default_device_id = undefined) {
		const cpu_temperature = metrics.temperatures?.find(sensor => /cpu|k10temp|coretemp|package/i.test(`${sensor.source} ${sensor.label}`))?.celsius;
		const gpu = metrics.gpus?.[0];
		const values = {
			"cpu.usage_percent": metrics.cpu?.usage_percent,
			"memory.used_percent": metrics.memory?.used_percent,
			"cpu.temperature_celsius": cpu_temperature,
			"gpu.temperature_celsius": gpu?.temperature_celsius,
			"gpu.utilization_percent": gpu?.utilization_percent,
			"gpu.memory_used_percent": gpu && gpu.memory_total_mib > 0 && Number.isFinite(gpu.memory_used_mib) ? gpu.memory_used_mib / gpu.memory_total_mib * 100 : null,
			"gpu.power_watts": gpu?.power_watts, "gpu.memory_used_mib": gpu?.memory_used_mib,
			"gpu.fan_speed_percent": gpu?.fan_speed_percent, "gpu.graphics_clock_mhz": gpu?.graphics_clock_mhz,
			"cpu.load_average_1m": metrics.cpu?.load_average?.[0], "disk.used_percent": metrics.disk?.used_percent,
			"network.receive_mib_s": metrics.network?.receive_mib_s, "network.transmit_mib_s": metrics.network?.transmit_mib_s
		};
		const matches = this.rules.filter(rule => {
			if (device_id !== undefined && rule.device_id !== device_id && !(rule.device_id === null && device_id === default_device_id)) return false;
			if (!rule.enabled || !Number.isFinite(values[rule.metric])) return false;
			const value = values[rule.metric];
			return rule.operator === ">" ? value > rule.threshold
				: rule.operator === ">=" ? value >= rule.threshold
				: rule.operator === "<" ? value < rule.threshold
				: rule.operator === "<=" ? value <= rule.threshold
				: rule.operator === "between" ? value >= rule.threshold && value <= rule.threshold_max
				: rule.operator === "outside" ? value < rule.threshold || value > rule.threshold_max
				: value === rule.threshold;
		}).sort((a, b) => b.priority - a.priority);
		if (!matches.length) return null;
		const winner = matches[0];
		return { ...winner, metric_value: values[winner.metric] };
	}

	tick() {
		if (this.test_active) return Promise.resolve(this.get_status());
		if (this.cycle_promise) {
			this.rerun_requested = true;
			return this.cycle_promise;
		}
		this.cycle_promise = this.run_cycles();
		return this.cycle_promise;
	}

	async run_cycles() {
		try {
			do {
				this.rerun_requested = false;
				await this.run_cycle();
			} while (this.rerun_requested && !this.test_active);
			return this.get_status();
		} finally {
			this.cycle_promise = null;
		}
	}

	async run_cycle() {
		this.running = true;
		this.last_cycle = { status: "running", at: new Date().toISOString(), stage: "metrics", devices: [], winners: [], error: null };
		try {
			const metrics = await this.metrics_provider();
			this.last_cycle.stage = "device-discovery";
			const devices_result = await this.lighting_provider();
			const devices = devices_result.devices || [];
			const current_ids = new Set(devices.map(device => device.id));
			for (const device_id of this.fallback_devices.keys()) {
				if (!current_ids.has(device_id)) this.fallback_devices.delete(device_id);
			}
			for (const device_id of this.active_applications.keys()) {
				if (!current_ids.has(device_id)) {
					this.active_applications.delete(device_id);
					this.last_applied_by_device.delete(device_id);
				}
			}
			this.last_cycle.devices = devices.map(device => ({ device_id: device.id, device: device.name, fallback: "unchanged" }));

			for (const device of devices) {
				const winner = this.resolve(metrics, device.id, devices[0]?.id);
				const previous = this.active_applications.get(device.id);
				const device_status = this.last_cycle.devices.find(item => item.device_id === device.id);

				if (!winner) {
					this.last_cycle.stage = `fallback-device-${device.id}`;
					if (previous) {
						this.active_applications.delete(device.id);
						this.last_applied_by_device.delete(device.id);
						this.fallback_devices.delete(device.id);
					}
					const fallback_signature = `${this.fallback_color}:${this.fallback_intensity}`;
					if (this.fallback_devices.get(device.id) !== fallback_signature) {
						const output = await this.apply_fallback(device.id, { target: "device" });
						this.fallback_devices.set(device.id, fallback_signature);
						Object.assign(device_status, {
							fallback: "sent",
							fallback_color: this.fallback_color.slice(0, 7),
							fallback_intensity: this.fallback_intensity,
							output
						});
					}
					continue;
				}

				const rule_intensity = winner.intensity_mode === "dynamic"
					? Math.round(Math.max(winner.intensity_min, Math.min(
						winner.intensity_max,
						winner.intensity_min + (winner.metric_value - winner.intensity_min_value)
							/ (winner.intensity_max_value - winner.intensity_min_value)
							* (winner.intensity_max - winner.intensity_min)
					)))
					: winner.fixed_intensity;
				const output_color = this.color_at_intensity(winner.gradient_stops, rule_intensity);
				const gradient_alpha = parseInt(output_color.slice(7, 9), 16) / 255 * 100;
				const raw_gradient = winner.gradient_output_mode === "raw";
				const intensity = Math.round((raw_gradient ? gradient_alpha : rule_intensity) * this.automation_intensity / 100);
				const rgb_color = output_color.slice(0, 7);
				const signature = [
					winner.id, device.id, winner.target, winner.zone_id,
					winner.led_ids?.join(","), winner.led_id, rgb_color, intensity
				].join(":");
				const target_changed = previous && (
					previous.target !== winner.target
					|| previous.zone_id !== winner.zone_id
					|| previous.led_id !== winner.led_id
					|| JSON.stringify(previous.led_ids || []) !== JSON.stringify(winner.led_ids || [])
				);
				if (target_changed) {
					await this.apply_fallback(device.id, previous);
					this.active_applications.delete(device.id);
					this.last_applied_by_device.delete(device.id);
				}

				if (signature !== this.last_applied_by_device.get(device.id)) {
					this.last_cycle.stage = `apply-rule-device-${device.id}`;
					await this.lighting_provider.apply(
						device.id, rgb_color, { ...winner, device_snapshot: device }, intensity, device
					);
					this.last_applied_by_device.set(device.id, signature);
				}
				this.fallback_devices.delete(device.id);
				const application = {
					device_id: device.id,
					target: winner.target,
					zone_id: winner.zone_id,
					led_id: winner.led_id,
					led_ids: winner.led_ids || []
				};
				this.active_applications.set(device.id, application);
				this.active_application = application;
				this.last_applied = signature;
				const winner_status = {
					id: winner.id, name: winner.name, device_id: device.id,
					target: winner.target, color: rgb_color, intensity
				};
				this.last_cycle.winners.push(winner_status);
				Object.assign(device_status, { fallback: "inactive", winner: winner_status });
			}

			this.active_application = [...this.active_applications.values()].at(-1) || null;
			this.last_cycle.status = "success";
			this.last_cycle.stage = this.last_cycle.winners.length ? "complete" : "no-matching-rule";
			this.last_cycle.winner = this.last_cycle.winners[0] || null;
			this.last_cycle.completed_at = new Date().toISOString();
		} catch (error) {
			this.last_applied = null;
			this.last_cycle.status = "error";
			this.last_cycle.error = error.message;
			this.last_cycle.failed_at = new Date().toISOString();
			this.logger.error(`[automation] cycle failed at ${this.last_cycle.stage}: ${error.stack || error.message}`);
		} finally {
			this.running = false;
		}
	}
	async restore_active_applications() {
		const applications = new Map(this.active_applications);
		if (!applications.size && this.active_application) {
			applications.set(this.active_application.device_id, this.active_application);
		}
		for (const application of applications.values()) {
			await this.apply_fallback(application.device_id, application);
		}
		this.active_applications.clear();
		this.active_application = null;
		this.last_applied_by_device.clear();
		this.last_applied = null;
	}

	async test_rule(rule_id, metric_value) {
		if (this.running) throw new Error("Wait for the current automation cycle to finish, then try again.");
		if (this.test_active) {
			await this.restore_active_applications();
			this.test_active = false;
			if (this.timer) await this.tick();
		}
		const rule = this.rules.find(item => item.id === String(rule_id));
		if (!rule) throw new Error("The selected rule no longer exists.");
		const limits = METRIC_LIMITS[rule.metric];
		const value = Number(metric_value);
		if (!Number.isFinite(value) || value < limits.min || value > limits.max) throw new Error(`Test value must be between ${limits.min} and ${limits.max}.`);
		this.test_active = true;
		let metrics;
		try { metrics = await this.metrics_provider(); }
		catch (error) { this.test_active = false; throw error; }
		const simulated = JSON.parse(JSON.stringify(metrics));
		const gpu_fields = {
			"gpu.temperature_celsius": "temperature_celsius",
			"gpu.utilization_percent": "utilization_percent",
			"gpu.memory_used_mib": "memory_used_mib",
			"gpu.memory_used_percent": "memory_used_percent",
			"gpu.power_watts": "power_watts",
			"gpu.fan_speed_percent": "fan_speed_percent",
			"gpu.graphics_clock_mhz": "graphics_clock_mhz"
		};
		if (rule.metric === "cpu.usage_percent") simulated.cpu.usage_percent = value;
		else if (rule.metric === "memory.used_percent") simulated.memory.used_percent = value;
		else if (rule.metric === "cpu.load_average_1m") simulated.cpu.load_average[0] = value;
		else if (rule.metric === "disk.used_percent") simulated.disk.used_percent = value;
		else if (rule.metric === "network.receive_mib_s") simulated.network.receive_mib_s = value;
		else if (rule.metric === "network.transmit_mib_s") simulated.network.transmit_mib_s = value;
		else if (rule.metric === "cpu.temperature_celsius") {
			let sensor = simulated.temperatures.find(item => /cpu|k10temp|coretemp|package/i.test(`${item.source} ${item.label}`));
			if (!sensor) simulated.temperatures.push(sensor = { source: "Test", label: "CPU", celsius: value });
			else sensor.celsius = value;
		} else if (gpu_fields[rule.metric]) {
			if (!simulated.gpus.length) simulated.gpus.push({});
			simulated.gpus[0][gpu_fields[rule.metric]] = value;
			if (rule.metric === "gpu.memory_used_percent") {
				simulated.gpus[0].memory_total_mib = 100;
				simulated.gpus[0].memory_used_mib = value;
			}
		}
		const actual_rules = this.rules;
		this.rules = [{ ...rule, enabled: true }];
		const selected_match = this.resolve(simulated);
		this.rules = actual_rules;
		const winner = this.resolve(simulated);
		if (!selected_match) {
			this.test_active = false;
			if (this.timer) await this.tick();
			return { matched: false, winner: winner?.name || null, metric_value: value };
		}
		const rule_intensity = rule.intensity_mode === "dynamic"
			? Math.round(Math.max(rule.intensity_min, Math.min(rule.intensity_max, rule.intensity_min + (value - rule.intensity_min_value) / (rule.intensity_max_value - rule.intensity_min_value) * (rule.intensity_max - rule.intensity_min))))
			: rule.fixed_intensity;
		const output_color = this.color_at_intensity(rule.gradient_stops, rule_intensity);
		const gradient_alpha = parseInt(output_color.slice(7, 9), 16) / 255 * 100;
		const raw_gradient = rule.gradient_output_mode === "raw";
		const intensity = Math.round((raw_gradient ? gradient_alpha : rule_intensity) * this.automation_intensity / 100);
		let device;
		try {
			await this.restore_active_applications();
			const devices_result = await this.lighting_provider();
			const devices = devices_result.devices || [];
			device = devices.find(item => item.id === rule.device_id) || (rule.device_id === null ? devices[0] : null);
			if (!device) throw new Error("The rule's selected OpenRGB device is unavailable.");
			await this.lighting_provider.apply(device.id, output_color.slice(0, 7), { ...rule, device_snapshot: device }, intensity, device);
			this.active_application = { device_id: device.id, target: rule.target, zone_id: rule.zone_id, led_id: rule.led_id, led_ids: rule.led_ids || [] };
			this.active_applications.set(device.id, this.active_application);
			this.last_applied_by_device.delete(device.id);
			this.last_applied = null;
			if (this.test_timeout) clearTimeout(this.test_timeout);
			this.test_timeout = setTimeout(() => this.stop_test().catch(error => this.logger.warn("Could not end expired rule test: " + error.message)), 300000);
			this.test_timeout.unref?.();
		} catch (error) {
			this.test_active = false;
			throw error;
		}
		return { matched: true, winner: winner?.name || null, wins: winner?.id === rule.id, metric_value: value, color: output_color, intensity, device: device.name || device.display_name || `Device ${device.id}` };
	}

	async stop_test() {
		if (this.test_timeout) clearTimeout(this.test_timeout);
		this.test_timeout = null;
		this.test_active = false;
		this.last_applied = null;
		if (this.timer) {
			await this.tick();
			return;
		}
		if (this.active_applications.size || this.active_application) await this.restore_active_applications();
	}

	start() {
		if (this.timer) return;
		this.timer = setInterval(() => this.tick(), this.interval_ms);
		this.timer.unref?.();
		this.tick();
	}

	async stop() {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		if (this.cycle_promise) await this.cycle_promise;
		if (this.active_applications.size || this.active_application) {
			try { await this.restore_active_applications(); }
			catch (error) { this.logger.warn(`Could not restore fallback lighting: ${error.message}`); }
		}
		this.last_applied_by_device.clear();
		this.last_applied = null;
	}
}
