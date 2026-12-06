// @vitest-environment jsdom
/**
 * 设置 → 环境 → 语音输入：查看离线语音模型状态，下载、取消、重试与移除。
 */
import type { DesktopApi, DesktopSpeechInputApi, SpeechInputEvent, SpeechModelState } from "@preload/api";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ speechEnabled: true }));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@shared/lib/platform", () => ({ isWindows: true }));
vi.mock("@/shared/feature-flags", () => ({ isSpeechInputBuildEnabled: () => flags.speechEnabled }));

const { SpeechInputSettings } = await import("./SpeechInputSettings");

const MODEL_BASE = { supported: true, modelId: "test-model", totalBytes: 100 };
const NOT_INSTALLED: SpeechModelState = { ...MODEL_BASE, phase: "not-installed" };
const READY_MODEL: SpeechModelState = { ...MODEL_BASE, phase: "ready" };

/**
 * 记录渲染进程发往主进程的语音请求；`modelStates` 与 `removeFailures` 依次决定主进程的应答，
 * 测试据此断言「打开页面不联网」「点击才下载」等用户可观察的边界行为。
 */
function createFakeSpeechInput() {
	const listeners = new Set<(event: SpeechInputEvent) => void>();
	const requests: string[] = [];
	const modelStates: SpeechModelState[] = [];
	const removeFailures: Error[] = [];
	const unused = async (): Promise<never> => {
		throw new Error("unexpected speech recognition request");
	};
	const api: DesktopSpeechInputApi = {
		getStatus: unused,
		start: unused,
		pushAudio: () => undefined,
		stop: unused,
		cancel: unused,
		getModelState: async () => {
			requests.push("getModelState");
			return modelStates.shift() ?? NOT_INSTALLED;
		},
		installModel: () => {
			requests.push("installModel");
			// 下载保持进行中，进度由 model 事件推进。
			return new Promise<SpeechModelState>(() => undefined);
		},
		cancelModelInstall: async () => {
			requests.push("cancelModelInstall");
			return NOT_INSTALLED;
		},
		removeModel: async () => {
			requests.push("removeModel");
			const failure = removeFailures.shift();
			if (failure) throw failure;
			return NOT_INSTALLED;
		},
		onEvent: (handler) => {
			requests.push("subscribe");
			listeners.add(handler);
			return () => listeners.delete(handler);
		},
	};
	const emit = (event: SpeechInputEvent): void => {
		for (const listener of listeners) listener(event);
	};
	return { api, requests, modelStates, removeFailures, emit };
}

describe("SpeechInputSettings", () => {
	let fake: ReturnType<typeof createFakeSpeechInput>;

	beforeEach(() => {
		flags.speechEnabled = true;
		fake = createFakeSpeechInput();
		Object.defineProperty(window, "vetta", {
			configurable: true,
			value: { speechInput: fake.api } as unknown as DesktopApi,
		});
	});

	it("downloads on request, shows progress, then removes the installed model", async () => {
		const user = userEvent.setup();
		render(<SpeechInputSettings />);

		expect(await screen.findByText("speechModel.states.notInstalled")).toBeTruthy();
		// 打开设置页只读取本地状态，不会开始下载。
		expect(fake.requests).toEqual(["subscribe", "getModelState"]);

		await user.click(screen.getByRole("button", { name: "speechModel.actions.download" }));
		expect(fake.requests).toEqual(["subscribe", "getModelState", "installModel"]);
		expect(screen.getByRole("progressbar")).toBeTruthy();

		act(() => fake.emit({ type: "model", state: { ...MODEL_BASE, phase: "downloading", downloadedBytes: 25 } }));
		expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("25");

		act(() => fake.emit({ type: "model", state: READY_MODEL }));
		expect(screen.getByText("speechModel.states.ready")).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "speechModel.actions.remove" }));
		expect(await screen.findByRole("button", { name: "speechModel.actions.download" })).toBeTruthy();
		expect(fake.requests).toEqual(["subscribe", "getModelState", "installModel", "removeModel"]);
	});

	it("offers a re-download for a damaged model and reports a failed removal", async () => {
		const user = userEvent.setup();
		fake.modelStates.push({ ...NOT_INSTALLED, damaged: true });
		render(<SpeechInputSettings />);

		expect(await screen.findByText("speechModel.states.damaged")).toBeTruthy();
		expect(screen.getByRole("button", { name: "speechModel.actions.redownload" })).toBeTruthy();

		act(() => fake.emit({ type: "model", state: READY_MODEL }));
		fake.removeFailures.push(new Error("EBUSY"));
		fake.modelStates.push(READY_MODEL);
		await user.click(screen.getByRole("button", { name: "speechModel.actions.remove" }));

		expect((await screen.findByRole("alert")).textContent).toBe("speechModel.errors.action");
		expect(screen.getByText("speechModel.states.ready")).toBeTruthy();
		// 移除失败后重新读取主进程的实际状态，而不是保留乐观结果。
		expect(fake.requests.slice(-2)).toEqual(["removeModel", "getModelState"]);
	});

	it("renders nothing and makes no IPC calls when the build disables speech input", () => {
		flags.speechEnabled = false;
		const { container } = render(<SpeechInputSettings />);

		expect(container.textContent).toBe("");
		expect(fake.requests).toEqual([]);
	});
});
