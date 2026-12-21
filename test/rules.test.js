import test from "node:test";
import assert from "node:assert/strict";
import { RuleEngine } from "../src/services/rules.js";

const metrics = {
	cpu: { usage_percent: 92 },
	memory: { used_percent: 48 },
	gpus: [{ temperature_celsius: 71, utilization_percent: 88, memory_used_mib: 50, memory_total_mib: 100 }]
};

test("selects the matching rule with the highest priority", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([
		{ metric: "cpu.usage_percent", operator: ">=", threshold: 80, color: "#ff0000", priority: 1 },
		{ metric: "gpu.temperature_celsius", operator: ">=", threshold: 70, color: "#ffaa00", priority: 5 }
	]);
	assert.equal(engine.resolve(metrics).color, "#ffaa00ff");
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

test("applies a winning zone rule without first flashing the device fallback", async () => {
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({ devices: [{ id: 7 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); };
	engine.set_fallback_color("#123456");
	engine.set_rules([{
		id: "zone-rule", metric: "gpu.temperature_celsius", operator: ">=",
		threshold: 70, color: "#ffaa00", target: "zone", zone_id: 1
	}]);
	await engine.tick();
	assert.equal(applied.length, 1);
	assert.equal(applied[0][0], 7);
	assert.equal(applied[0][1], "#ffaa00");
	assert.equal(applied[0][2].target, "zone");
	assert.equal(applied[0][2].zone_id, 1);
});

test("rejects zone and LED rules without a target index", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	assert.throws(() => engine.set_rules([{ metric: "cpu.usage_percent", operator: ">", threshold: 1, color: "#ffffff", target: "zone" }]));
	assert.throws(() => engine.set_rules([{ metric: "cpu.usage_percent", operator: ">", threshold: 1, color: "#ffffff", target: "led" }]));
});


test("supports range conditions and GPU memory percentage", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([
		{ id: "gpu-vram", metric: "gpu.memory_used_percent", operator: "between", threshold: 40, threshold_max: 60, color: "#ffaa00", priority: 2 },
		{ id: "cpu-range", metric: "cpu.usage_percent", operator: "outside", threshold: 20, threshold_max: 80, color: "#ff0000", priority: 1 }
	]);
	const result = engine.resolve(metrics);
	assert.equal(result.id, "gpu-vram");
	assert.equal(engine.resolve({ ...metrics, gpus: [{ ...metrics.gpus[0], memory_used_mib: 90, memory_total_mib: 100 }] }).id, "cpu-range");
});

test("defaults dynamic brightness mapping to the condition range", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([{
		metric: "gpu.temperature_celsius", operator: "between", threshold: 40,
		threshold_max: 100, color: "#ffffff", intensity_mode: "dynamic"
	}]);
	const rule = engine.get_rules()[0];
	assert.equal(rule.intensity_min_value, 40);
	assert.equal(rule.intensity_max_value, 100);
});

test("keeps default dynamic mapping valid at metric boundaries", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([{
		metric: "gpu.temperature_celsius", operator: "<=", threshold: -20,
		color: "#ffffff", intensity_mode: "dynamic"
	}]);
	assert.equal(engine.get_rules()[0].intensity_min_value, -20);
	assert.equal(engine.get_rules()[0].intensity_max_value, 150);
});

test("rejects metric values outside their natural bounds", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	assert.throws(() => engine.set_rules([{ metric: "cpu.usage_percent", operator: ">=", threshold: -1, color: "#ffffff" }]));
	assert.throws(() => engine.set_rules([{ metric: "gpu.utilization_percent", operator: ">=", threshold: 101, color: "#ffffff" }]));
	assert.throws(() => engine.set_rules([{ metric: "gpu.temperature_celsius", operator: ">=", threshold: -21, color: "#ffffff" }]));
	assert.throws(() => engine.set_rules([{ metric: "gpu.temperature_celsius", operator: ">=", threshold: 151, color: "#ffffff" }]));
});

test("rejects invalid range bounds", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	assert.throws(() => engine.set_rules([{
		metric: "cpu.usage_percent", operator: "between", threshold: 80,
		threshold_max: 70, color: "#ffffff"
	}]));
});


