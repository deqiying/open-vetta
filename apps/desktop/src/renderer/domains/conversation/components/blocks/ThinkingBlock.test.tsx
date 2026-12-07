// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: Record<string, unknown>) => {
			if (key === "thinkingBlock.title") return "思考过程";
			if (key === "thinkingBlock.lineCount") return `${values?.count} 行`;
			return key;
		},
	}),
}));

import { LiveThinkingView } from "@vetta-org/theme-ui/chat";
import { ConciseThinkingBlockView, LiveThinkingBlock, ThinkingBlockView } from "./ThinkingBlock";

afterEach(cleanup);

describe("ThinkingBlockView", () => {
	it("历史思考是折叠条，正文默认不展开", () => {
		render(<ThinkingBlockView text={"第一行\n第二行"} />);

		const toggle = screen.getByRole("button");
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(screen.getByText("思考过程")).toBeTruthy();
		expect(screen.getByText("2 行")).toBeTruthy();
		expect(toggle.closest("[data-font-scope='process']")).not.toBeNull();
	});

	it("展开后将思考过程内容按 Markdown 渲染且保留执行过程字号作用域", async () => {
		const user = userEvent.setup();
		const { container } = render(
			<ThinkingBlockView
				text={"**Checking parser release history**\n\n- Inspect `events.ts`\n- Verify adapter"}
			/>,
		);

		const toggle = screen.getByRole("button");
		await user.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");

		const strong = container.querySelector("strong");
		expect(strong?.textContent).toBe("Checking parser release history");
		const inlineCode = container.querySelector("code");
		expect(inlineCode?.textContent).toBe("events.ts");
		expect(container.querySelectorAll("li")).toHaveLength(2);
		expect(container.textContent).not.toContain("**Checking parser release history**");
		expect(strong?.closest(".whitespace-pre-wrap")).toBeNull();
		expect(strong?.closest("[data-font-scope='process']")).not.toBeNull();
	});
});

describe("ConciseThinkingBlockView", () => {
	it("Work 模式折叠思考展开后同样按 Markdown 渲染", async () => {
		const user = userEvent.setup();
		const { container } = render(
			<ConciseThinkingBlockView
				title="思考"
				text={"**Inspecting installed type definitions**\n\n检查 `responses.d.ts`"}
			/>,
		);

		await user.click(screen.getByRole("button"));

		expect(container.querySelector("strong")?.textContent).toBe("Inspecting installed type definitions");
		expect(container.querySelector("code")?.textContent).toBe("responses.d.ts");
		expect(container.textContent).not.toContain("**Inspecting installed type definitions**");
	});

	it("思考过程展开状态随设置 defaultExpanded 变化实时同步", () => {
		const { rerender } = render(<ConciseThinkingBlockView title="思考" text="思考内容" defaultExpanded={false} />);
		expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("false");

		rerender(<ConciseThinkingBlockView title="思考" text="思考内容" defaultExpanded />);
		expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("true");

		rerender(<ConciseThinkingBlockView title="思考" text="思考内容" defaultExpanded={false} />);
		expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("false");
	});
});

describe("LiveThinkingBlock", () => {
	it("流式思考卡片将 Markdown 加粗、行内代码与代码块正确渲染", () => {
		const { container } = render(
			<LiveThinkingBlock text={"**Checking parser release history**\n\n```ts\nconst x = 1;\n```"} />,
		);

		expect(container.querySelector("strong")?.textContent).toBe("Checking parser release history");
		expect(container.querySelector("pre code")?.textContent).toBe("const x = 1;");
		expect(container.textContent).not.toContain("**Checking parser release history**");
		expect(container.querySelector("[data-font-scope='process']")).not.toBeNull();
	});
});

describe("LiveThinkingView", () => {
	it("进行中时直接展示正文，不给标题也不给折叠开关", () => {
		render(<LiveThinkingView text={"第一行\n第二行"} />);

		expect(screen.getByText(/第二行/)).toBeTruthy();
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("追加新内容时就地换文本，不卸载重挂", () => {
		const { rerender } = render(<LiveThinkingView text="第一段思考" />);
		rerender(<LiveThinkingView text="第一段思考，第二段思考" />);

		expect(screen.getByText("第一段思考，第二段思考")).toBeTruthy();
	});
});
