import { RendererMarkdownContent } from "@shared/components/RendererMarkdownContent";
import { LiveThinkingView } from "@vetta-org/theme-ui/chat/LiveThinkingView";
import { ThinkingBlock } from "@vetta-org/theme-ui/chat/ThinkingBlockView";
import { liveThinkingMarkdownDefinition, thinkingMarkdownDefinition } from "@vetta-org/theme-ui/markdown";
import { memo } from "react";
import { useTranslation } from "react-i18next";

interface ThinkingBlockProps {
	readonly text: string;
	readonly defaultExpanded?: boolean;
	readonly exportMode?: boolean;
	readonly title?: string;
}

/** 思考正文按紧凑弱化 Markdown 渲染；流式态跳过 Shiki 与延迟放出，避免滚动视口测高滞后。 */
export const ThinkingMarkdown = memo(function ThinkingMarkdown({
	text,
	live = false,
}: {
	readonly text: string;
	readonly live?: boolean;
}): JSX.Element {
	return (
		<RendererMarkdownContent
			text={text}
			isStreamingTail={false}
			definition={live ? liveThinkingMarkdownDefinition : thinkingMarkdownDefinition}
		/>
	);
});

export function LiveThinkingBlock({ text }: { readonly text: string }): JSX.Element {
	return (
		<LiveThinkingView text={text}>
			<ThinkingMarkdown text={text} live />
		</LiveThinkingView>
	);
}

export function ThinkingBlockView({
	text,
	defaultExpanded = false,
	exportMode = false,
	title,
}: ThinkingBlockProps): JSX.Element {
	const { t } = useTranslation("chat");
	const resolvedTitle = title ?? t("thinkingBlock.title");
	return (
		<ThinkingBlock.Root defaultExpanded={defaultExpanded} exportMode={exportMode}>
			<ThinkingBlock.Frame>
				<ThinkingBlock.Trigger
					data-export-label-collapsed={resolvedTitle}
					data-export-label-expanded={resolvedTitle}
				>
					<ThinkingBlock.Icon />
					<ThinkingBlock.Title>{resolvedTitle}</ThinkingBlock.Title>
					<ThinkingBlock.LineCount>
						{t("thinkingBlock.lineCount", { count: text.split("\n").length })}
					</ThinkingBlock.LineCount>
					<ThinkingBlock.Chevron />
				</ThinkingBlock.Trigger>
				<ThinkingBlock.Content>
					<ThinkingMarkdown text={text} />
				</ThinkingBlock.Content>
			</ThinkingBlock.Frame>
		</ThinkingBlock.Root>
	);
}

/** Work narration keeps the same behavior and layout but omits the technical line count. */
export function ConciseThinkingBlockView({
	text,
	defaultExpanded = false,
	exportMode = false,
	title,
}: ThinkingBlockProps): JSX.Element {
	const { t } = useTranslation("chat");
	const resolvedTitle = title ?? t("thinkingBlock.title");
	return (
		<ThinkingBlock.Root defaultExpanded={defaultExpanded} exportMode={exportMode}>
			<ThinkingBlock.Frame>
				<ThinkingBlock.Trigger
					data-export-label-collapsed={resolvedTitle}
					data-export-label-expanded={resolvedTitle}
				>
					<ThinkingBlock.Icon />
					<ThinkingBlock.Title>{resolvedTitle}</ThinkingBlock.Title>
					<ThinkingBlock.Chevron />
				</ThinkingBlock.Trigger>
				<ThinkingBlock.Content>
					<ThinkingMarkdown text={text} />
				</ThinkingBlock.Content>
			</ThinkingBlock.Frame>
		</ThinkingBlock.Root>
	);
}
