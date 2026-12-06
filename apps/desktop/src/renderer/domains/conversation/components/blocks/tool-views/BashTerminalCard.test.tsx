// @vitest-environment jsdom

import { chatDisplayPreferencesAtom } from "@shared/store/atoms";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BashTerminalCard } from "./BashTerminalCard";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: Record<string, unknown>) => {
			const table: Record<string, string> = {
				"bashTerminalCard.copyCommand": "复制命令",
				"bashTerminalCard.copyOutput": "复制输出",
				"bashTerminalCard.executing": "正在执行…",
				"bashTerminalCard.outputTitle": "输出",
				"bashTerminalCard.outputErrorBadge": "错误",
				"bashTerminalCard.collapseCommand": "收起命令",
				"bashTerminalCard.collapseOutput": "收起输出",
				"bashTerminalCard.expand": "展开",
				"bashTerminalCard.collapse": "收起",
				"bashTerminalCard.metaDescription": "本地元数据",
				"copyButton.label": "复制",
				"copyButton.copied": "已复制",
			};
			if (key === "bashTerminalCard.linesCount") return `${values?.count} 行`;
			if (key === "bashTerminalCard.expandCommand") return `展开完整命令（共 ${values?.count} 行）`;
			if (key === "bashTerminalCard.expandOutput") return `展开全部输出（共 ${values?.count} 行）`;
			return table[key] ?? key;
		},
	}),
}));

vi.mock("./shared/parse-tool", () => ({
	bashHeaderLabel: (_status: string, cmd: string) => `执行命令: ${cmd.split("\n")[0]}`,
}));

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
	writeText.mockClear();
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText },
	});
});

afterEach(cleanup);

describe("BashTerminalCard 双复制按钮与防刷屏折叠", () => {
	it("拆分「复制命令」和「复制输出」两个独立按钮，分别复制对应文本", async () => {
		const store = createStore();
		render(
			<Provider store={store}>
				<BashTerminalCard
					command="echo hello"
					result={"line 1\nline 2"}
					status="success"
					isError={false}
					startedAt={1_700_000_000_000}
					durationMs={120}
					phases={undefined}
				/>
			</Provider>,
		);

		const copyCmdButton = screen.getByRole("button", { name: "复制命令" });
		const copyOutButton = screen.getByRole("button", { name: "复制输出" });

		await userEvent.click(copyCmdButton);
		expect(writeText).toHaveBeenLastCalledWith("echo hello");

		await userEvent.click(copyOutButton);
		expect(writeText).toHaveBeenLastCalledWith("line 1\nline 2");
	});

	it("长命令与长输出默认折叠预览，支持用户按需展开与收起", async () => {
		const store = createStore();
		const longCommand = ["line1", "line2", "line3", "line4", "line5"].join("\n");
		const longOutput = Array.from({ length: 12 }, (_, index) => `output-${index + 1}`).join("\n");

		render(
			<Provider store={store}>
				<BashTerminalCard
					command={longCommand}
					result={longOutput}
					status="success"
					isError={false}
					startedAt={1_700_000_000_000}
					durationMs={450}
					phases={undefined}
				/>
			</Provider>,
		);

		// 默认处于折叠态：长命令和长输出的末尾行不会刷屏
		expect(screen.queryByText(/line5/)).toBeNull();
		expect(screen.queryByText(/output-12/)).toBeNull();

		await userEvent.click(screen.getByRole("button", { name: "展开完整命令（共 5 行）" }));
		expect(screen.getByText(/line5/)).toBeTruthy();

		await userEvent.click(screen.getByRole("button", { name: "展开全部输出（共 12 行）" }));
		expect(screen.getByText(/output-12/)).toBeTruthy();

		await userEvent.click(screen.getByRole("button", { name: "收起输出" }));
		expect(screen.queryByText(/output-12/)).toBeNull();
	});

	it("失败命令的长输出默认聚焦尾部报错行", () => {
		const store = createStore();
		const errorOutput = [
			"step 1",
			"step 2",
			"step 3",
			"step 4",
			"step 5",
			"step 6",
			"Traceback: fatal error at line 99",
		].join("\n");

		render(
			<Provider store={store}>
				<BashTerminalCard
					command="python fail.py"
					result={errorOutput}
					status="error"
					isError
					startedAt={1_700_000_000_000}
					durationMs={200}
					phases={undefined}
				/>
			</Provider>,
		);

		expect(screen.getByText("错误")).toBeTruthy();
		expect(screen.getByText(/Traceback: fatal error at line 99/)).toBeTruthy();
		expect(screen.queryByText(/^step 1$/m)).toBeNull();
	});

	it("关闭「自动折叠长命令输出」偏好后，长命令和长输出默认完整展开", () => {
		const store = createStore();
		store.set(chatDisplayPreferencesAtom, { autoCollapseLongCommandOutput: false });
		const longOutput = Array.from({ length: 10 }, (_, index) => `row-${index + 1}`).join("\n");

		render(
			<Provider store={store}>
				<BashTerminalCard
					command={"a\nb\nc\nd"}
					result={longOutput}
					status="success"
					isError={false}
					startedAt={1_700_000_000_000}
					durationMs={100}
					phases={undefined}
				/>
			</Provider>,
		);

		expect(screen.getByText(/row-10/)).toBeTruthy();
	});
});