test("restores the fallback colour when a rule stops matching", async () => {
	let cpu_usage = 95;
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => ({ ...metrics, cpu: { usage_percent: cpu_usage } }),
		lighting_provider: async () => ({ devices: [{ id: 3 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); };
	engine.set_fallback_color("#123456");
	engine.set_rules([{ id: "cpu-hot", metric: "cpu.usage_percent", operator: ">=", threshold: 80, color: "#ff0000", target: "led", led_id: 4 }]);
	await engine.tick();
	cpu_usage = 20;
	await engine.tick();
	assert.deepEqual(applied.map(([, color, target]) => [color, target.target, target.led_id]), [
		["#ff0000", "led", 4],
		["#123456", "device", undefined]
	]);
});


test("maps a metric value to dynamic brightness", async () => {
	let applied = null;
	const engine = new RuleEngine({
		metrics_provider: async () => ({ ...metrics, cpu: { usage_percent: 55 } }),
		lighting_provider: async () => ({ devices: [{ id: 1 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied = args; };
	engine.set_rules([{
		id: "dynamic-cpu", metric: "cpu.usage_percent", operator: ">=", threshold: 20,
		color: "#abcdef", intensity_mode: "dynamic", intensity_range_custom: true, intensity_min_value: 20,
		intensity_max_value: 90, intensity_min: 10, intensity_max: 100
	}]);
	await engine.tick();
	assert.equal(applied[3], 55);
});


test("applies a rule to every selected LED in its zone", async () => {
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({ devices: [{ id: 5 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); };
	engine.set_rules([{
		id: "multi-led", metric: "cpu.usage_percent", operator: ">=", threshold: 80,
		color: "#ff00ff", target: "led", zone_id: 0, led_ids: [2, 4, 6]
	}]);
	await engine.tick();
	assert.equal(applied.length, 1);
	assert.deepEqual(applied[0][2].led_ids, [2, 4, 6]);
});


test("fallback alpha controls fallback brightness independently of automation intensity", async () => {
	let applied = null;
	const engine = new RuleEngine({
		metrics_provider: async () => ({ ...metrics, cpu: { usage_percent: 10 } }),
		lighting_provider: async () => ({ devices: [{ id: 2 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied = args; };
	engine.set_fallback_color("#12345640");
	engine.set_automation_intensity(20);
	await engine.tick();
	assert.equal(applied[1], "#123456");
	assert.equal(applied[3], 25);
});

test("global automation intensity scales rule output but not fallback brightness", async () => {
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({ devices: [{ id: 2 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); };
	engine.set_fallback_color("#12345680");
	engine.set_automation_intensity(50);
	engine.set_rules([{
		metric: "cpu.usage_percent", operator: ">=", threshold: 80,
		color: "#ffffff", fixed_intensity: 80
	}]);
	await engine.tick();
	assert.equal(applied.length, 1);
	assert.equal(applied[0][3], 40);
});

test("fixed rule brightness is applied as its own percentage", async () => {
	let applied = null;
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({ devices: [{ id: 1 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied = args; };
	engine.set_rules([{
		metric: "cpu.usage_percent", operator: ">=", threshold: 80,
		color: "#ffffff", fixed_intensity: 37
	}]);
	await engine.tick();
	assert.equal(applied[3], 37);
});


test("matches NVIDIA power, fan, clock, load, disk, and network telemetry", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	const expanded = {
		...metrics, cpu: { ...metrics.cpu, load_average: [5.2, 4.1, 3.0] },
		disk: { used_percent: 82 }, network: { receive_mib_s: 12.5, transmit_mib_s: 4.2 },
		gpus: [{ ...metrics.gpus[0], power_watts: 165.4, fan_speed_percent: 62, graphics_clock_mhz: 2520 }]
	};
	engine.set_rules([
		{ id: "gpu-power", metric: "gpu.power_watts", operator: ">=", threshold: 160, color: "#ff0000", priority: 1 },
		{ id: "gpu-fan", metric: "gpu.fan_speed_percent", operator: ">=", threshold: 60, color: "#ff0000", priority: 2 },
		{ id: "gpu-clock", metric: "gpu.graphics_clock_mhz", operator: ">=", threshold: 2500, color: "#ff0000", priority: 3 },
		{ id: "cpu-load", metric: "cpu.load_average_1m", operator: ">=", threshold: 5, color: "#ff0000", priority: 4 },
		{ id: "disk", metric: "disk.used_percent", operator: ">=", threshold: 80, color: "#ff0000", priority: 5 },
		{ id: "network", metric: "network.receive_mib_s", operator: ">=", threshold: 10, color: "#ff0000", priority: 6 }
	]);
	assert.equal(engine.resolve(expanded).id, "network");
	engine.set_rules([{ metric: "gpu.power_watts", operator: ">=", threshold: 160, color: "#ff0000" }]);
	assert.equal(engine.resolve({ ...expanded, gpus: [{ ...expanded.gpus[0], power_watts: null }] }), null);
});

test("validates thresholds using each metric's real unit range", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	assert.doesNotThrow(() => engine.set_rules([{ metric: "gpu.power_watts", operator: ">=", threshold: 250, color: "#ffffff" }]));
	assert.doesNotThrow(() => engine.set_rules([{ metric: "cpu.load_average_1m", operator: ">=", threshold: 12.5, color: "#ffffff" }]));
	assert.throws(() => engine.set_rules([{ metric: "gpu.power_watts", operator: ">=", threshold: 1001, color: "#ffffff" }]));
});


test("interpolates rule gradient colours from calculated brightness", async () => {
	let applied = null;
	const engine = new RuleEngine({
		metrics_provider: async () => ({ ...metrics, cpu: { usage_percent: 50 } }),
		lighting_provider: async () => ({ devices: [{ id: 1 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied = args; };
	engine.set_rules([{
		metric: "cpu.usage_percent", operator: ">=", threshold: 1, color: "#ff0000",
		gradient_stops: [{ position: 0, color: "#ff0000" }, { position: 100, color: "#0000ff" }],
		intensity_mode: "dynamic", intensity_range_custom: true,
		intensity_min_value: 0, intensity_max_value: 100, intensity_min: 0, intensity_max: 100
	}]);
	await engine.tick();
	assert.equal(applied[1], "#800080");
	assert.equal(applied[3], 50);
});

test("supports a single-colour rule gradient and keeps legacy rules compatible", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([{ metric: "cpu.usage_percent", operator: ">=", threshold: 1, color: "#12abef" }]);
	assert.deepEqual(engine.get_rules()[0].gradient_stops, [{ position: 0, color: "#12abefff" }]);
	assert.equal(engine.color_at_intensity(engine.get_rules()[0].gradient_stops, 80), "#12abefff");
});


test("simulates a rule temporarily and restores fallback when the test stops", async () => {
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({ devices: [{ id: 4, name: "Test device" }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); };
	engine.set_fallback_color("#123456");
	engine.set_rules([{
		id: "cpu-test", name: "CPU test", metric: "cpu.usage_percent", operator: ">=",
		threshold: 80, color: "#ff0000", target: "device", fixed_intensity: 60
	}]);
	const result = await engine.test_rule("cpu-test", 90);
	assert.equal(result.matched, true);
	assert.equal(result.wins, true);
	assert.equal(result.color, "#ff0000ff");
	assert.equal(result.intensity, 60);
	assert.equal(engine.test_active, true);
	await engine.tick();
	assert.equal(applied.length, 1);
	await engine.stop_test();
	assert.equal(engine.test_active, false);
	assert.equal(applied.length, 2);
	assert.equal(applied[1][1], "#123456");
});

test("does not apply a test colour when the simulated value misses the rule", async () => {
	let applied = false;
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({ devices: [{ id: 4 }] })
	});
	engine.lighting_provider.apply = async () => { applied = true; };
	engine.set_rules([{
		id: "cpu-test", metric: "cpu.usage_percent", operator: ">=",
		threshold: 80, color: "#ff0000"
	}]);
	const result = await engine.test_rule("cpu-test", 20);
	assert.equal(result.matched, false);
	assert.equal(applied, false);
	assert.equal(engine.test_active, false);
});


test("uses gradient stop alpha as output brightness in raw gradient mode", async () => {
	let applied = null;
	const engine = new RuleEngine({
		metrics_provider: async () => ({ ...metrics, cpu: { usage_percent: 50 } }),
		lighting_provider: async () => ({ devices: [{ id: 1 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied = args; };
	engine.set_rules([{
		id: "raw-gradient", metric: "cpu.usage_percent", operator: ">=", threshold: 1,
		color: "#ff0000", intensity_mode: "dynamic", gradient_output_mode: "raw",
		intensity_range_custom: true, intensity_min_value: 0, intensity_max_value: 100,
		intensity_min: 0, intensity_max: 100,
		gradient_stops: [{ position: 0, color: "#ff000040" }, { position: 100, color: "#0000ffc0" }]
	}]);
	await engine.tick();
	assert.equal(applied[1], "#800080");
	assert.equal(applied[3], 50);
	assert.equal(engine.get_rules()[0].gradient_stops[0].color, "#ff000040");
});

test("defaults legacy rules to metric-controlled brightness", () => {
	const engine = new RuleEngine({ metrics_provider: async () => metrics, lighting_provider: async () => ({ devices: [] }) });
	engine.set_rules([{ metric: "cpu.usage_percent", operator: ">=", threshold: 80, color: "#ffffff" }]);
	assert.equal(engine.get_rules()[0].gradient_output_mode, "brightness");
});

test("does not reapply fallback when only automation intensity changes", async () => {
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => ({ ...metrics, cpu: { usage_percent: 10 } }),
		lighting_provider: async () => ({ devices: [{ id: 2 }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); };
	engine.set_fallback_color("#ffffff");
	await engine.tick();
	engine.set_automation_intensity(35);
	await engine.tick();
	assert.deepEqual(applied.map(args => args[3]), [100]);
});

test("refreshes fallback immediately when automation is disabled", async () => {
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({ devices: [{ id: 8, name: "Board" }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); return { applied: true }; };
	engine.set_fallback_color("#224466");
	engine.set_automation_intensity(40);
	const status = await engine.refresh_lighting({ automation_enabled: false });
	assert.equal(applied.length, 1);
	assert.equal(applied[0][1], "#224466");
	assert.equal(applied[0][3], 100);
	assert.equal(status.last_cycle.status, "fallback-applied");
	assert.equal(status.last_cycle.devices[0].fallback, "sent");
});

test("queues a new automation cycle when settings change during a running cycle", async () => {
	let release_metrics;
	let calls = 0;
	const metrics_wait = new Promise(resolve => { release_metrics = resolve; });
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => { calls++; if (calls === 1) await metrics_wait; return metrics; },
		lighting_provider: async () => ({ devices: [{ id: 9, name: "Board" }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); return { applied: true }; };
	engine.set_rules([{
		metric: "cpu.usage_percent", operator: ">=", threshold: 80,
		color: "#ff0000", fixed_intensity: 100
	}]);
	const first = engine.tick();
	engine.set_automation_intensity(20);
	engine.set_automation_intensity(30);
	const queued = engine.tick();
	const another_queued = engine.tick();
	release_metrics();
	await Promise.all([first, queued, another_queued]);
	assert.equal(calls, 2);
	assert.deepEqual(applied.map(args => args[3]), [30]);
});


test("waits for an in-flight cycle before completing a lighting refresh", async () => {
	let release_metrics;
	let calls = 0;
	const metrics_wait = new Promise(resolve => { release_metrics = resolve; });
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => {
			calls++;
			if (calls === 1) await metrics_wait;
			return { ...metrics, cpu: { usage_percent: 10 } };
		},
		lighting_provider: async () => ({ devices: [{ id: 12, name: "Board" }] })
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); return { applied: true }; };
	engine.set_fallback_color("#224466");
	const first_cycle = engine.tick();
	const refresh = engine.refresh_lighting({ automation_enabled: true });
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(applied.length, 0);
	release_metrics();
	await Promise.all([first_cycle, refresh]);
	assert.ok(applied.length >= 1);
	assert.equal(applied.at(-1)[1], "#224466");
	assert.equal(engine.get_status().last_cycle.status, "success");
});


test("evaluates matching rules independently for multiple rooms", async () => {
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => metrics,
		lighting_provider: async () => ({
			devices: [{ id: 10, name: "Living room" }, { id: 20, name: "Bedroom" }]
		})
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); return { applied: true }; };
	engine.set_rules([
		{
			id: "living-cpu", metric: "cpu.usage_percent", operator: ">=", threshold: 80,
			color: "#ff0000", device_id: 10, priority: 1
		},
		{
			id: "bedroom-gpu", metric: "gpu.temperature_celsius", operator: ">=", threshold: 70,
			color: "#0000ff", device_id: 20, priority: 2
		}
	]);

	await engine.tick();

	assert.deepEqual(applied.map(([device_id, color, rule]) => ({
		device_id, color, rule_id: rule.id
	})), [
		{ device_id: 10, color: "#ff0000", rule_id: "living-cpu" },
		{ device_id: 20, color: "#0000ff", rule_id: "bedroom-gpu" }
	]);
	assert.deepEqual(engine.get_status().last_cycle.winners.map(winner => winner.device_id), [10, 20]);
});

test("restores fallback independently when one room stops matching", async () => {
	let cpu_usage = 95;
	let gpu_temperature = 71;
	const applied = [];
	const engine = new RuleEngine({
		metrics_provider: async () => ({
			...metrics,
			cpu: { usage_percent: cpu_usage },
			gpus: [{ ...metrics.gpus[0], temperature_celsius: gpu_temperature }]
		}),
		lighting_provider: async () => ({
			devices: [{ id: 10, name: "Living room" }, { id: 20, name: "Bedroom" }]
		})
	});
	engine.lighting_provider.apply = async (...args) => { applied.push(args); return { applied: true }; };
	engine.set_fallback_color("#123456");
	engine.set_rules([
		{
			id: "living-cpu", metric: "cpu.usage_percent", operator: ">=", threshold: 80,
			color: "#ff0000", device_id: 10
		},
		{
			id: "bedroom-gpu", metric: "gpu.temperature_celsius", operator: ">=", threshold: 70,
			color: "#0000ff", device_id: 20
		}
	]);

	await engine.tick();
	cpu_usage = 20;
	await engine.tick();

	assert.deepEqual(applied.map(([device_id, color, rule]) => [device_id, color, rule.target]), [
		[10, "#ff0000", "device"],
		[20, "#0000ff", "device"],
		[10, "#123456", "device"]
	]);
	assert.equal(engine.active_applications.has(10), false);
	assert.equal(engine.active_applications.has(20), true);
});
