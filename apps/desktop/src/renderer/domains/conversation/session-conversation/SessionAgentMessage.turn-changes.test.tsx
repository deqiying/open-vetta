// @vitest-environment jsdom
import { createConversationAgentMessage, createConversationUserMessage } from "@shared/conversation";
import {
	activeSessionAtom,
	type ChatConversationItem,
	liveTurnChangesByRuntimeAtom,
} from "@shared/store/atoms";
import { cleanup, render, screen } from "@testing-library/react";
import type { TurnFileChangesRecord } from "@vetta/runtime-core";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTurnReviewHydrationForTest } from "../../turn-review/hooks/useSessionTurnReviewState";
import {
	bindConversationFeed,
	dispatchConversationFeed,
	resetConversationFeed,
} from "../services/conversation-feed-store";
import { SessionConversation } from "./SessionConversation";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, unknown>) =>
			params ? `${key}:${JSON.stringify(params)}` : key,
		i18n: { language: "zh" },
	}),
}));
vi.mock("../hooks/useSkillTokenMeta", () => ({ useSkillTokenMeta: () => () => undefined }));
vi.mock("react-virtuoso", () => ({
	Virtuoso: ({
		data,
		firstItemIndex = 0,
		itemContent,
		computeItemKey,
	}: {
		data: readonly ChatConversationItem[];
		firstItemIndex?: number;
		itemContent: (index: number, item: ChatConversationItem) => ReactNode;
		computeItemKey: (index: number, item: ChatConversationItem) => string;
	}) => (
		<div>
			{data.map((item, position) => {
				const index = firstItemIndex + position;
				return <div key={computeItemKey(index, item)}>{itemContent(index, item)}</div>;
			})}
		</div>
	),
}));

const TURN_CHANGES: TurnFileChangesRecord = {
	schemaVersion: 1,
	turnId: "turn-1",
	cwd: "/repo",
	additions: 12,
	deletions: 3,
	files: [
		{
			path: "server_game/PvpBattleVersion.go",
			status: "M",
			additions: 2,
			deletions: 1,
			binary: false,
			beforeBlobId: "a".repeat(64),
			afterBlobId: "b".repeat(64),
			beforeHash: "a".repeat(64),
			afterHash: "b".repeat(64),
			reversible: true,
		},
		{
			path: "server_game/PvpServiceChallenge_test.go",
			status: "M",
			additions: 10,
			deletions: 2,
			binary: false,
			beforeBlobId: "c".repeat(64),
			afterBlobId: "d".repeat(64),
			beforeHash: "c".repeat(64),
			afterHash: "d".repeat(64),
			reversible: true,
		},
	],
};

let store = createStore();

beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class ResizeObserver {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	store = createStore();
	bindConversationFeed("runtime-1", store);
	resetTurnReviewHydrationForTest();
	(window as unknown as { vetta: unknown }).vetta = {
		messageAnnotations: {
			list: vi.fn().mockResolvedValue([]),
			onChanged: () => () => {},
		},
		models: {
			get: vi.fn().mockResolvedValue([]),
			fetchRemote: vi.fn().mockResolvedValue([]),
		},
		turnChanges: {
			getSessionState: vi.fn().mockResolvedValue({ turns: {} }),
			getFileDiff: vi.fn(),
			applyFiles: vi.fn(),
			saveFeedback: vi.fn(),
			onStateUpdated: () => () => {},
		},
	};
});

afterEach(() => {
	cleanup();
	resetConversationFeed(store);
	vi.unstubAllGlobals();
});

describe("SessionConversation TurnChangesCard mounting", () => {
	it("renders TurnChangesCard on completed replies in active sessions", () => {
		store.set(activeSessionAtom, {
			runtimeId: "runtime-1",
			sessionPath: "/history/session-1.jsonl",
			cwd: "/repo",
		});
		store.set(liveTurnChangesByRuntimeAtom, {
			"runtime-1": {
				"turn-1": TURN_CHANGES,
			},
		});
		dispatchConversationFeed(
			{
				type: "history.loaded",
				runtimeId: "runtime-1",
				revision: 1,
				items: [
					createConversationUserMessage({ id: "u1", entryId: "u1", text: "修复版本常量" }),
					createConversationAgentMessage({
						id: "a1",
						entryId: "a1",
						turnId: "turn-1",
						text: "已在后端修复。",
						blocks: [{ type: "text", id: "t1", text: "已在后端修复。" }],
						phase: "completed",
					}),
				],
			},
			store,
		);

		const { container } = render(
			<Provider store={store}>
				<SessionConversation
					sessionId="/history/session-1.jsonl"
					workspace={{ id: "/repo", cwd: "/repo", runtimeIds: ["runtime-1"] }}
				/>
			</Provider>,
		);

		expect(screen.getByText("已在后端修复。")).toBeTruthy();
		expect(container.querySelector('[data-turn-changes-card="turn-1"]')).not.toBeNull();
		expect(screen.getByText("PvpBattleVersion.go")).toBeTruthy();
		expect(screen.getByText("PvpServiceChallenge_test.go")).toBeTruthy();
	});
});
