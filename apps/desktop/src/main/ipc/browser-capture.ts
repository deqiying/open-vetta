import { ipcMain, type WebContents } from "electron";
import { type BrowserCaptureHostPort, BrowserCaptureService } from "../browser-capture/capture-service.js";

export function registerBrowserCaptureIpc(owner: WebContents, host: BrowserCaptureHostPort): () => void {
	const service = new BrowserCaptureService(host);
	const channels = ["inspect", "capture", "scroll"] as const;
	for (const action of channels) {
		ipcMain.handle(`vetta:browser-capture:${action}`, (event, target: unknown, input: unknown) => {
			if (event.sender !== owner || event.senderFrame !== owner.mainFrame) {
				throw new Error("Untrusted browser capture caller");
			}
			return service[action](target, input);
		});
	}
	return () => {
		for (const action of channels) ipcMain.removeHandler(`vetta:browser-capture:${action}`);
	};
}
