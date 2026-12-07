// @vitest-environment jsdom
import { i18n, initI18n } from "@shared/i18n";
import {
	languageAtom,
	pluginAgentToolLabelsAtom,
	pluginI18nByIdAtom,
	type ToolCallBlock,
} from "@shared/store/atoms";
import { cleanup, render, screen } from "@testing-library/react";
import { createStore, getDefaultStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	initReactI18next: { type: "3rdParty", init: () => undefined },
	useTranslation: () => ({
		t: (key: string) => {
			if (key === "toolCall.args") return "输入参数";
			return key;
		},
	}),
}));

import { EmbeddedToolCallBlockView, ToolCallBlockView } from "./ToolCallBlock";

beforeAll(async () => {
	initI18n();
	await i18n.changeLanguage("zh");
});

function Wrapper({ children }: { children: ReactNode }) {
	return <Provider store={createStore()}>{children}</Provider>;
}

afterEach(() => {
	cleanup();
	const defaultStore = getDefaultStore();
	defaultStore.set(pluginAgentToolLabelsAtom, {});
	defaultStore.set(pluginI18nByIdAtom, {});
});

describe("ToolCallBlock Work-mode label", () => {
	it("keeps the tool name alongside description and arg preview", () => {
		const block: ToolCallBlock = {
			type: "tool_call",
			toolCallId: "delegate-call",
			toolName: "team_delegate_task",
			args: { description: "委派开发工程师实现游戏" },
			status: "pending",
		};

		render(<ToolCallBlockView block={block} aliased />, { wrapper: Wrapper });

		expect(screen.getByText("team_delegate_task")).toBeTruthy();
		expect(screen.getByText("委派开发工程师实现游戏")).toBeTruthy();
	});
});

describe("EmbeddedToolCallBlockView details", () => {
	it("shows tool alias, raw tool name, formatted args, and preserves raw result output", () => {
		const defaultStore = getDefaultStore();
		defaultStore.set(languageAtom, "zh");
		defaultStore.set(pluginAgentToolLabelsAtom, {
			generate_image: { pluginId: "image-gen", toolName: "generate_image", label: "%tool.generate_image%" },
		});
		defaultStore.set(pluginI18nByIdAtom, {
			"image-gen": { defaultLocale: "zh", locales: { zh: { "tool.generate_image": "生成图片" } } },
		});

		const rawOutput = JSON.stringify({ ok: true, summary: "Generated 1 image(s).", images: [{ id: "img-1" }] }, null, 2);
		const block: ToolCallBlock = {
			type: "tool_call",
			toolCallId: "img-call",
			toolName: "generate_image",
			args: {
				description: "生成悟空首次变身超级赛亚人4的竖版海报",
				prompt: "Goku SSJ4 vertical poster",
				size: "1024x1536",
			},
			status: "success",
			result: rawOutput,
		};

		render(<EmbeddedToolCallBlockView block={block} aliased />, { wrapper: Wrapper });

		expect(screen.getByText("生成图片")).toBeTruthy();
		expect(screen.getByText("generate_image")).toBeTruthy();
		expect(screen.getByText("输入参数")).toBeTruthy();
		expect(screen.getByText(/"prompt": "Goku SSJ4 vertical poster"/)).toBeTruthy();
		expect(screen.getByText(/"summary": "Generated 1 image\(s\)\."/)).toBeTruthy();
	});

	it("does not duplicate bash command outside BashTerminalCard", () => {
		const block: ToolCallBlock = {
			type: "tool_call",
			toolCallId: "bash-call",
			toolName: "bash",
			args: { command: "echo unique-cmd-token" },
			status: "success",
			result: "unique-cmd-token",
		};

		render(<EmbeddedToolCallBlockView block={block} aliased />, { wrapper: Wrapper });

		expect(screen.getByText("执行命令")).toBeTruthy();
		expect(screen.getByText("bash")).toBeTruthy();
		expect(screen.queryByText("输入参数")).toBeNull();
	});
});
