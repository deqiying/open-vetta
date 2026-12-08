// electron-builder afterPack 入口：先按默认包资源合同检查真实产物布局，再执行
// Windows 版本目录重排。检查必须在重排之前，此时三平台都还是 electron-builder
// 的标准布局（Windows/Linux 为 <appOutDir>/resources，macOS 为 .app/Contents/Resources）。
import { join } from "node:path";
import { loadBuildEnv } from "./load-build-env.mjs";
import {
	findPackagedResourceViolations,
	resolvePackagedResourcesDir,
	resolvePlatformTagFromBuilderContext,
} from "./packaged-resource-contract.mjs";
import { resolveSpeechInputBuildConfig } from "./speech-input-build-config.js";
import windowsVersionLayout from "./windows-version-layout.mjs";

const projectRoot = join(import.meta.dirname, "..");

/**
 * 语音期望值与 prepare-pack 同源：electron-builder 是独立进程，不会继承
 * prepare-pack 内 loadBuildEnv 读到的 .env.<mode>，这里在副本上重新加载，
 * 不修改 electron-builder 进程自身的环境。平台取本次真实产物，而不是构建主机。
 */
export function verifyPackagedResourcesForContext(context, { env = process.env, cwd = projectRoot } = {}) {
	const platformTag = resolvePlatformTagFromBuilderContext(context);
	const buildEnv = { ...env };
	loadBuildEnv({ env: buildEnv, cwd });
	const speechNativeExpected = resolveSpeechInputBuildConfig({ env: buildEnv, platformTags: [platformTag] }).enabled;
	const resourcesDir = resolvePackagedResourcesDir({
		appOutDir: context.appOutDir,
		electronPlatformName: context.electronPlatformName,
		productFilename: context.packager?.appInfo?.productFilename,
	});
	const violations = findPackagedResourceViolations({ resourcesDir, speechNativeExpected, platformTag });
	if (violations.length > 0) {
		throw new Error(
			`[after-pack] ${platformTag} package violates the default resource contract:\n- ${violations.join("\n- ")}`,
		);
	}
	console.log(
		`[after-pack] ${platformTag} resources verified (speech native code ${speechNativeExpected ? "present" : "absent"})`,
	);
}

export default async function afterPack(context) {
	verifyPackagedResourcesForContext(context);
	await windowsVersionLayout(context);
}
