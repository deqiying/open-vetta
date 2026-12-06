import { createHash, randomUUID } from "node:crypto";
import { type FileHandle, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SpeechModelInstallErrorCode } from "../../preload/api-types/speech-input.js";
import type { SpeechModelDefinition, SpeechModelFile } from "./model-catalog.js";

/** 已发布目录内的安装记录；只有与当前清单逐项一致时，目录才被视为可用模型。 */
export const SPEECH_MODEL_INSTALL_RECORD = ".vetta-speech-model.json";

export type SpeechModelFetch = (url: string, init: { signal: AbortSignal; redirect: "follow" }) => Promise<Response>;

export type SpeechModelInstallFailure = SpeechModelInstallErrorCode | "cancelled";

export class SpeechModelInstallError extends Error {
	constructor(
		readonly code: SpeechModelInstallFailure,
		message: string,
		options?: { cause?: unknown },
	) {
		super(message, options);
		this.name = "SpeechModelInstallError";
	}
}

export interface SpeechModelDownloadTimeouts {
	/** 发起请求到收到响应头的上限。 */
	responseMs: number;
	/** 两次收到数据之间的上限；大文件按流量持续推进，不设置总时长上限。 */
	idleMs: number;
}

export const DEFAULT_SPEECH_MODEL_TIMEOUTS: SpeechModelDownloadTimeouts = {
	responseMs: 30_000,
	idleMs: 30_000,
};

export interface InstallSpeechModelOptions {
	model: SpeechModelDefinition;
	modelRoot: string;
	fetch: SpeechModelFetch;
	signal: AbortSignal;
	timeouts: SpeechModelDownloadTimeouts;
	/** 已下载的累计字节数（跨所有文件）。 */
	onProgress: (downloadedBytes: number) => void;
}

interface SpeechModelInstallRecord {
	id: string;
	files: { name: string; size: number; sha256: string }[];
}

export type SpeechModelDiskState = "ready" | "missing" | "invalid";

function installRecordFor(model: SpeechModelDefinition): SpeechModelInstallRecord {
	return {
		id: model.id,
		files: model.files.map(({ name, size, sha256 }) => ({ name, size, sha256 })),
	};
}

function stagingPrefix(model: SpeechModelDefinition): string {
	return `.${model.id}.`;
}

function isNodeError(error: unknown, ...codes: string[]): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		typeof (error as { code: unknown }).code === "string" &&
		codes.includes((error as { code: string }).code)
	);
}

async function storageStep<T>(description: string, operation: () => Promise<T>): Promise<T> {
	try {
		return await operation();
	} catch (error) {
		if (error instanceof SpeechModelInstallError) throw error;
		throw new SpeechModelInstallError("storage", `Failed to ${description}`, { cause: error });
	}
}

/**
 * 只读检查已发布目录：安装记录与当前清单一致、且每个文件长度正确才算就绪。
 * SHA-256 已在发布前校验，这里不重复对 160 MiB 文件做全量哈希。
 */
export async function inspectSpeechModelDirectory(
	model: SpeechModelDefinition,
	modelDirectory: string,
): Promise<SpeechModelDiskState> {
	try {
		const info = await stat(modelDirectory);
		if (!info.isDirectory()) return "invalid";
	} catch (error) {
		return isNodeError(error, "ENOENT", "ENOTDIR") ? "missing" : "invalid";
	}

	try {
		const record: unknown = JSON.parse(await readFile(join(modelDirectory, SPEECH_MODEL_INSTALL_RECORD), "utf8"));
		if (JSON.stringify(record) !== JSON.stringify(installRecordFor(model))) return "invalid";
		const fileStats = await Promise.all(model.files.map((file) => stat(join(modelDirectory, file.name))));
		return fileStats.every((info, index) => info.isFile() && info.size === model.files[index]?.size)
			? "ready"
			: "invalid";
	} catch {
		return "invalid";
	}
}

/**
 * 清理上次未完成的临时目录或待删除目录（例如安装中进程被结束）。
 * 这些目录名带有前缀点与随机后缀，永远不会被识别宿主当作已安装模型读取。
 */
export async function removeStaleSpeechModelEntries(model: SpeechModelDefinition, modelRoot: string): Promise<void> {
	let entries: string[];
	try {
		entries = await readdir(modelRoot);
	} catch (error) {
		if (isNodeError(error, "ENOENT")) return;
		throw error;
	}
	const prefix = stagingPrefix(model);
	await Promise.all(
		entries
			.filter((entry) => entry.startsWith(prefix))
			.map((entry) => rm(join(modelRoot, entry), { recursive: true, force: true, maxRetries: 3 })),
	);
}

