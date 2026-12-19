export class RuleEngine {
	constructor({ metrics_provider, lighting_provider, interval_ms = 5000, logger = console }) {
		this.metrics_provider = metrics_provider;
		this.lighting_provider = lighting_provider;
		this.interval_ms = interval_ms;
		this.logger = logger;
		this.rules = [];
		this.timer = null;
		this.running = false;
		this.last_applied = null;
	}
	set_rules(rules) {
		if (!Array.isArray(rules)) throw new Error("Rules must be an array.");
		this.rules = rules.slice(0, 32).map((rule, index) => {
			const metric = ["cpu.usage_percent", "memory.used_percent", "gpu.temperature_celsius", "gpu.utilization_percent"].includes(rule.metric) ? rule.metric : null;
			const operator = [">", ">=", "<", "<=", "=="].includes(rule.operator) ? rule.operator : null;
			const threshold = Number(rule.threshold);
			const color = /^#?[0-9a-f]{6}$/i.test(rule.color || "") ? rule.color.replace(/^#/, "") : null;
			if (!metric || !operator || !Number.isFinite(threshold) || !color) throw new Error(`Rule ${index + 1} is invalid.`);
			return { id: String(rule.id || index + 1).slice(0, 48), enabled: rule.enabled !== false, metric, operator, threshold, color: `#${color}`, priority: Number.isFinite(Number(rule.priority)) ? Number(rule.priority) : index };
		});
	}
	get_rules() { return this.rules; }
	resolve(metrics) {
		const values = { "cpu.usage_percent": metrics.cpu.usage_percent, "memory.used_percent": metrics.memory.used_percent, "gpu.temperature_celsius": metrics.gpus[0]?.temperature_celsius, "gpu.utilization_percent": metrics.gpus[0]?.utilization_percent };
		const matches = this.rules.filter(rule => {
			if (!rule.enabled || !Number.isFinite(values[rule.metric])) return false;
			const value = values[rule.metric];
			return rule.operator === ">" ? value > rule.threshold : rule.operator === ">=" ? value >= rule.threshold : rule.operator === "<" ? value < rule.threshold : rule.operator === "<=" ? value <= rule.threshold : value === rule.threshold;
		}).sort((a, b) => b.priority - a.priority);
		return matches[0] || null;
	}
	async tick() {
		if (this.running) return;
		this.running = true;
		try {
			const metrics = await this.metrics_provider();
			const winner = this.resolve(metrics);
			if (winner && winner.color !== this.last_applied) {
				const result = await this.lighting_provider();
				if (result.devices?.length) {
					await this.lighting_provider.apply(result.devices[0].id, winner.color);
					this.last_applied = winner.color;
				}
			}
		} catch (error) { this.logger.warn(`Automation cycle skipped: ${error.message}`); }
		finally { this.running = false; }
	}
	start() { if (this.timer) return; this.timer = setInterval(() => this.tick(), this.interval_ms); this.timer.unref?.(); this.tick(); }
	stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
