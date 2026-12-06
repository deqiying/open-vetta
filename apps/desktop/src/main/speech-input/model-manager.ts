import { join } from "node:path";
import type {
	SpeechInputStatus,
	SpeechModelInstallErrorCode,
	SpeechModelState,
} from "../../preload/api-types/speech-input.js";
import { type SpeechModelDefinition, WINDOWS_ZIPFORMER_MODEL } from "./model-catalog.js";
import {
	DEFAULT_SPEECH_MODEL_TIMEOUTS,
	inspectSpeechModelDirectory,
	installSpeechModel,
	retireSpeechModelDirectory,
	type SpeechModelDiskState,
	type SpeechModelDownloadTimeouts,
	type SpeechModelFetch,
	SpeechModelInstallError,
} from "./model-installer.js";

const PROGRESS_EVENT_INTERVAL_MS = 250;

export interface SpeechModelManagerOptions {
	platform?: NodeJS.Platform;
	arch?: string;
	enabled?: boolean;
	/** 用户数据目录下的模型根目录，例如 `~/.vetta/speech-models`。 */
	modelRoot: string;
	model?: SpeechModelDefinition;
	fetch?: SpeechModelFetch;
	timeouts?: SpeechModelDownloadTimeouts;
	now?: () => number;
	onInstallFailed?: (error: unknown) => void;
}

interface ActiveInstallation {
	controller: AbortController;
	downloadedBytes: number;
	promise: Promise<SpeechModelState>;
}

/**
 * 离线语音模型的唯一状态所有者：检查用户目录中的安装、执行显式下载、取消与移除。
 *
 * 只有 {@link install} 会访问网络；状态查询只读本地文件。同一模型同一时刻只运行一个安装任务。
 */
export class SpeechModelManager {
	private readonly platform: NodeJS.Platform;
	private readonly arch: string;
	private readonly enabled: boolean;
	private readonly model: SpeechModelDefinition;
	private readonly modelRoot: string;
	private readonly fetchModel: SpeechModelFetch;
	private readonly timeouts: SpeechModelDownloadTimeouts;
	private readonly now: () => number;
	private readonly onInstallFailed: (error: unknown) => void;
	private readonly listeners = new Set<(state: SpeechModelState) => void>();
	private installation: ActiveInstallation | null = null;
	private failure: SpeechModelInstallErrorCode | null = null;
	private lastProgressEventAt = Number.NEGATIVE_INFINITY;

	constructor(options: SpeechModelManagerOptions) {
		this.platform = options.platform ?? process.platform;
		this.arch = options.arch ?? process.arch;
		this.enabled = options.enabled ?? true;
		this.modelRoot = options.modelRoot;
		this.model = options.model ?? WINDOWS_ZIPFORMER_MODEL;
		this.fetchModel = options.fetch ?? ((url, init) => fetch(url, init));
		this.timeouts = options.timeouts ?? DEFAULT_SPEECH_MODEL_TIMEOUTS;
		this.now = options.now ?? Date.now;
		this.onInstallFailed = options.onInstallFailed ?? (() => undefined);
	}

	get supported(): boolean {
		return this.enabled && this.platform === "win32" && this.arch === "x64";
	}

	get modelDirectory(): string {
		return join(this.modelRoot, this.model.id);
	}

