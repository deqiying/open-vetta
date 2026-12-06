import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TURN_FILE_CHANGES_CUSTOM_TYPE, type TurnFileChangesRecord } from "@vetta/runtime-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TurnChangesStateUpdatedEvent } from "../../shared/turn-changes.js";
import { TurnChangesService } from "./turn-changes-service.js";
import { NodeTurnSnapshotStore } from "./turn-snapshot-store.js";

function sha256(text: string): string {
	return createHash("sha256").update(Buffer.from(text, "utf-8")).digest("hex");
}

function writeSessionRecord(sessionPath: string, record: TurnFileChangesRecord): void {
	const line = JSON.stringify({
		type: "custom",
		id: `turn-file-changes:${record.turnId}`,
		parentId: null,
		timestamp: new Date().toISOString(),
		customType: TURN_FILE_CHANGES_CUSTOM_TYPE,
		data: record,
	});
	writeFileSync(sessionPath, `${line}\n`, "utf-8");
}

describe("TurnChangesService and NodeTurnSnapshotStore", () => {
	let workspace: string;
	let snapshotRoot: string;
	let sessionPath: string;
	let store: NodeTurnSnapshotStore;
	let events: TurnChangesStateUpdatedEvent[];
	let service: TurnChangesService;

	beforeEach(() => {
		workspace = mkdtempSync(join(tmpdir(), "vetta-tc-ws-"));
		snapshotRoot = mkdtempSync(join(tmpdir(), "vetta-tc-snaps-"));
		sessionPath = join(snapshotRoot, "session-1.jsonl");
		store = new NodeTurnSnapshotStore({ rootDir: join(snapshotRoot, "store") });
		events = [];
		service = new TurnChangesService({
			snapshotStore: store,
			onStateUpdated: (event) => events.push(event),
		});
	});

	afterEach(() => {
		rmSync(workspace, { recursive: true, force: true });
		rmSync(snapshotRoot, { recursive: true, force: true });
	});

	it("generates unified diff, reverts and restores files, and blocks overwrite on external edits unless forced", async () => {
		const beforeText = "one\ntwo\nthree\n";
		const afterText = "one\nTWO\nthree\nfour\n";
		const freshText = "export const fresh = true;\n";
		writeFileSync(join(workspace, "app.ts"), afterText);
		writeFileSync(join(workspace, "fresh.ts"), freshText);

		const beforeBlob = await store.putBlob(sessionPath, Buffer.from(beforeText, "utf-8"));
		const afterBlob = await store.putBlob(sessionPath, Buffer.from(afterText, "utf-8"));
		const freshBlob = await store.putBlob(sessionPath, Buffer.from(freshText, "utf-8"));

		const record: TurnFileChangesRecord = {
			schemaVersion: 1,
			turnId: "turn-1",
			cwd: workspace,
			additions: 3,
			deletions: 1,
			files: [
				{
					path: "app.ts",
					status: "M",
					additions: 2,
					deletions: 1,
					binary: false,
					beforeBlobId: beforeBlob,
					afterBlobId: afterBlob,
					beforeHash: sha256(beforeText),
					afterHash: sha256(afterText),
					reversible: true,
				},
				{
					path: "fresh.ts",
					status: "A",
					additions: 1,
					deletions: 0,
					binary: false,
					beforeBlobId: null,
					afterBlobId: freshBlob,
					beforeHash: null,
					afterHash: sha256(freshText),
					reversible: true,
				},
			],
		};
		writeSessionRecord(sessionPath, record);

		const diffMod = await service.getFileDiff({ sessionPath, turnId: "turn-1", path: "app.ts" });
		expect(diffMod.status).toBe("ok");
		if (diffMod.status === "ok") {
			expect(diffMod.patch).toContain("diff --git a/app.ts b/app.ts");
			expect(diffMod.patch).toContain("-two");
			expect(diffMod.patch).toContain("+TWO");
			expect(diffMod.patch).toContain("+four");
		}

		const diffAdd = await service.getFileDiff({ sessionPath, turnId: "turn-1", path: "fresh.ts" });
		expect(diffAdd.status).toBe("ok");
		if (diffAdd.status === "ok") {
			expect(diffAdd.patch).toContain("new file mode 100644");
			expect(diffAdd.patch).toContain("--- /dev/null");
			expect(diffAdd.patch).toContain("+export const fresh = true;");
		}

		// Revert both files
		const reverted = await service.applyFiles({
			sessionPath,
			cwd: workspace,
			turnId: "turn-1",
			paths: ["app.ts", "fresh.ts"],
			direction: "revert",
		});
		expect(reverted).toEqual({ status: "done", revertedPaths: ["app.ts", "fresh.ts"] });
		expect(readFileSync(join(workspace, "app.ts"), "utf-8")).toBe(beforeText);
		expect(existsSync(join(workspace, "fresh.ts"))).toBe(false);
		expect(events).toHaveLength(1);

		// Restore both files
		const restored = await service.applyFiles({
			sessionPath,
			cwd: workspace,
			turnId: "turn-1",
			paths: ["app.ts", "fresh.ts"],
			direction: "restore",
		});
		expect(restored).toEqual({ status: "done", revertedPaths: [] });
		expect(readFileSync(join(workspace, "app.ts"), "utf-8")).toBe(afterText);
		expect(readFileSync(join(workspace, "fresh.ts"), "utf-8")).toBe(freshText);

		// Simulate manual external edit after turn ended
		writeFileSync(join(workspace, "app.ts"), "user edited afterwards\n");
		const conflict = await service.applyFiles({
			sessionPath,
			cwd: workspace,
			turnId: "turn-1",
			paths: ["app.ts"],
			direction: "revert",
		});
		expect(conflict).toEqual({ status: "conflict", paths: ["app.ts"] });
		expect(readFileSync(join(workspace, "app.ts"), "utf-8")).toBe("user edited afterwards\n");

		// Forced revert overrides after user confirmation
		const forced = await service.applyFiles({
			sessionPath,
			cwd: workspace,
			turnId: "turn-1",
			paths: ["app.ts"],
			direction: "revert",
			force: true,
		});
		expect(forced).toEqual({ status: "done", revertedPaths: ["app.ts"] });
		expect(readFileSync(join(workspace, "app.ts"), "utf-8")).toBe(beforeText);
	});

	it("rejects paths escaping the workspace root and isolates state across sessions", async () => {
		const blob = await store.putBlob(sessionPath, Buffer.from("x", "utf-8"));
		await expect(
			service.applyFiles({
				sessionPath,
				cwd: workspace,
				turnId: "t1",
				paths: ["../escape.txt"],
				direction: "revert",
				items: [
					{
						path: "../escape.txt",
						status: "A",
						additions: 1,
						deletions: 0,
						binary: false,
						beforeBlobId: null,
						afterBlobId: blob,
						beforeHash: null,
						afterHash: sha256("x"),
						reversible: true,
					},
				],
			}),
		).rejects.toThrow(/escapes workspace root/);

		// Save feedback for session 1 and verify session 2 does not see it
		await service.saveFeedback({
			sessionPath,
			turnId: "t1",
			feedback: {
				note: "fix naming",
				comments: [
					{
						id: "c1",
						path: "app.ts",
						side: "additions",
						start: 2,
						end: 2,
						body: "nit",
						excerpt: ["TWO"],
					},
				],
			},
		});
		const state1 = await service.getSessionState(sessionPath);
		const state2 = await service.getSessionState(join(snapshotRoot, "session-2.jsonl"));
		expect(state1.turns.t1.feedback.note).toBe("fix naming");
		expect(state1.turns.t1.feedback.comments).toHaveLength(1);
		expect(state2.turns).toEqual({});

		// Deleting session cleans up snapshots and review state
		await store.deleteSessionSnapshots(sessionPath);
		expect(await store.getBlob(sessionPath, blob)).toBeNull();
		expect((await service.getSessionState(sessionPath)).turns).toEqual({});
	});
});
