/**
 * 思考标题栏里的单行摘要：思考收起时也能跟上推理在说什么。
 *
 * 进行中的摘要按固定字数（Unicode 码点）整块推进：攒满一块才换一次，突发到达时只显示窗口内最新的一块，
 * 不随每个字抖动。结束后显示末尾一段（含不满一块的部分）。
 */

/** 每次推进的码点数。 */
export const THINKING_EXCERPT_BLOCK_SIZE = 24;
/** 第一块攒满后等这么久再提交，窗口内到达的更新只保留最新一块。 */
export const THINKING_EXCERPT_MERGE_MS = 100;

/** 压成一行并去掉常见的 Markdown 标记符号，截断时前面补省略号。 */
export function formatThinkingExcerpt(text: string, truncated: boolean): string {
	const line = text
		.replace(/[*`#>_~]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!line) return "";
	return truncated ? `…${line}` : line;
}

/** 已结束的思考：末尾一块（含不满一块的部分）。 */
export function settledThinkingExcerpt(text: string, size = THINKING_EXCERPT_BLOCK_SIZE): string {
	const trimmed = text.trimEnd();
	// 每个码点最多占两个 UTF-16 单元，先粗切再按码点取尾。
	const tail = Array.from(trimmed.slice(-2 * size))
		.slice(-size)
		.join("");
	return formatThinkingExcerpt(tail, trimmed.length > tail.length);
}

export interface ExcerptAdvance {
	/** 最新一块整块的起点（UTF-16 下标）。 */
	readonly start: number;
	/** 已消费到的位置：最后一个整块的终点。 */
	readonly end: number;
}

/** 从 `end` 往后消费新攒满的整块；没有新整块时返回 null。 */
export function advanceThinkingExcerpt(
	text: string,
	end: number,
	size = THINKING_EXCERPT_BLOCK_SIZE,
): ExcerptAdvance | null {
	let offset = end;
	let count = 0;
	let blockStart = end;
	let latestStart = end;
	let consumed = end;
	for (const character of text.slice(end)) {
		offset += character.length;
		count += 1;
		if (count === size) {
			latestStart = blockStart;
			consumed = offset;
			blockStart = offset;
			count = 0;
		}
	}
	return consumed === end ? null : { start: latestStart, end: consumed };
}
