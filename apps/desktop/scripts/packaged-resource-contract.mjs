/**
 * 默认安装包的资源合同（ADR-0164 语音模型按需安装、ADR-0165 Node.js / Python 本机优先）。
 *
 * 默认包只携带可启动的 Vetta 与（Windows x64）离线语音引擎，不携带语音模型数据，
 * 也不携带 Node.js / Python 解释器归档或解压目录。模型与解释器由用户按需安装到
 * Vetta 用户目录。这里同时服务两层检查：
 * 1. prepare-pack 写 electron-builder 配置前，拒绝把这些目录登记为 extraResources；
 * 2. electron-builder afterPack 阶段检查真实产物布局，确认禁用目录不存在，
 *    且 Sherpa-ONNX 原生代码只出现在启用语音的 Windows x64 产物中。
 */
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import {
	DEBUG_SYMBOL_FILE_PATTERN,
	listPrebuildDirectories,
	resolvePrebuildDirNames,
	SPEECH_INPUT_NATIVE_DEPENDENCIES,
} from "./packaged-native-dependencies.mjs";

/** 默认包中不得出现的 Resources 顶层目录：语音模型数据与 Node/Python vendor。 */
export const DEFAULT_PACKAGE_FORBIDDEN_RESOURCE_DIRS = Object.freeze(["speech-models", "vendor"]);

// builder-util Arch 枚举：ia32=0, x64=1, armv7l=2, arm64=3, universal=4。
const ARCH_BY_BUILDER_ARCH = Object.freeze({ 0: "ia32", 1: "x64", 2: "armv7l", 3: "arm64", 4: "universal" });
const NATIVE_CODE_FILE_PATTERN = /\.(?:node|dll)$/i;

function normalizeResourceRoot(value) {
	return typeof value === "string" ? value.replaceAll("\\", "/").replace(/^\.\//, "").split("/")[0] : "";
}

/**
 * 返回 extraResources 中违反默认包合同的条目说明。`from`（staging 来源）与
 * `to`（Resources 目标）任一命中禁用目录都算违规，避免改名绕过。
 */
export function findForbiddenExtraResources(extraResources) {
	const violations = [];
	for (const entry of extraResources ?? []) {
		for (const field of ["from", "to"]) {
			const root = normalizeResourceRoot(entry?.[field]);
			if (DEFAULT_PACKAGE_FORBIDDEN_RESOURCE_DIRS.includes(root)) {
				violations.push(`default package must not register extraResources ${field}=${entry[field]}`);
			}
		}
	}
	return violations;
}

export function assertDefaultPackageExtraResources(extraResources) {
	const violations = findForbiddenExtraResources(extraResources);
	if (violations.length > 0) {
		throw new Error(`[packaged-resource-contract] ${violations.join("; ")}`);
	}
}

/**
 * 读取 app.asar 的头部 JSON（Chromium Pickle 布局）：
 * [u32 4][u32 headerPickleSize] + [u32 payloadSize][u32 jsonLength][json…]。
 */
export function readAsarHeader(asarPath) {
	const fd = openSync(asarPath, "r");
	try {
		const sizeBuffer = Buffer.alloc(8);
		if (readSync(fd, sizeBuffer, 0, 8, 0) !== 8) throw new Error(`truncated asar size header: ${asarPath}`);
		const headerPickleSize = sizeBuffer.readUInt32LE(4);
		const headerBuffer = Buffer.alloc(headerPickleSize);
		if (readSync(fd, headerBuffer, 0, headerPickleSize, 8) !== headerPickleSize) {
			throw new Error(`truncated asar header: ${asarPath}`);
		}
		const jsonLength = headerBuffer.readUInt32LE(4);
		if (jsonLength > headerPickleSize - 8) throw new Error(`invalid asar header length: ${asarPath}`);
		return JSON.parse(headerBuffer.toString("utf8", 8, 8 + jsonLength));
	} finally {
		closeSync(fd);
	}
}

export function asarHeaderHasPath(header, relativePath) {
	let node = header;
	for (const segment of relativePath.split("/")) {
		node = node?.files?.[segment];
		if (!node) return false;
	}
	return true;
}

function containsNativeCode(directory) {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory() && containsNativeCode(path)) return true;
		if (entry.isFile() && NATIVE_CODE_FILE_PATTERN.test(entry.name)) return true;
	}
	return false;
}

function findFilesOnDisk(directory, pattern, prefix, found) {
	if (!existsSync(directory)) return found;
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const relativePath = `${prefix}${entry.name}`;
		if (entry.isDirectory()) findFilesOnDisk(join(directory, entry.name), pattern, `${relativePath}/`, found);
		else if (pattern.test(entry.name)) found.push(relativePath);
	}
	return found;
}

function findFilesInAsarHeader(node, pattern, prefix, found) {
	for (const [name, child] of Object.entries(node?.files ?? {})) {
		const relativePath = `${prefix}${name}`;
		if (child?.files) findFilesInAsarHeader(child, pattern, `${relativePath}/`, found);
		else if (pattern.test(name)) found.push(relativePath);
	}
	return found;
}

/** 调试符号不应进入安装包：asar 内与 app.asar.unpacked 都检查。 */
function findDebugSymbols(resourcesDir, header) {
	const files = new Set([
		...findFilesInAsarHeader(header, DEBUG_SYMBOL_FILE_PATTERN, "", []),
		...findFilesOnDisk(join(resourcesDir, "app.asar.unpacked"), DEBUG_SYMBOL_FILE_PATTERN, "", []),
	]);
	return [...files].sort().map((file) => `package must not contain debug symbols: ${file}`);
}

