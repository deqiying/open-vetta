import { describe, expect, it } from "vitest";
import {
	filterVisibleSettingsTabs,
	getSettingsSectionsByTab,
	SETTINGS_TABS,
	type SettingsTabVisibilityContext,
} from "./registry";

const BASE: SettingsTabVisibilityContext = {
	isMac: false,
	isWindows: false,
};

function visibleKeys(context: Partial<SettingsTabVisibilityContext>): string[] {
	return filterVisibleSettingsTabs(SETTINGS_TABS, { ...BASE, ...context }).map((tab) => tab.key);
}

describe("设置标签可见性", () => {
	it("远程连接在所有平台上出现", () => {
		expect(visibleKeys({ isWindows: true })).toContain("remote");
		expect(visibleKeys({ isMac: true })).toContain("remote");
		expect(visibleKeys({})).toContain("remote");
	});

	it("macOnly 标签仅在 Mac 上出现", () => {
		expect(visibleKeys({ isMac: true })).toEqual(expect.arrayContaining(["appshot", "permissions"]));
		expect(visibleKeys({ isWindows: true })).not.toContain("appshot");
		expect(visibleKeys({ isWindows: true })).not.toContain("permissions");
	});

	it("无平台限制的标签在任何平台都可见", () => {
		for (const context of [{ isMac: true }, { isWindows: true }, {}]) {
			expect(visibleKeys(context)).toEqual(expect.arrayContaining(["general", "appearance", "models"]));
		}
	});
});

describe("插件配置已迁出设置", () => {
	it("设置标签列表不再包含 extensions", () => {
		expect(SETTINGS_TABS.map((tab) => tab.key)).not.toContain("extensions");
	});
});

describe("应用环境分区", () => {
	it("只有运行时与开发工具两个分区，不再提供镜像源", () => {
		expect(getSettingsSectionsByTab("environment").map((section) => section.id)).toEqual([
			"environment-runtime",
			"environment-tools",
		]);
	});
});
