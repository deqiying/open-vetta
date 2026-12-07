// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MarkdownDefinition } from "./definition";
import { MarkdownContent } from "./MarkdownContent";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mounted: Root[] = [];

const hostProps = {
	theme: "light",
	labels: { copy: "Copy", copied: "Copied" },
	getFileIconClass: () => "",
	onOpenFile: () => {},
	onOpenUrl: () => {},
} as const;

/** Stands in for a parser bug: throws whenever the source contains BOOM. */
const failingDefinition: MarkdownDefinition = {
	remarkPlugins: [
		() => (_tree: unknown, file: { value: unknown }) => {
			if (String(file.value).includes("BOOM")) throw new RangeError("Cannot access index `8` in a splice buffer");
		},
	],
};

describe("MarkdownContent", () => {
	afterEach(() => {
		for (const root of mounted.splice(0)) act(() => root.unmount());
		vi.restoreAllMocks();
	});

	it("falls back to plain text when parsing fails, and recovers once the text changes", () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const container = document.createElement("div");
		const root = createRoot(container);
		mounted.push(root);

		act(() => root.render(<MarkdownContent text={"**BOOM** 第一行\n第二行"} definition={failingDefinition} {...hostProps} />));
		expect(container.querySelector("strong")).toBeNull();
		expect(container.textContent).toBe("**BOOM** 第一行\n第二行");

		act(() => root.render(<MarkdownContent text="**fine**" definition={failingDefinition} {...hostProps} />));
		expect(container.querySelector("strong")?.textContent).toBe("fine");
	});

	it("drains a large unrevealed burst smoothly when streaming finishes instead of dumping it in one frame, while flushing small tails immediately", () => {
		vi.useFakeTimers();
		try {
			const container = document.createElement("div");
			const root = createRoot(container);
			mounted.push(root);

			const burst = "这是一段在执行过程结束后集中到达的长正文内容，用来验证流式结束时不会一帧全部砸出来。".repeat(8);
			act(() => root.render(<MarkdownContent text="" isStreamingTail {...hostProps} />));
			act(() => root.render(<MarkdownContent text={burst} isStreamingTail {...hostProps} />));
			const shownBeforeEnd = container.textContent?.length ?? 0;
			expect(shownBeforeEnd).toBeGreaterThan(0);
			expect(shownBeforeEnd).toBeLessThan(burst.length);

			// Stream ends immediately while most of the burst is still buffered.
			act(() => root.render(<MarkdownContent text={burst} isStreamingTail={false} {...hostProps} />));
			const shownOnEnd = container.textContent?.length ?? 0;
			expect(shownOnEnd).toBeLessThan(burst.length);

			// Bounded drain finishes smoothly within ~500ms without dragging on.
			act(() => {
				vi.advanceTimersByTime(600);
			});
			expect(container.textContent).toBe(burst);

			// Short remaining tail still flushes immediately when streaming ends.
			const shortContainer = document.createElement("div");
			const shortRoot = createRoot(shortContainer);
			mounted.push(shortRoot);
			const shortText = "简短结尾提示。";
			act(() => shortRoot.render(<MarkdownContent text="" isStreamingTail {...hostProps} />));
			act(() => shortRoot.render(<MarkdownContent text={shortText} isStreamingTail={false} {...hostProps} />));
			expect(shortContainer.textContent).toBe(shortText);
		} finally {
			vi.useRealTimers();
		}
	});
});