	onStateChange(listener: (state: SpeechModelState) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async getStatus(): Promise<SpeechInputStatus> {
		if (!this.enabled) return this.inputStatus("unsupported");
		if (!this.supported) return this.inputStatus("unsupported", "unsupported-platform");

		const disk = await this.inspect();
		if (disk === "ready") return this.inputStatus("ready");
		return this.inputStatus("unavailable", disk === "invalid" ? "model-invalid" : "model-missing");
	}

	async getModelState(): Promise<SpeechModelState> {
		if (!this.supported) return this.modelState("unsupported");
		if (this.installation) return this.downloadingState(this.installation);

		const disk = await this.inspect();
		if (disk === "ready") return this.modelState("ready");
		const damaged = disk === "invalid";
		if (this.failure)
			return { ...this.modelState("failed"), errorCode: this.failure, ...(damaged ? { damaged } : {}) };
		return { ...this.modelState("not-installed"), ...(damaged ? { damaged } : {}) };
	}

	/** 显式安装；重复调用复用进行中的任务，已就绪时不访问网络。 */
	install(): Promise<SpeechModelState> {
		if (!this.supported) return this.getModelState();
		if (this.installation) return this.installation.promise;

		const installation: ActiveInstallation = {
			controller: new AbortController(),
			downloadedBytes: 0,
			promise: Promise.resolve(this.modelState("downloading")),
		};
		this.installation = installation;
		installation.promise = this.runInstallation(installation);
		return installation.promise;
	}

	/** 取消进行中的安装；状态回到未安装或原来的就绪状态，不记为失败。 */
	async cancelInstall(): Promise<SpeechModelState> {
		const installation = this.installation;
		if (!installation) return this.getModelState();
		installation.controller.abort();
		return installation.promise;
	}

	/**
	 * 移除已安装模型。调用方必须先释放正在读取模型的识别宿主。
	 * 目录先被原子地移出发布位置，因此即使后续清理失败也不会留下“半个已安装模型”。
	 */
	async remove(): Promise<SpeechModelState> {
		if (this.installation) await this.cancelInstall();
		this.failure = null;
		if (this.supported) await retireSpeechModelDirectory(this.model, this.modelRoot);
		const state = await this.getModelState();
		this.emit(state);
		return state;
	}

	dispose(): void {
		this.installation?.controller.abort();
		this.listeners.clear();
	}

	private async runInstallation(installation: ActiveInstallation): Promise<SpeechModelState> {
		try {
			if ((await this.inspect()) === "ready") return await this.settle(installation);
			this.failure = null;
			this.lastProgressEventAt = Number.NEGATIVE_INFINITY;
			this.emit(this.downloadingState(installation));
			await installSpeechModel({
				model: this.model,
				modelRoot: this.modelRoot,
				fetch: this.fetchModel,
				signal: installation.controller.signal,
				timeouts: this.timeouts,
				onProgress: (downloadedBytes) => {
					installation.downloadedBytes = downloadedBytes;
					this.emitProgress(installation);
				},
			});
		} catch (error) {
			const code = error instanceof SpeechModelInstallError ? error.code : "storage";
			if (code !== "cancelled") {
				this.failure = code;
				this.onInstallFailed(error);
			}
		}
		return this.settle(installation);
	}

	private async settle(installation: ActiveInstallation): Promise<SpeechModelState> {
		if (this.installation === installation) this.installation = null;
		const state = await this.getModelState();
		this.emit(state);
		return state;
	}

	private emitProgress(installation: ActiveInstallation): void {
		const now = this.now();
		const complete = installation.downloadedBytes >= this.model.totalBytes;
		if (!complete && now - this.lastProgressEventAt < PROGRESS_EVENT_INTERVAL_MS) return;
		this.lastProgressEventAt = now;
		this.emit(this.downloadingState(installation));
	}

	private emit(state: SpeechModelState): void {
		for (const listener of this.listeners) listener(state);
	}

	private inspect(): Promise<SpeechModelDiskState> {
		return inspectSpeechModelDirectory(this.model, this.modelDirectory);
	}

	private downloadingState(installation: ActiveInstallation): SpeechModelState {
		return { ...this.modelState("downloading"), downloadedBytes: installation.downloadedBytes };
	}

	private modelState(phase: SpeechModelState["phase"]): SpeechModelState {
		return {
			supported: this.supported,
			phase,
			modelId: this.model.id,
			totalBytes: this.model.totalBytes,
		};
	}

	private inputStatus(
		phase: SpeechInputStatus["phase"],
		errorCode?: SpeechInputStatus["errorCode"],
	): SpeechInputStatus {
		return {
			supported: this.supported,
			phase,
			modelId: this.model.id,
			...(errorCode ? { errorCode } : {}),
		};
	}
}
