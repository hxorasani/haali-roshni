import test from "node:test";
import assert from "node:assert/strict";
import { build_led_update_payload } from "../src/integrations/openrgb.js";

test("builds one complete LED update while preserving unselected LEDs", () => {
	const original_colors = [0x000000, 0x112233, 0x445566, 0x778899, 0xaabbcc, 0xffffff];
	const packed = Buffer.alloc(4);
	packed.writeUInt32LE(0x00ff00);
	const payload = build_led_update_payload(original_colors, [1, 4], packed);

	assert.equal(payload.readUInt32LE(0), payload.length - 4);
	assert.equal(payload.readUInt16LE(4), original_colors.length);
	const result = Array.from({ length: original_colors.length }, (_, index) => payload.readUInt32LE(6 + index * 4));
	assert.deepEqual(result, [0x000000, 0x00ff00, 0x445566, 0x778899, 0x00ff00, 0xffffff]);
});

test("rejects LED indices outside the device colour array", () => {
	const packed = Buffer.alloc(4);
	assert.throws(() => build_led_update_payload([0, 0], [2], packed), /no longer available/);
});

test("rejects incomplete update data", () => {
	assert.throws(() => build_led_update_payload([], [], Buffer.alloc(3)), /Invalid LED update data/);
});
