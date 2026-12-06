import { ThinkingBlock } from "@vetta-org/theme-ui/chat/ThinkingBlockView";
import { useTranslation } from "react-i18next";

interface ThinkingBlockProps {
	readonly text: string;
	readonly defaultExpanded?: boolean;
	readonly exportMode?: boolean;
	readonly title?: string;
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
				<ThinkingBlock.Content>{text}</ThinkingBlock.Content>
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
				<ThinkingBlock.Content>{text}</ThinkingBlock.Content>
			</ThinkingBlock.Frame>
		</ThinkingBlock.Root>
	);
}
