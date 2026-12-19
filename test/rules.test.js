import test from "node:test";
import assert from "node:assert/strict";
import { RuleEngine } from "../src/services/rules.js";

const metrics = {
	cpu: { usage_percent: 92 },
	memory: { used_percent: 48 },
	gpus: [{ temperature_celsius: 71, utilization_percent: 88 }]
};

test("selects the matching rule with the highest priority", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([
		{ metric: "cpu.usage_percent", operator: ">=", threshold: 80, color: "#ff0000", priority: 1 },
		{ metric: "gpu.temperature_celsius", operator: ">=", threshold: 70, color: "#ffaa00", priority: 5 }
	]);
	assert.equal(engine.resolve(metrics).color, "#ffaa00");
});

test("does not match unavailable GPU metrics", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([{ metric: "gpu.temperature_celsius", operator: ">", threshold: 60, color: "#ff0000" }]);
	assert.equal(engine.resolve({ ...metrics, gpus: [] }), null);
});

test("rejects unsupported metrics and malformed colours", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	assert.throws(() => engine.set_rules([{ metric: "shell.command", operator: ">", threshold: 1, color: "#ffffff" }]));
	assert.throws(() => engine.set_rules([{ metric: "cpu.usage_percent", operator: ">", threshold: 1, color: "red" }]));
});
