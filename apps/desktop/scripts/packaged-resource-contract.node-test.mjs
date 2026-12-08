import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyPackagedResourcesForContext } from "./after-pack.mjs";
import {
	CLI_BUNDLE_RELATIVE_PATH,
	CLI_LAUNCHER_MAX_BYTES,
	cliLauncherRelativePath,
	findForbiddenExtraResources,
	findPackagedResourceViolations,
	readAsarHeader,
	resolvePackagedResourcesDir,
	resolvePlatformTagFromBuilderContext,
} from "./packaged-resource-contract.mjs";

const SHERPA = "sherpa-onnx-win-x64";
// builder-util Arch 枚举值。
const X64 = 1;
const ARM64 = 3;

/** 按 asar 的 Pickle 布局写出只有头部的归档，足以覆盖头部解析与路径查找。 */
function writeAsar(path, header) {
	const json = Buffer.from(JSON.stringify(header));
	const padded = Math.ceil(json.length / 4) * 4;
	const headerPickle = Buffer.alloc(8 + padded);
	headerPickle.writeUInt32LE(4 + padded, 0);
	headerPickle.writeUInt32LE(json.length, 4);
	json.copy(headerPickle, 8);
	const sizePickle = Buffer.alloc(8);
	sizePickle.writeUInt32LE(4, 0);
	sizePickle.writeUInt32LE(headerPickle.length, 4);
	writeFileSync(path, Buffer.concat([sizePickle, headerPickle]));
}

function asarHeader({ sherpa }) {
	const nodeModules = { ws: { files: { "package.json": { size: 2, offset: "0" } } } };
	if (sherpa) {
		nodeModules[SHERPA] = {
			files: {
				"package.json": { size: 2, offset: "2" },
				"sherpa-onnx.node": { size: 1, unpacked: true },
			},
		};
	}
	return { files: { "package.json": { size: 2, offset: "4" }, node_modules: { files: nodeModules } } };
}

/**
 * 生成 electron-builder 的标准产物目录。Windows/Linux 是 <appOutDir>/resources，
 * macOS 是 <appOutDir>/Vetta.app/Contents/Resources。
 */
const CLI_PLATFORM_TAGS = { win32: ["win32-x64", "win32-arm64"], darwin: ["darwin-arm64", "darwin-x64"], linux: ["linux-x64"] };

function writeResource(resourcesDir, relativePath, content) {
	const path = join(resourcesDir, ...relativePath.split("/"));
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, content);
}

