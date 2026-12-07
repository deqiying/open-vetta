import { ipcMain, type WebContents } from "electron";
import { z } from "zod";
import {
	browserCreateTabInputSchema,
	browserNavigateInputSchema,
	browserNavigationActionSchema,
	browserPresentationInputSchema,
} from "../../shared/builtin-browser.js";
import type { BuiltinBrowserHost } from "../builtin-browser/browser-host.js";

export const BUILTIN_BROWSER_EVENT_CHANNEL = "vetta:builtin-browser:event";

const workspaceIdSchema = z.string().min(1);
const tabTargetSchema = z.object({
	workspaceId: z.string().min(1),
	tabId: z.string().min(1),
});
const tabActionSchema = tabTargetSchema.extend({
	action: browserNavigationActionSchema,
});
const tabMuteSchema = tabTargetSchema.extend({
	muted: z.boolean(),
});

function assertTrustedSender(owner: WebContents, event: Electron.IpcMainInvokeEvent): void {
	if (event.sender !== owner || event.senderFrame !== owner.mainFrame) {
		throw new Error("Untrusted built-in browser caller");
	}
}

export function registerBuiltinBrowserIpc(owner: WebContents, host: BuiltinBrowserHost): () => void {
	const channels = [
		"vetta:builtin-browser:list-tabs",
		"vetta:builtin-browser:create-tab",
		"vetta:builtin-browser:close-tab",
		"vetta:builtin-browser:select-tab",
		"vetta:builtin-browser:navigate",
		"vetta:builtin-browser:action",
		"vetta:builtin-browser:set-audio-muted",
		"vetta:builtin-browser:open-external",
		"vetta:builtin-browser:set-presentation",
		"vetta:builtin-browser:hide-presentation",
		"vetta:builtin-browser:capture-snapshot",
	] as const;

	ipcMain.handle("vetta:builtin-browser:list-tabs", (event, workspaceId: unknown) => {
		assertTrustedSender(owner, event);
		return host.listTabs(workspaceIdSchema.parse(workspaceId));
	});
	ipcMain.handle("vetta:builtin-browser:create-tab", (event, input: unknown) => {
		assertTrustedSender(owner, event);
		return host.createTab(browserCreateTabInputSchema.parse(input));
	});
	ipcMain.handle("vetta:builtin-browser:close-tab", (event, target: unknown) => {
		assertTrustedSender(owner, event);
		const { workspaceId, tabId } = tabTargetSchema.parse(target);
		return host.closeTab(workspaceId, tabId);
	});
	ipcMain.handle("vetta:builtin-browser:select-tab", (event, target: unknown) => {
		assertTrustedSender(owner, event);
		const { workspaceId, tabId } = tabTargetSchema.parse(target);
		return host.selectTab(workspaceId, tabId);
	});
	ipcMain.handle("vetta:builtin-browser:navigate", (event, input: unknown) => {
		assertTrustedSender(owner, event);
		return host.navigate(browserNavigateInputSchema.parse(input));
	});
	ipcMain.handle("vetta:builtin-browser:action", (event, input: unknown) => {
		assertTrustedSender(owner, event);
		const { workspaceId, tabId, action } = tabActionSchema.parse(input);
		host.action(workspaceId, tabId, action);
	});
	ipcMain.handle("vetta:builtin-browser:set-audio-muted", (event, input: unknown) => {
		assertTrustedSender(owner, event);
		const { workspaceId, tabId, muted } = tabMuteSchema.parse(input);
		return host.setAudioMuted(workspaceId, tabId, muted);
	});
	ipcMain.handle("vetta:builtin-browser:open-external", (event, target: unknown) => {
		assertTrustedSender(owner, event);
		const { workspaceId, tabId } = tabTargetSchema.parse(target);
		host.openExternal(workspaceId, tabId);
	});
	ipcMain.handle("vetta:builtin-browser:set-presentation", (event, input: unknown) => {
		assertTrustedSender(owner, event);
		host.setPresentation(browserPresentationInputSchema.parse(input));
	});
	ipcMain.handle("vetta:builtin-browser:hide-presentation", (event) => {
		assertTrustedSender(owner, event);
		host.hidePresentation();
	});
	ipcMain.handle("vetta:builtin-browser:capture-snapshot", (event, target: unknown) => {
		assertTrustedSender(owner, event);
		const { workspaceId, tabId } = tabTargetSchema.parse(target);
		return host.captureFrozenFrame(workspaceId, tabId, "jpeg");
	});

	const unsubscribe = host.onEvent((payload) => {
		if (!owner.isDestroyed()) {
			owner.send(BUILTIN_BROWSER_EVENT_CHANNEL, payload);
		}
	});

	return () => {
		unsubscribe();
		for (const channel of channels) {
			ipcMain.removeHandler(channel);
		}
	};
}
