import { describe, expect, test } from "vitest";
import { advanceThinkingExcerpt, formatThinkingExcerpt, settledThinkingExcerpt } from "./thinking-excerpt";

describe("thinking excerpt", () => {
	test("consumes only complete blocks and reports the newest one", () => {
		const text = "abcdefghij".repeat(5);
		expect(advanceThinkingExcerpt(text.slice(0, 23), 0, 24)).toBeNull();
		expect(advanceThinkingExcerpt(text, 0, 24)).toEqual({ start: 24, end: 48 });
		expect(advanceThinkingExcerpt(text, 48, 24)).toBeNull();
	});

	test("counts code points, so emoji and CJK never split a block mid-character", () => {
		const text = "😀".repeat(3);
		expect(advanceThinkingExcerpt(text, 0, 3)).toEqual({ start: 0, end: 6 });
		expect(advanceThinkingExcerpt("思考".repeat(6), 0, 12)).toEqual({ start: 0, end: 12 });
	});

	test("formats a single readable line without markdown markers", () => {
		expect(formatThinkingExcerpt("**Checking**\n\n- `events.ts`", false)).toBe("Checking - events.ts");
		expect(formatThinkingExcerpt("next step", true)).toBe("…next step");
		expect(formatThinkingExcerpt("  \n ", true)).toBe("");
	});

	test("shows the tail of finished thinking, including a partial block", () => {
		expect(settledThinkingExcerpt("short thought", 24)).toBe("short thought");
		expect(settledThinkingExcerpt(`${"x".repeat(30)}final words\n`, 11)).toBe("…final words");
	});
});
