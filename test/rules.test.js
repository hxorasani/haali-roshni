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


test("preserves a named rule and its zone target", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([{
		id: "gpu-hot", name: "GPU heat", metric: "gpu.temperature_celsius",
		operator: ">=", threshold: 70, color: "#ff8800",
		target: "zone", zone_id: 2, device_id: 4, priority: 9
	}]);
	assert.deepEqual(
		((({ name, target, zone_id, device_id }) => ({ name, target, zone_id, device_id }))(engine.get_rules()[0])),
		{ name: "GPU heat", target: "zone", zone_id: 2, device_id: 4 }
	);
});

test("applies the winning rule to its selected target", async () => {
	let applied = null;
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({ devices: [{ id: 7 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied = args; };
	engine.set_rules([{
		id: "zone-rule", metric: "gpu.temperature_celsius", operator: ">=",
		threshold: 70, color: "#ffaa00", target: "zone", zone_id: 1
	}]);
	await engine.tick();
	assert.equal(applied[0], 7);
	assert.equal(applied[1], "#ffaa00");
	assert.equal(applied[2].target, "zone");
	assert.equal(applied[2].zone_id, 1);
});

test("rejects zone and LED rules without a target index", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	assert.throws(() => engine.set_rules([{ metric: "cpu.usage_percent", operator: ">", threshold: 1, color: "#ffffff", target: "zone" }]));
	assert.throws(() => engine.set_rules([{ metric: "cpu.usage_percent", operator: ">", threshold: 1, color: "#ffffff", target: "led" }]));
});
