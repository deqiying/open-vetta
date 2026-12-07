import type { IpcRenderer } from "electron";
import type { BrowserCaptureApi } from "../../shared/browser-capture.js";

export function createBrowserCaptureApi(ipc: IpcRenderer): { browserCapture: BrowserCaptureApi } {
	return {
		browserCapture: {
			inspect: (target, point) => ipc.invoke("vetta:browser-capture:inspect", target, point),
			capture: (target, url) => ipc.invoke("vetta:browser-capture:capture", target, url),
			scroll: (target, delta) => ipc.invoke("vetta:browser-capture:scroll", target, delta),
		},
	};
}
