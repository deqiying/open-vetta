// @vitest-environment jsdom

import { i18n, initI18n } from "@shared/i18n";
import type { ToolCallBlock } from "@shared/store/atoms";
import { beforeAll, describe, expect, it } from "vitest";
import { getToolSkillName, toolCallDurationMs, toolCallIconColorClass, toolIcon, toolLabel } from "./parse-tool";

beforeAll(async () => {
	initI18n();
	await i18n.changeLanguage("zh");
});

function block(toolName: string, args: Record<string, unknown>): ToolCallBlock {
	return {
		type: "tool_call",
		toolCallId: "call-1",
		toolName,
		args,
		status: "success",
	};
}

describe("toolCallIconColorClass", () => {
	it("paints success green and keeps pending muted", () => {
		expect(toolCallIconColorClass("success")).toBe("text-emerald-400");
		expect(toolCallIconColorClass("pending")).toBe("text-muted-foreground/50");
	});

	it("paints the icon when the call failed", () => {
		expect(toolCallIconColorClass("error")).toBe("text-destructive/70");
		expect(toolCallIconColorClass("success", true)).toBe("text-destructive/70");
	});
});

describe("toolCallDurationMs", () => {
	it("shows the live elapsed ticker while pending", () => {
		expect(toolCallDurationMs("pending", undefined, 0)).toBe(0);
		expect(toolCallDurationMs("pending", undefined, 1500)).toBe(1500);
		expect(toolCallDurationMs("pending", 5000, null)).toBeNull();
	});

	it("shows the recorded duration for completed calls, including sub-second", () => {
		expect(toolCallDurationMs("success", 12, null)).toBe(12);
		expect(toolCallDurationMs("success", 1200, null)).toBe(1200);
		expect(toolCallDurationMs("error", 2400, null)).toBe(2400);
		expect(toolCallDurationMs("success", undefined, null)).toBeNull();
	});
});

describe("toolLabel", () => {
	it("keeps the aliased tool name primary and exposes description and arg preview separately in Work mode", () => {
		expect(
			toolLabel(
				block("read", {
					description: "核对团队会话的展示逻辑",
					path: "C:/workspace/teamChatModel.ts",
				}),
				true,
			),
		).toEqual({
			name: "读取",
			detail: "核对团队会话的展示逻辑",
			secondary: "C:/workspace/teamChatModel.ts",
		});
	});

	it("keeps the technical name primary outside Work mode", () => {
		expect(toolLabel(block("custom_tool", { description: "执行自定义操作" }))).toEqual({
			name: "custom_tool",
			detail: "执行自定义操作",
		});
	});

	it("keeps the MCP tool name primary with description and path preview in Work mode", () => {
		expect(
			toolLabel(block("mcp_github_search_code", { description: "查找重复会话的实现", path: "src" }), true),
		).toEqual({ name: "search_code", detail: "查找重复会话的实现", secondary: "src" });
	});

	it("extracts pattern and path preview for glob calls", () => {
		expect(toolLabel(block("glob", { pattern: "**/*.png" }), true)).toEqual({
			name: "匹配文件",
			detail: "**/*.png",
		});
		expect(
			toolLabel(block("glob", { description: "查找生成的海报", pattern: "*.png", path: "output" }), true),
		).toEqual({
			name: "匹配文件",
			detail: "查找生成的海报",
			secondary: "output · *.png",
		});
	});

	it("extracts skill name and arguments for invoke_skill and maps semantic solar icons", () => {
		const skillBlock = block("invoke_skill", { name: "pdf", args: "extract tables" });
		expect(getToolSkillName(skillBlock)).toBe("pdf");
		expect(toolLabel(skillBlock, false)).toEqual({
			name: "invoke_skill",
			detail: "pdf · extract tables",
		});
		expect(toolIcon("invoke_skill")).toBe("icon-[solar--magic-stick-3-linear]");
		expect(toolIcon("mcp_github_list_prs")).toBe("icon-[solar--plug-circle-linear]");
		expect(toolIcon("bash")).toBe("icon-[solar--programming-linear]");
		expect(toolIcon("edit")).toBe("icon-[solar--pen-2-linear]");
		expect(toolIcon("write")).toBe("icon-[solar--document-add-linear]");
		expect(toolIcon("generate_image")).toBe("icon-[solar--gallery-add-linear]");
		expect(toolIcon("todo")).toBe("icon-[solar--checklist-minimalistic-linear]");
		expect(toolIcon("unknown_plugin_tool")).toBe("icon-[mdi--wrench-outline]");
	});
});
