import type { ToolCallBlock, ToolCallDiffStats } from "@shared/store/atoms";
import { parseDiff } from "./parse-diff";

function countTextLines(text: string): number {
	if (text.length === 0) return 0;
	const lines = text.split("\n");
	if (lines.at(-1) === "") lines.pop();
	return lines.length;
}

function nonZeroStats(additions: number, deletions: number): ToolCallDiffStats | null {
	return additions > 0 || deletions > 0 ? { additions, deletions } : null;
}

/**
 * 解析工具行展示用的行级变更统计（`+x −y`）。
 *
 * 仅在工具成功执行后显示；优先消费后端精确产出的 `uiDetails.diffStats`（如新版 `write`），
 * 其次解析 `uiDetails.diff`（如 `edit` 精确/分块编辑），旧会话中缺失 `diffStats` 的 `write`
 * 按入参 `content` 行数降级展示 `+N`。
 */
export function getToolCallDiffStats(block: ToolCallBlock): ToolCallDiffStats | null {
	if (block.status !== "success" || block.isError === true) return null;

	const explicit = block.uiDetails?.diffStats;
	if (explicit) {
		return nonZeroStats(explicit.additions, explicit.deletions);
	}

	const diff = block.uiDetails?.diff;
	if (typeof diff === "string" && diff.length > 0) {
		const { stats } = parseDiff(diff);
		return nonZeroStats(stats.added, stats.removed);
	}

	if (block.toolName === "write" && typeof block.args.content === "string") {
		return nonZeroStats(countTextLines(block.args.content), 0);
	}

	return null;
}
