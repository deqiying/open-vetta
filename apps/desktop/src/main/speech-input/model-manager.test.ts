import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpeechModelState } from "../../preload/api-types/speech-input.js";
import type { AssetPackFetch } from "../asset-packs/pack-installer.js";
import type { SpeechModelDefinition, SpeechModelFileName } from "./model-catalog.js";
import { SPEECH_MODEL_INSTALL_RECORD, WINDOWS_ZIPFORMER_MODEL } from "./model-catalog.js";
import { SpeechModelManager, type SpeechModelManagerOptions } from "./model-manager.js";

/**
 * 用本地 HTTP 服务与小型校验夹具覆盖显式下载安装的完整流程：
 * 进度、原子发布、重复请求、取消、超时、损坏文件、部分下载与移除。
 */

const UPSTREAM_REVISION = "a65c41b60ff6b0a4da38b0e64eabf038861c2318";

interface FixtureFile {
	name: SpeechModelFileName;
	content: Buffer;
}

type RouteBehavior =
	| { kind: "ok" }
	| { kind: "body"; body: Buffer }
	| { kind: "status"; status: number }
	| { kind: "stall"; sendBytes: number };

const FIXTURE_FILES: FixtureFile[] = [
	{ name: "tokens.txt", content: Buffer.from("你 1\n好 2\n世 3\n界 4\n", "utf8") },
	{ name: "decoder.onnx", content: Buffer.alloc(64 * 1024, 7) },
];

const temporaryRoots: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
	for (const server of servers.splice(0)) {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function createModelRoot(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "vetta-speech-test-"));
	temporaryRoots.push(root);
	return join(root, "speech-models");
}

function sha256(content: Buffer): string {
	return createHash("sha256").update(content).digest("hex");
}

async function startModelServer(): Promise<{
	model: SpeechModelDefinition;
	requests: string[];
	routes: Map<string, RouteBehavior>;
}> {
	const requests: string[] = [];
	const routes = new Map<string, RouteBehavior>();
	const server = createServer((request, response) => {
		const name = (request.url ?? "/").slice(1);
		requests.push(name);
		const fixture = FIXTURE_FILES.find((file) => file.name === name);
		const behavior = routes.get(name) ?? { kind: "ok" };
		if (!fixture || behavior.kind === "status") {
			response.writeHead(behavior.kind === "status" ? behavior.status : 404);
			response.end();
			return;
		}
		if (behavior.kind === "stall") {
			response.writeHead(200, { "content-length": String(fixture.content.length) });
			response.write(fixture.content.subarray(0, behavior.sendBytes));
			return;
		}
		const body = behavior.kind === "body" ? behavior.body : fixture.content;
		response.writeHead(200, { "content-length": String(body.length) });
		response.end(body);
	});
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
	const { port } = server.address() as AddressInfo;
	const files = FIXTURE_FILES.map((file) => ({
		name: file.name,
		size: file.content.length,
		sha256: sha256(file.content),
		urls: [`http://127.0.0.1:${port}/${file.name}`],
	}));
	return {
		model: {
			id: "test-speech-model",
			sampleRate: 16_000,
			totalBytes: files.reduce((total, file) => total + file.size, 0),
			files,
		},
		requests,
		routes,
	};
}

function createManager(
	options: Pick<SpeechModelManagerOptions, "modelRoot" | "model"> & Partial<SpeechModelManagerOptions>,
): { manager: SpeechModelManager; states: SpeechModelState[] } {
	let tick = 0;
	const manager = new SpeechModelManager({
		platform: "win32",
		arch: "x64",
		// 每次进度回调都推进 1 秒，避免节流让断言依赖真实时间。
		now: () => {
			tick += 1_000;
			return tick;
		},
		timeouts: { responseMs: 2_000, idleMs: 2_000 },
		...options,
	});
	const states: SpeechModelState[] = [];
	manager.onStateChange((state) => states.push(state));
	return { manager, states };
}

async function listEntries(directory: string): Promise<string[]> {
	try {
		return (await readdir(directory)).sort();
	} catch {
		return [];
	}
}

/** 不可达的网络边界：记录任何下载请求的地址，并让请求失败。 */
function offlineNetwork(): { fetch: AssetPackFetch; requestedUrls: string[] } {
	const requestedUrls: string[] = [];
	return {
		requestedUrls,
		fetch: async (url) => {
			requestedUrls.push(url);
			throw new Error("network must not be used");
		},
	};
}

async function waitFor(condition: () => boolean): Promise<void> {
	await vi.waitFor(() => {
		if (!condition()) throw new Error("condition not met");
	});
}