/** 把目录原子地移出发布位置；Windows 上被占用的文件会让 rename 短暂失败，因此有限重试。 */
export async function retireSpeechModelDirectory(model: SpeechModelDefinition, modelRoot: string): Promise<void> {
	const directory = join(modelRoot, model.id);
	const retired = join(modelRoot, `${stagingPrefix(model)}retired-${randomUUID()}`);
	for (let attempt = 0; ; attempt += 1) {
		try {
			await rename(directory, retired);
			break;
		} catch (error) {
			if (isNodeError(error, "ENOENT")) return;
			if (attempt >= 4 || !isNodeError(error, "EBUSY", "EPERM", "EACCES")) throw error;
			await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
		}
	}
	await rm(retired, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}

async function downloadFile(
	file: SpeechModelFile,
	target: string,
	options: InstallSpeechModelOptions,
	onChunk: (bytes: number) => void,
): Promise<void> {
	const { signal, timeouts } = options;
	if (signal.aborted) throw new SpeechModelInstallError("cancelled", "Speech model installation cancelled");

	const controller = new AbortController();
	let timedOut = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const arm = (ms: number): void => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, ms);
	};
	const forwardAbort = (): void => controller.abort();
	signal.addEventListener("abort", forwardAbort, { once: true });

	let handle: FileHandle | null = null;
	let reader: { cancel(): Promise<void> } | null = null;
	try {
		arm(timeouts.responseMs);
		const response = await options.fetch(file.url, { signal: controller.signal, redirect: "follow" });
		if (!response.ok || !response.body) {
			throw new SpeechModelInstallError("network", `Unexpected HTTP ${response.status} for ${file.name}`);
		}

		handle = await storageStep(`create ${file.name}`, () => open(target, "wx"));
		const hash = createHash("sha256");
		let received = 0;
		const streamReader = response.body.getReader();
		reader = streamReader;
		for (;;) {
			arm(timeouts.idleMs);
			const { done, value } = await streamReader.read();
			if (done) break;
			const chunk: Uint8Array = value;
			received += chunk.byteLength;
			// 上限按清单长度执行：源返回的数据多于清单时立即中止，避免无界写盘。
			if (received > file.size) {
				throw new SpeechModelInstallError("integrity", `${file.name} exceeds the expected size`);
			}
			hash.update(chunk);
			const writable = handle;
			await storageStep(`write ${file.name}`, () => writable.write(chunk));
			onChunk(chunk.byteLength);
		}
		if (received !== file.size) {
			throw new SpeechModelInstallError("integrity", `${file.name} size mismatch (${received}/${file.size})`);
		}
		if (hash.digest("hex") !== file.sha256) {
			throw new SpeechModelInstallError("integrity", `${file.name} checksum mismatch`);
		}
		const writable = handle;
		await storageStep(`flush ${file.name}`, () => writable.sync());
	} catch (error) {
		await reader?.cancel().catch(() => undefined);
		if (signal.aborted) {
			throw new SpeechModelInstallError("cancelled", "Speech model installation cancelled", { cause: error });
		}
		if (timedOut)
			throw new SpeechModelInstallError("timeout", `Timed out downloading ${file.name}`, { cause: error });
		if (error instanceof SpeechModelInstallError) throw error;
		throw new SpeechModelInstallError("network", `Failed to download ${file.name}`, { cause: error });
	} finally {
		clearTimeout(timer);
		signal.removeEventListener("abort", forwardAbort);
		controller.abort();
		await handle?.close().catch(() => undefined);
	}
}

/**
 * 下载清单中的全部文件到安装目录旁的临时目录，逐个校验长度与 SHA-256，
 * 全部通过后再以 rename 发布完整目录。任何失败或取消都会删除临时目录，
 * 不会让部分下载成为已安装模型。
 */
export async function installSpeechModel(options: InstallSpeechModelOptions): Promise<void> {
	const { model, modelRoot } = options;
	await storageStep("prepare the speech model directory", async () => {
		await mkdir(modelRoot, { recursive: true });
		await removeStaleSpeechModelEntries(model, modelRoot);
	});

	const staging = join(modelRoot, `${stagingPrefix(model)}download-${randomUUID()}`);
	await storageStep("create the staging directory", () => mkdir(staging));
	try {
		let downloaded = 0;
		options.onProgress(0);
		for (const file of model.files) {
			await downloadFile(file, join(staging, file.name), options, (bytes) => {
				downloaded += bytes;
				options.onProgress(downloaded);
			});
		}
		await storageStep("write the install record", () =>
			writeFile(join(staging, SPEECH_MODEL_INSTALL_RECORD), JSON.stringify(installRecordFor(model)), "utf8"),
		);
		if (options.signal.aborted) throw new SpeechModelInstallError("cancelled", "Speech model installation cancelled");
		await storageStep("publish the speech model", async () => {
			// 走到这里时现有目录一定不是有效安装（有效时不会发起安装），先移走再发布。
			await retireSpeechModelDirectory(model, modelRoot);
			await rename(staging, join(modelRoot, model.id));
		});
	} catch (error) {
		await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
		throw error;
	}
}
