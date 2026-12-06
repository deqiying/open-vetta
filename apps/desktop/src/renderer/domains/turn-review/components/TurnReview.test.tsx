// @vitest-environment jsdom
import {
	activeSessionAtom,
	activityPanelOpenAtom,
	activityPanelTabByProjectAtom,
	chatMessagesAtom,
	sendMessageFnRef,
	TURN_REVIEW_TAB_KEY,
	turnReviewSelectionAtom,
} from "@shared/store/atoms";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TurnFileChangesRecord } from "@vetta/runtime-core";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTurnReviewHydrationForTest } from "../hooks/useSessionTurnReviewState";
import { TurnChangesCard } from "./TurnChangesCard";
import { TurnReviewPanel } from "./TurnReviewPanel";

vi.mock("@pierre/diffs/react", () => ({
	Virtualizer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
	PatchDiff: ({ patch }: { patch: string }) => <pre data-testid="mock-patch-diff">{patch}</pre>,
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, unknown>) =>
			params ? `${key}:${JSON.stringify(params)}` : key,
	}),
}));

function makeRecord(turnId: string, path: string): TurnFileChangesRecord {
	return {
		schemaVersion: 1,
		turnId,
		cwd: "/repo",
		additions: 2,
		deletions: 1,
		files: [
			{
				path,
				status: "M",
				additions: 2,
				deletions: 1,
				binary: false,
				beforeBlobId: "1".repeat(64),
				afterBlobId: "2".repeat(64),
				beforeHash: "1".repeat(64),
				afterHash: "2".repeat(64),
				reversible: true,
			},
		],
	};
}

describe("Native TurnChangesCard and TurnReviewPanel user workflows", () => {
	const applyFilesMock = vi.fn();
	const getFileDiffMock = vi.fn();
	const getSessionStateMock = vi.fn();
	const saveFeedbackMock = vi.fn();

	beforeEach(() => {
		resetTurnReviewHydrationForTest();
		applyFilesMock.mockReset();
		getFileDiffMock.mockReset();
		getSessionStateMock.mockReset();
		saveFeedbackMock.mockReset();
		getSessionStateMock.mockResolvedValue({ turns: {} });
		getFileDiffMock.mockResolvedValue({
			status: "ok",
			patch: "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n",
		});
		saveFeedbackMock.mockImplementation(async (req) => ({
			revertedPaths: [],
			feedback: req.feedback,
		}));
		(window as unknown as { vetta: unknown }).vetta = {
			turnChanges: {
				getSessionState: getSessionStateMock,
				getFileDiff: getFileDiffMock,
				applyFiles: applyFilesMock,
				saveFeedback: saveFeedbackMock,
				onStateUpdated: () => () => {},
			},
		};
	});

	afterEach(() => {
		cleanup();
		sendMessageFnRef.current = null;
	});

	it("opens native Turn Review tab for the clicked turn, handles conflict confirmation on revert, and switches historical turns", async () => {
		const user = userEvent.setup();
		const store = createStore();
		const r1 = makeRecord("turn-1", "src/a.ts");
		const r2 = makeRecord("turn-2", "src/b.ts");

		store.set(activeSessionAtom, {
			runtimeId: "rt-1",
			cwd: "/repo",
			sessionPath: "/sessions/s1.jsonl",
			name: "s1",
		} as never);
		store.set(chatMessagesAtom, [
			{ kind: "agent", role: "assistant", id: "m1", turnId: "turn-1", authorId: "a", phase: "completed", blocks: [], turnFileChanges: r1 },
			{ kind: "agent", role: "assistant", id: "m2", turnId: "turn-2", authorId: "a", phase: "completed", blocks: [], turnFileChanges: r2 },
		]);

		applyFilesMock
			.mockResolvedValueOnce({ status: "conflict", paths: ["src/a.ts"] })
			.mockResolvedValueOnce({ status: "done", revertedPaths: ["src/a.ts"] });

		render(
			<Provider store={store}>
				<TurnChangesCard
					record={r1}
					sessionPath="/sessions/s1.jsonl"
					cwd="/repo"
					expanded={true}
					onToggleExpanded={() => {}}
				/>
			</Provider>,
		);

		// Clicking Review opens native turn-review tab focused on turn-1
		await user.click(screen.getByRole("button", { name: "turnReview.card.review" }));
		expect(store.get(activityPanelOpenAtom)).toBe(true);
		expect(store.get(activityPanelTabByProjectAtom).get("/repo")).toBe(TURN_REVIEW_TAB_KEY);
		expect(store.get(turnReviewSelectionAtom)).toEqual({
			sessionPath: "/sessions/s1.jsonl",
			turnId: "turn-1",
			path: null,
		});

		// Revert triggers conflict dialog first; confirming calls applyFiles with force: true
		await user.click(screen.getByRole("button", { name: "turnReview.card.revertAll" }));
		await waitFor(() => {
			expect(screen.getByText('turnReview.conflict.title:{"count":1}')).toBeTruthy();
		});
		await user.click(screen.getByRole("button", { name: "turnReview.conflict.revertConfirm" }));
		await waitFor(() => {
			expect(applyFilesMock).toHaveBeenLastCalledWith(
				expect.objectContaining({
					sessionPath: "/sessions/s1.jsonl",
					turnId: "turn-1",
					paths: ["src/a.ts"],
					direction: "revert",
					force: true,
				}),
			);
		});

		cleanup();

		// Render TurnReviewPanel: should show historical turn selector and allow sending review note
		const sent: string[] = [];
		sendMessageFnRef.current = async (text) => {
			if (text) sent.push(text);
			return { status: "sent" };
		};

		render(
			<Provider store={store}>
				<TurnReviewPanel />
			</Provider>,
		);

		const select = screen.getByRole("combobox");
		expect((select as HTMLSelectElement).value).toBe("turn-1");
		await user.selectOptions(select, "turn-2");
		expect(store.get(turnReviewSelectionAtom)?.turnId).toBe("turn-2");

		const textarea = screen.getByRole("textbox");
		await user.type(textarea, "Please simplify helper");
		await user.click(screen.getByRole("button", { name: "turnReview.panel.send" }));

		await waitFor(() => {
			expect(sent).toHaveLength(1);
			expect(sent[0]).toContain("Please simplify helper");
		});
	});
});
