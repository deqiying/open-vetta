import type { IpcRenderer } from "electron";
import type { DesktopApi } from "../api.js";
import { onIpcEvent } from "./helper.js";

export const SPEECH_INPUT_CHANNELS = {
	GET_STATUS: "vetta:speech-input:get-status",
	START: "vetta:speech-input:start",
	AUDIO: "vetta:speech-input:audio",
	STOP: "vetta:speech-input:stop",
	CANCEL: "vetta:speech-input:cancel",
	GET_MODEL_STATE: "vetta:speech-input:get-model-state",
	INSTALL_MODEL: "vetta:speech-input:install-model",
	CANCEL_MODEL_INSTALL: "vetta:speech-input:cancel-model-install",
	REMOVE_MODEL: "vetta:speech-input:remove-model",
	EVENT: "vetta:speech-input:event",
} as const;

export function createSpeechInputApi(ipc: IpcRenderer): Pick<DesktopApi, "speechInput"> {
	return {
		speechInput: {
			getStatus: () => ipc.invoke(SPEECH_INPUT_CHANNELS.GET_STATUS),
			start: () => ipc.invoke(SPEECH_INPUT_CHANNELS.START),
			pushAudio: (sessionId, samples) => ipc.send(SPEECH_INPUT_CHANNELS.AUDIO, sessionId, samples),
			stop: (sessionId) => ipc.invoke(SPEECH_INPUT_CHANNELS.STOP, sessionId),
			cancel: (sessionId) => ipc.invoke(SPEECH_INPUT_CHANNELS.CANCEL, sessionId),
			// 模型相关通道刻意不携带参数：下载地址、校验值与安装目录只由主进程清单决定。
			getModelState: () => ipc.invoke(SPEECH_INPUT_CHANNELS.GET_MODEL_STATE),
			installModel: () => ipc.invoke(SPEECH_INPUT_CHANNELS.INSTALL_MODEL),
			cancelModelInstall: () => ipc.invoke(SPEECH_INPUT_CHANNELS.CANCEL_MODEL_INSTALL),
			removeModel: () => ipc.invoke(SPEECH_INPUT_CHANNELS.REMOVE_MODEL),
			onEvent: (handler) => onIpcEvent(ipc, SPEECH_INPUT_CHANNELS.EVENT, handler),
		},
	};
}
