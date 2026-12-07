import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { installCiDependencies } from "./install-ci-dependencies.mjs";

const repoRoot = join(import.meta.dirname, "../..");
const workflowsDir = join(repoRoot, ".github/workflows");
const installAction = readFileSync(join(repoRoot, ".github/actions/install-bun-dependencies/action.yml"), "utf8");
const workflowSources = readdirSync(workflowsDir)
	.filter((name) => name.endsWith(".yml"))
	.map((name) => ({ name, source: readFileSync(join(workflowsDir, name), "utf8") }));

describe("CI dependency installation", () => {
	it("uses a maintained Android SDK action without the removed tools package", () => {
		const kotlinWorkflow = workflowSources.find(({ name }) => name === "kotlin.yml");
		expect(kotlinWorkflow).toBeDefined();

		const androidSetupSteps = [
			...kotlinWorkflow.source.matchAll(
				/- name: Set up Android SDK\s+uses: (?<action>\S+)\s+with:\s+packages: (?<packages>[^\r\n]+)/g,
			),
		].map(({ groups }) => groups);

		expect(androidSetupSteps).toEqual([
			{ action: "android-actions/setup-android@v4", packages: "platform-tools" },
			{ action: "android-actions/setup-android@v4", packages: "platform-tools" },
		]);
	});

	it("keeps frozen Bun installs behind the shared retry action", () => {
		for (const workflow of workflowSources) {
			expect(workflow.source, workflow.name).not.toContain("run: bun install --frozen-lockfile");
		}
		expect(workflowSources.filter(({ source }) => source.includes("Install dependencies"))).toSatisfy((workflows) =>
			workflows.every(({ source }) => source.includes("uses: ./.github/actions/install-bun-dependencies")),
		);
	});

	it("runs the shared cross-platform installer from the composite action", () => {
		expect(installAction).toContain("run: node scripts/quality/install-ci-dependencies.mjs");
		expect(installAction).toContain("working-directory:");
		expect(installAction).toContain("CI_INSTALL_WORKING_DIRECTORY: $" + "{{ inputs.working-directory }}");
	});

	it("supports installing an isolated package directory through CI_INSTALL_WORKING_DIRECTORY", async () => {
		const calls = [];
		const cleanedPaths = [];
		const exitCodes = [1, 0];

		await installCiDependencies({
			baseCwd: "/repo",
			env: { CI_INSTALL_WORKING_DIRECTORY: "apps/remote-relay" },
			runCommand: async (command, args, cwd) => {
				calls.push({ command, args, cwd });
				return exitCodes.shift();
			},
			cleanVirtualStore: async (virtualStoreDir) => {
				cleanedPaths.push(virtualStoreDir);
			},
			delay: async () => undefined,
			log: () => undefined,
		});

		const expectedDir = resolve("/repo", "apps/remote-relay");
		expect(calls).toEqual([
			{ command: "bun", args: ["install", "--frozen-lockfile"], cwd: expectedDir },
			{ command: "bun", args: ["install", "--frozen-lockfile"], cwd: expectedDir },
		]);
		expect(cleanedPaths).toEqual([join(expectedDir, "node_modules", ".bun")]);
	});

	it("reuses completed downloads when a transient frozen install fails", async () => {
		const commands = [];
		const delays = [];
		const cleanedPaths = [];
		const exitCodes = [1, 0];

		await installCiDependencies({
			cwd: "/repo",
			runCommand: async (command, args) => {
				commands.push([command, ...args]);
				return exitCodes.shift();
			},
			cleanVirtualStore: async (virtualStoreDir) => {
				cleanedPaths.push(virtualStoreDir);
			},
			delay: async (milliseconds) => delays.push(milliseconds),
			log: () => undefined,
		});

		expect(commands).toEqual([
			["bun", "install", "--frozen-lockfile"],
			["bun", "install", "--frozen-lockfile"],
		]);
		expect(cleanedPaths).toEqual([join("/repo", "node_modules", ".bun")]);
		expect(delays).toEqual([2_000]);
	});

	it("removes a partially materialized node_modules/.bun store before retrying", async () => {
		const workspaceDir = mkdtempSync(join(tmpdir(), "vetta-ci-install-"));
		const partialPackageDir = join(workspaceDir, "node_modules", ".bun", "regex@6.1.0", "node_modules", "regex");
		mkdirSync(partialPackageDir, { recursive: true });
		writeFileSync(join(partialPackageDir, "package.json"), JSON.stringify({ name: "regex" }));

		let storeExistedOnRetry = true;
		const exitCodes = [1, 0];
		try {
			await installCiDependencies({
				cwd: workspaceDir,
				runCommand: async () => {
					const code = exitCodes.shift();
					if (code === 0) {
						storeExistedOnRetry = existsSync(join(workspaceDir, "node_modules", ".bun"));
					}
					return code;
				},
				delay: async () => undefined,
				log: () => undefined,
			});

			expect(storeExistedOnRetry).toBe(false);
		} finally {
			rmSync(workspaceDir, { recursive: true, force: true });
		}
	});

	it("fails after three install attempts while allowing cache cleanup failures", async () => {
		const commands = [];
		const cleanedPaths = [];

		await expect(
			installCiDependencies({
				cwd: "/repo",
				runCommand: async (command, args) => {
					commands.push([command, ...args]);
					return 1;
				},
				cleanVirtualStore: async (virtualStoreDir) => {
					cleanedPaths.push(virtualStoreDir);
				},
				delay: async () => undefined,
				log: () => undefined,
			}),
		).rejects.toThrow("failed after 3 attempts");

		expect(commands.filter(([, operation]) => operation === "install")).toHaveLength(3);
		expect(cleanedPaths).toEqual([join("/repo", "node_modules", ".bun"), join("/repo", "node_modules", ".bun")]);
		expect(commands).toEqual([
			["bun", "install", "--frozen-lockfile"],
			["bun", "install", "--frozen-lockfile"],
			["bun", "pm", "cache", "rm"],
			["bun", "install", "--frozen-lockfile"],
		]);
	});
});