function packagedApp(
	t,
	{ platform = "win32", sherpaInAsar = false, sherpaUnpacked = false, extraDirs = [], asar = true, cli = true } = {},
) {
	const root = mkdtempSync(join(tmpdir(), "vetta-resource-contract-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const appOutDir = join(root, "out");
	const resourcesDir = resolvePackagedResourcesDir({ appOutDir, electronPlatformName: platform, productFilename: "Vetta" });
	mkdirSync(resourcesDir, { recursive: true });
	if (asar) writeAsar(join(resourcesDir, "app.asar"), asarHeader({ sherpa: sherpaInAsar }));
	if (sherpaUnpacked) {
		const unpacked = join(resourcesDir, "app.asar.unpacked", "node_modules", SHERPA);
		mkdirSync(unpacked, { recursive: true });
		writeFileSync(join(unpacked, "package.json"), "{}");
		writeFileSync(join(unpacked, "sherpa-onnx.node"), "native");
	}
	for (const directory of extraDirs) mkdirSync(join(resourcesDir, directory), { recursive: true });
	if (cli) {
		for (const tag of CLI_PLATFORM_TAGS[platform]) writeResource(resourcesDir, cliLauncherRelativePath(tag), "launcher");
		writeResource(resourcesDir, CLI_BUNDLE_RELATIVE_PATH, "// cli");
	}
	// cwd 指向空目录：不读取开发机上的 .env.*，保证用例确定。
	const cwd = join(root, "env");
	mkdirSync(cwd);
	return { root, appOutDir, resourcesDir, cwd };
}

test("rejects extraResources that would ship speech models or Node/Python vendor runtimes", () => {
	assert.deepEqual(
		findForbiddenExtraResources([
			{ from: "im-gateway", to: "im-gateway" },
			{ from: "system-plugins", to: "system-plugins" },
			{ from: "build", to: "build" },
		]),
		[],
	);
	assert.deepEqual(findForbiddenExtraResources([{ from: "vendor", to: "vendor" }]), [
		"default package must not register extraResources from=vendor",
		"default package must not register extraResources to=vendor",
	]);
	// 改名或子目录也不能绕过。
	assert.equal(findForbiddenExtraResources([{ from: "models", to: "speech-models/zh" }]).length, 1);
	assert.equal(findForbiddenExtraResources([{ from: "./vendor/node", to: "runtimes" }]).length, 1);
});

test("reads the asar header written by electron-builder's pickle layout", (t) => {
	const { resourcesDir } = packagedApp(t, { sherpaInAsar: true });
	const header = readAsarHeader(join(resourcesDir, "app.asar"));
	assert.equal(header.files.node_modules.files[SHERPA].files["sherpa-onnx.node"].unpacked, true);
});

test("accepts a speech-enabled Windows x64 package that ships Sherpa native code but no model", (t) => {
	const { resourcesDir } = packagedApp(t, { sherpaInAsar: true, sherpaUnpacked: true });
	assert.deepEqual(findPackagedResourceViolations({ resourcesDir, speechNativeExpected: true }), []);
});

test("rejects a speech-enabled Windows x64 package whose Sherpa native code is missing", (t) => {
	const { resourcesDir } = packagedApp(t);
	assert.deepEqual(findPackagedResourceViolations({ resourcesDir, speechNativeExpected: true }), [
		`speech-enabled Windows x64 package is missing node_modules/${SHERPA} in app.asar`,
		`speech-enabled Windows x64 package is missing native code in app.asar.unpacked/node_modules/${SHERPA}`,
	]);
});

test("rejects model and vendor directories in every default package", (t) => {
	const { resourcesDir } = packagedApp(t, {
		sherpaInAsar: true,
		sherpaUnpacked: true,
		extraDirs: ["speech-models/sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30", "vendor/python"],
	});
	assert.deepEqual(findPackagedResourceViolations({ resourcesDir, speechNativeExpected: true }), [
		"default package must not contain Resources/speech-models",
		"default package must not contain Resources/vendor",
	]);
});

test("rejects Sherpa in packages that must not carry speech input", (t) => {
	const packedOnly = packagedApp(t, { sherpaInAsar: true });
	assert.deepEqual(findPackagedResourceViolations({ resourcesDir: packedOnly.resourcesDir, speechNativeExpected: false }), [
		`package without Windows x64 speech input must not contain node_modules/${SHERPA}`,
	]);
	const unpackedOnly = packagedApp(t, { sherpaUnpacked: true });
	assert.equal(
		findPackagedResourceViolations({ resourcesDir: unpackedOnly.resourcesDir, speechNativeExpected: false }).length,
		1,
	);
	const clean = packagedApp(t);
	assert.deepEqual(findPackagedResourceViolations({ resourcesDir: clean.resourcesDir, speechNativeExpected: false }), []);
});

test("rejects koffi prebuilds for platforms other than the packaged one", (t) => {
	const { resourcesDir } = packagedApp(t);
	const prebuilds = join(resourcesDir, "app.asar.unpacked", "node_modules", "koffi", "build", "koffi");
	mkdirSync(join(prebuilds, "win32_x64"), { recursive: true });
	assert.deepEqual(
		findPackagedResourceViolations({ resourcesDir, speechNativeExpected: false, platformTag: "win32-x64" }),
		[],
	);

	mkdirSync(join(prebuilds, "linux_x64"));
	assert.deepEqual(
		findPackagedResourceViolations({ resourcesDir, speechNativeExpected: false, platformTag: "win32-x64" }),
		["win32-x64 package must not contain node_modules/koffi/build/koffi/linux_x64"],
	);
});

test("afterPack rejects a Windows package that still carries every koffi prebuild", (t) => {
	const { appOutDir, cwd, resourcesDir } = packagedApp(t, { sherpaInAsar: true, sherpaUnpacked: true });
	const prebuilds = join(resourcesDir, "app.asar.unpacked", "node_modules", "koffi", "build", "koffi");
	for (const triplet of ["win32_x64", "win32_arm64", "darwin_arm64"]) mkdirSync(join(prebuilds, triplet), { recursive: true });
	const context = { appOutDir, electronPlatformName: "win32", arch: X64, packager: { appInfo: { productFilename: "Vetta" } } };
	assert.throws(
		() => verifyPackagedResourcesForContext(context, { env: {}, cwd }),
		(error) =>
			error.message.includes("node_modules/koffi/build/koffi/win32_arm64") &&
			error.message.includes("node_modules/koffi/build/koffi/darwin_arm64") &&
			!error.message.includes("koffi/build/koffi/win32_x64"),
	);
});

test("rejects debug symbols inside app.asar or app.asar.unpacked", (t) => {
	const { resourcesDir } = packagedApp(t);
	const pty = join(resourcesDir, "app.asar.unpacked", "node_modules", "@lydell", "node-pty-win32-x64");
	mkdirSync(pty, { recursive: true });
	writeFileSync(join(pty, "conpty.node"), "native");
	assert.deepEqual(findPackagedResourceViolations({ resourcesDir, speechNativeExpected: false }), []);

	writeFileSync(join(pty, "conpty.pdb"), "symbols");
	writeAsar(join(resourcesDir, "app.asar"), {
		files: { main: { files: { "index.pdb": { size: 1, offset: "0" } } } },
	});
	assert.deepEqual(findPackagedResourceViolations({ resourcesDir, speechNativeExpected: false }), [
		"package must not contain debug symbols: main/index.pdb",
		"package must not contain debug symbols: node_modules/@lydell/node-pty-win32-x64/conpty.pdb",
	]);
});

test("requires the small vetta CLI launcher and its bundle in every release package", (t) => {
	const complete = packagedApp(t);
	assert.deepEqual(
		findPackagedResourceViolations({
			resourcesDir: complete.resourcesDir,
			speechNativeExpected: false,
			platformTag: "win32-x64",
		}),
		[],
	);

	const missing = packagedApp(t, { platform: "linux", cli: false });
	assert.deepEqual(
		findPackagedResourceViolations({ resourcesDir: missing.resourcesDir, speechNativeExpected: false, platformTag: "linux-x64" }),
		[
			"linux-x64 package is missing the vetta CLI launcher Resources/cli-app/bin/linux-x64/vetta",
			"linux-x64 package is missing the bundled vetta CLI Resources/coding-agent/dist/vetta-cli.mjs",
		],
	);
});

test("rejects a vetta CLI that embeds its own JavaScript runtime", (t) => {
	const { resourcesDir } = packagedApp(t, { platform: "darwin" });
	writeResource(resourcesDir, cliLauncherRelativePath("darwin-arm64"), Buffer.alloc(CLI_LAUNCHER_MAX_BYTES + 1));
	const violations = findPackagedResourceViolations({ resourcesDir, speechNativeExpected: false, platformTag: "darwin-arm64" });
	assert.equal(violations.length, 1);
	assert.match(violations[0], /cli-app\/bin\/darwin-arm64\/vetta is \d+ bytes; the vetta CLI must run on Electron's Node/);
});

test("reports a missing app.asar instead of passing an empty layout", (t) => {
	const { resourcesDir } = packagedApp(t, { asar: false });
	assert.deepEqual(findPackagedResourceViolations({ resourcesDir, speechNativeExpected: false }), [
		"packaged Resources/app.asar is missing",
	]);
});

test("maps electron-builder contexts to target platform tags", () => {
	assert.equal(resolvePlatformTagFromBuilderContext({ electronPlatformName: "win32", arch: X64 }), "win32-x64");
	assert.equal(resolvePlatformTagFromBuilderContext({ electronPlatformName: "win32", arch: ARM64 }), "win32-arm64");
	assert.equal(resolvePlatformTagFromBuilderContext({ electronPlatformName: "darwin", arch: ARM64 }), "darwin-arm64");
	assert.throws(() => resolvePlatformTagFromBuilderContext({ electronPlatformName: "linux", arch: 9 }), /unsupported/);
});

// afterPack 端到端：从 electron-builder 上下文出发，覆盖默认构建、整体关闭与非 x64 目标三条路径。
test("afterPack requires Sherpa in a default Windows x64 build and forbids it once speech is disabled", (t) => {
	const { appOutDir, cwd } = packagedApp(t, { sherpaInAsar: true, sherpaUnpacked: true });
	const context = { appOutDir, electronPlatformName: "win32", arch: X64, packager: { appInfo: { productFilename: "Vetta" } } };
	assert.doesNotThrow(() => verifyPackagedResourcesForContext(context, { env: {}, cwd }));
	assert.throws(
		() => verifyPackagedResourcesForContext(context, { env: { VETTA_SPEECH_INPUT_ENABLED: "false" }, cwd }),
		new RegExp(`win32-x64 package violates[\\s\\S]*must not contain node_modules/${SHERPA}`),
	);
});

test("afterPack reads VETTA_SPEECH_INPUT_ENABLED from the same .env.<mode> file as prepare-pack", (t) => {
	const { appOutDir, cwd } = packagedApp(t);
	writeFileSync(join(cwd, ".env.production"), "VETTA_SPEECH_INPUT_ENABLED=false\n");
	const context = { appOutDir, electronPlatformName: "win32", arch: X64, packager: { appInfo: { productFilename: "Vetta" } } };
	const env = {};
	assert.doesNotThrow(() => verifyPackagedResourcesForContext(context, { env, cwd }));
	// 只在副本上加载 .env，不污染 electron-builder 进程环境。
	assert.deepEqual(env, {});
});

test("afterPack keeps Windows ARM64 and macOS packages free of speech code and bundled runtimes", (t) => {
	const arm64 = packagedApp(t);
	const arm64Context = { appOutDir: arm64.appOutDir, electronPlatformName: "win32", arch: ARM64 };
	assert.doesNotThrow(() => verifyPackagedResourcesForContext(arm64Context, { env: {}, cwd: arm64.cwd }));

	const mac = packagedApp(t, { platform: "darwin", extraDirs: ["vendor/node"] });
	const macContext = { appOutDir: mac.appOutDir, electronPlatformName: "darwin", arch: ARM64, packager: { appInfo: { productFilename: "Vetta" } } };
	assert.throws(
		() => verifyPackagedResourcesForContext(macContext, { env: {}, cwd: mac.cwd }),
		/darwin-arm64 package violates[\s\S]*Resources\/vendor/,
	);
});