describe("SpeechModelManager", () => {
	it("does not inspect model files when the build disables speech input", async () => {
		const manager = new SpeechModelManager({
			enabled: false,
			platform: "win32",
			arch: "x64",
			modelRoot: "Z:/path-that-must-not-be-read",
			model: WINDOWS_ZIPFORMER_MODEL,
		});

		await expect(manager.getStatus()).resolves.toEqual({
			supported: false,
			phase: "unsupported",
			modelId: WINDOWS_ZIPFORMER_MODEL.id,
		});
		await expect(manager.getModelState()).resolves.toMatchObject({ supported: false, phase: "unsupported" });
	});

	it("only reports support on Windows x64 and never downloads elsewhere", async () => {
		const modelRoot = await createModelRoot();
		const network = offlineNetwork();
		const manager = new SpeechModelManager({ platform: "darwin", arch: "arm64", modelRoot, fetch: network.fetch });

		await expect(manager.getStatus()).resolves.toMatchObject({
			supported: false,
			phase: "unsupported",
			errorCode: "unsupported-platform",
		});
		await expect(manager.install()).resolves.toMatchObject({ phase: "unsupported" });
		expect(network.requestedUrls).toEqual([]);
	});

	it("reports a missing model as downloadable without touching the network", async () => {
		const modelRoot = await createModelRoot();
		const network = offlineNetwork();
		const { manager } = createManager({ modelRoot, model: WINDOWS_ZIPFORMER_MODEL, fetch: network.fetch });

		await expect(manager.getStatus()).resolves.toMatchObject({ phase: "unavailable", errorCode: "model-missing" });
		await expect(manager.getModelState()).resolves.toEqual({
			supported: true,
			phase: "not-installed",
			modelId: WINDOWS_ZIPFORMER_MODEL.id,
			totalBytes: WINDOWS_ZIPFORMER_MODEL.totalBytes,
		});
		expect(network.requestedUrls).toEqual([]);
		expect(await listEntries(modelRoot)).toEqual([]);
	});

	it("downloads, verifies, and atomically publishes the model with progress", async () => {
		const modelRoot = await createModelRoot();
		const { model, requests } = await startModelServer();
		const { manager, states } = createManager({ modelRoot, model });

		const first = manager.install();
		const second = manager.install();
		expect(second).toBe(first);
		await expect(manager.getModelState()).resolves.toMatchObject({ phase: "downloading" });

		await expect(first).resolves.toMatchObject({ phase: "ready" });
		// 重复点击复用同一任务：每个文件只请求一次。
		expect(requests.sort()).toEqual(["decoder.onnx", "tokens.txt"]);

		const downloading = states.filter((state) => state.phase === "downloading");
		expect(downloading[0]).toMatchObject({ downloadedBytes: 0, totalBytes: model.totalBytes });
		expect(downloading.at(-1)).toMatchObject({ downloadedBytes: model.totalBytes });
		const progress = downloading.map((state) => state.downloadedBytes ?? 0);
		expect(progress).toEqual([...progress].sort((a, b) => a - b));
		expect(states.at(-1)).toMatchObject({ phase: "ready" });

		const modelDirectory = join(modelRoot, model.id);
		expect(await listEntries(modelRoot)).toEqual([model.id]);
		expect(await listEntries(modelDirectory)).toEqual(
			[SPEECH_MODEL_INSTALL_RECORD, "decoder.onnx", "tokens.txt"].sort(),
		);
		for (const file of FIXTURE_FILES) {
			expect(await readFile(join(modelDirectory, file.name))).toEqual(file.content);
		}
		await expect(manager.getStatus()).resolves.toMatchObject({ phase: "ready" });

		// 已就绪时再次安装不会访问网络。
		await expect(manager.install()).resolves.toMatchObject({ phase: "ready" });
		expect(requests).toHaveLength(2);
	});

	it("rejects a corrupted download, keeps nothing on disk, and succeeds on retry", async () => {
		const modelRoot = await createModelRoot();
		const { model, routes } = await startModelServer();
		const corrupted = Buffer.from(FIXTURE_FILES[1]?.content ?? []);
		corrupted[0] = 0;
		routes.set("decoder.onnx", { kind: "body", body: corrupted });
		const failures: unknown[] = [];
		const { manager } = createManager({ modelRoot, model, onInstallFailed: (error) => failures.push(error) });

		await expect(manager.install()).resolves.toMatchObject({ phase: "failed", errorCode: "integrity" });
		expect(failures).toEqual([expect.objectContaining({ code: "integrity" })]);
		expect(await listEntries(modelRoot)).toEqual([]);
		await expect(manager.getStatus()).resolves.toMatchObject({ errorCode: "model-missing" });

		routes.delete("decoder.onnx");
		await expect(manager.install()).resolves.toMatchObject({ phase: "ready" });
	});

	it("stops reading when the source sends more bytes than the manifest allows", async () => {
		const modelRoot = await createModelRoot();
		const { model, routes } = await startModelServer();
		routes.set("tokens.txt", {
			kind: "body",
			body: Buffer.concat([FIXTURE_FILES[0]?.content ?? Buffer.alloc(0), Buffer.alloc(1024)]),
		});
		const { manager } = createManager({ modelRoot, model });

		await expect(manager.install()).resolves.toMatchObject({ phase: "failed", errorCode: "integrity" });
		expect(await listEntries(modelRoot)).toEqual([]);
	});

	it("maps HTTP failures to a retryable network error", async () => {
		const modelRoot = await createModelRoot();
		const { model, routes } = await startModelServer();
		routes.set("tokens.txt", { kind: "status", status: 503 });
		const { manager } = createManager({ modelRoot, model });

		await expect(manager.install()).resolves.toMatchObject({ phase: "failed", errorCode: "network" });
		expect(await listEntries(modelRoot)).toEqual([]);
	});

	it("times out a stalled download and discards the partial file", async () => {
		const modelRoot = await createModelRoot();
		const { model, routes } = await startModelServer();
		routes.set("decoder.onnx", { kind: "stall", sendBytes: 1024 });
		const { manager } = createManager({ modelRoot, model, timeouts: { responseMs: 2_000, idleMs: 150 } });

		await expect(manager.install()).resolves.toMatchObject({ phase: "failed", errorCode: "timeout" });
		expect(await listEntries(modelRoot)).toEqual([]);
	});

	it("cancels an in-flight download back to the installable state", async () => {
		const modelRoot = await createModelRoot();
		const { model, routes } = await startModelServer();
		routes.set("decoder.onnx", { kind: "stall", sendBytes: 1024 });
		const { manager, states } = createManager({ modelRoot, model });

		const installation = manager.install();
		await waitFor(() =>
			states.some((state) => (state.downloadedBytes ?? 0) > (FIXTURE_FILES[0]?.content.length ?? 0)),
		);

		await expect(manager.cancelInstall()).resolves.toMatchObject({ phase: "not-installed" });
		await expect(installation).resolves.toMatchObject({ phase: "not-installed" });
		const final = await manager.getModelState();
		expect(final.errorCode).toBeUndefined();
		expect(await listEntries(modelRoot)).toEqual([]);
	});

	it("treats a model that does not match the current manifest as damaged and replaces it", async () => {
		const modelRoot = await createModelRoot();
		const { model } = await startModelServer();
		const modelDirectory = join(modelRoot, model.id);
		await mkdir(modelDirectory, { recursive: true });
		for (const file of FIXTURE_FILES) await writeFile(join(modelDirectory, file.name), file.content);
		await writeFile(
			join(modelDirectory, SPEECH_MODEL_INSTALL_RECORD),
			JSON.stringify({ id: model.id, files: [{ name: "tokens.txt", size: 1, sha256: "0".repeat(64) }] }),
		);
		const { manager } = createManager({ modelRoot, model });

		await expect(manager.getStatus()).resolves.toMatchObject({ phase: "unavailable", errorCode: "model-invalid" });
		await expect(manager.getModelState()).resolves.toMatchObject({ phase: "not-installed", damaged: true });

		await expect(manager.install()).resolves.toMatchObject({ phase: "ready" });
		expect(await listEntries(modelRoot)).toEqual([model.id]);
	});

	it("never treats leftovers from an interrupted install as installed, and cleans them up", async () => {
		const modelRoot = await createModelRoot();
		const { model } = await startModelServer();
		const leftover = join(modelRoot, `.${model.id}.download-crashed`);
		await mkdir(leftover, { recursive: true });
		for (const file of FIXTURE_FILES) await writeFile(join(leftover, file.name), file.content);
		const { manager } = createManager({ modelRoot, model });

		await expect(manager.getModelState()).resolves.toMatchObject({ phase: "not-installed" });
		await expect(manager.install()).resolves.toMatchObject({ phase: "ready" });
		expect(await listEntries(modelRoot)).toEqual([model.id]);
	});

	it("removes an installed model so it must be downloaded again", async () => {
		const modelRoot = await createModelRoot();
		const { model } = await startModelServer();
		const { manager, states } = createManager({ modelRoot, model });
		await manager.install();

		await expect(manager.remove()).resolves.toMatchObject({ phase: "not-installed" });
		expect(states.at(-1)).toMatchObject({ phase: "not-installed" });
		expect(await listEntries(modelRoot)).toEqual([]);
		await expect(manager.getStatus()).resolves.toMatchObject({ errorCode: "model-missing" });
	});

	it("keeps the catalog total in sync with its files and pins the upstream revision", () => {
		expect(WINDOWS_ZIPFORMER_MODEL.totalBytes).toBe(
			WINDOWS_ZIPFORMER_MODEL.files.reduce((total, file) => total + file.size, 0),
		);
		for (const file of WINDOWS_ZIPFORMER_MODEL.files) {
			expect(file.urls).toEqual([
				`https://huggingface.co/csukuangfj/${WINDOWS_ZIPFORMER_MODEL.id}/resolve/${UPSTREAM_REVISION}/${file.name}`,
			]);
			expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
		}
	});
});