/** `vetta` CLI 是 Go 启动器 + Electron-as-Node 运行的 bundle；超过这个体积说明又嵌进了一份 JS 运行时。 */
export const CLI_LAUNCHER_MAX_BYTES = 16 * 1024 * 1024;
export const CLI_BUNDLE_RELATIVE_PATH = "coding-agent/dist/vetta-cli.mjs";

export function cliLauncherRelativePath(platformTag) {
	return `cli-app/bin/${platformTag}/${platformTag.startsWith("win32-") ? "vetta.exe" : "vetta"}`;
}

function findCliLauncherViolations(resourcesDir, platformTag) {
	const violations = [];
	const launcher = cliLauncherRelativePath(platformTag);
	const launcherPath = join(resourcesDir, ...launcher.split("/"));
	if (!existsSync(launcherPath) || !statSync(launcherPath).isFile()) {
		violations.push(`${platformTag} package is missing the vetta CLI launcher Resources/${launcher}`);
	} else if (statSync(launcherPath).size > CLI_LAUNCHER_MAX_BYTES) {
		violations.push(
			`Resources/${launcher} is ${statSync(launcherPath).size} bytes; the vetta CLI must run on Electron's Node instead of embedding a JavaScript runtime`,
		);
	}
	if (!existsSync(join(resourcesDir, ...CLI_BUNDLE_RELATIVE_PATH.split("/")))) {
		violations.push(`${platformTag} package is missing the bundled vetta CLI Resources/${CLI_BUNDLE_RELATIVE_PATH}`);
	}
	return violations;
}

/** 带多平台预编译目录的依赖只能保留本次产物平台的那一份。 */
function findForeignPrebuilds(resourcesDir, platformTag) {
	const kept = resolvePrebuildDirNames([platformTag]);
	const violations = [];
	for (const { name, prebuildDir } of listPrebuildDirectories()) {
		const directory = join(resourcesDir, "app.asar.unpacked", "node_modules", ...name.split("/"), ...prebuildDir.split("/"));
		if (!existsSync(directory)) continue;
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			if (entry.isDirectory() && !kept.has(entry.name)) {
				violations.push(`${platformTag} package must not contain node_modules/${name}/${prebuildDir}/${entry.name}`);
			}
		}
	}
	return violations;
}

/**
 * 检查已打包产物的 Resources 目录。`speechNativeExpected` 由调用方按
 * VETTA_SPEECH_INPUT_ENABLED 与本次产物平台计算：只有启用语音的 win32-x64 为 true。
 * 传入 `platformTag` 时同时检查原生依赖没有混入其他平台的预编译二进制，以及 `vetta` CLI 的启动器与 bundle。
 */
export function findPackagedResourceViolations({ resourcesDir, speechNativeExpected, platformTag }) {
	const violations = [];
	for (const directory of DEFAULT_PACKAGE_FORBIDDEN_RESOURCE_DIRS) {
		if (existsSync(join(resourcesDir, directory))) {
			violations.push(`default package must not contain Resources/${directory}`);
		}
	}

	const asarPath = join(resourcesDir, "app.asar");
	if (!existsSync(asarPath) || !statSync(asarPath).isFile()) {
		violations.push("packaged Resources/app.asar is missing");
		return violations;
	}
	const header = readAsarHeader(asarPath);
	for (const dependency of SPEECH_INPUT_NATIVE_DEPENDENCIES) {
		const modulePath = `node_modules/${dependency}`;
		const inAsar = asarHeaderHasPath(header, modulePath);
		const unpackedDir = join(resourcesDir, "app.asar.unpacked", ...modulePath.split("/"));
		const unpacked = existsSync(unpackedDir) && statSync(unpackedDir).isDirectory();
		if (speechNativeExpected) {
			if (!inAsar) violations.push(`speech-enabled Windows x64 package is missing ${modulePath} in app.asar`);
			if (!unpacked || !containsNativeCode(unpackedDir)) {
				violations.push(`speech-enabled Windows x64 package is missing native code in app.asar.unpacked/${modulePath}`);
			}
		} else if (inAsar || unpacked) {
			violations.push(`package without Windows x64 speech input must not contain ${modulePath}`);
		}
	}
	violations.push(...findDebugSymbols(resourcesDir, header));
	if (platformTag) {
		violations.push(...findForeignPrebuilds(resourcesDir, platformTag));
		// universal 不是发布目标：运行时按 darwin-<真实架构> 找启动器，这里不替它约定布局。
		if (!platformTag.endsWith("-universal")) {
			violations.push(...findCliLauncherViolations(resourcesDir, platformTag));
		}
	}
	return violations;
}

export function resolvePlatformTagFromBuilderContext({ electronPlatformName, arch }) {
	const archName = ARCH_BY_BUILDER_ARCH[arch];
	if (!archName) throw new Error(`[packaged-resource-contract] unsupported builder architecture: ${arch}`);
	return `${electronPlatformName}-${archName}`;
}

export function resolvePackagedResourcesDir({ appOutDir, electronPlatformName, productFilename }) {
	if (electronPlatformName === "darwin" || electronPlatformName === "mas") {
		return join(appOutDir, `${productFilename}.app`, "Contents", "Resources");
	}
	return join(appOutDir, "resources");
}
