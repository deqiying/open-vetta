// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { ToolCallDiffStats } from "./ToolCallBlockView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("ToolCallDiffStats", () => {
	it("新增行数用绿色、减少行数用红色展示，并与总卡片数字格式一致", async () => {
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);

		await act(async () => root.render(createElement(ToolCallDiffStats, { additions: 12, deletions: 4 })));

		const stats = container.querySelector('[data-slot="tool-call-diff-stats"]');
		expect(stats).not.toBeNull();
		const spans = Array.from(stats?.querySelectorAll("span") ?? []);
		expect(spans.map((span) => span.textContent)).toEqual(["+12", "−4"]);
		expect(spans[0]?.className).toContain("text-emerald-400");
		expect(spans[1]?.className).toContain("text-destructive");

		await act(async () => root.unmount());
		container.remove();
	});

	it("仅新增或仅删除时只展示非零项，均为 0 时不渲染", async () => {
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);

		await act(async () => root.render(createElement(ToolCallDiffStats, { additions: 20, deletions: 0 })));
		expect(container.textContent).toBe("+20");

		await act(async () => root.render(createElement(ToolCallDiffStats, { additions: 0, deletions: 3 })));
		expect(container.textContent).toBe("−3");

		await act(async () => root.render(createElement(ToolCallDiffStats, { additions: 0, deletions: 0 })));
		expect(container.querySelector('[data-slot="tool-call-diff-stats"]')).toBeNull();

		await act(async () => root.unmount());
		container.remove();
	});
});
