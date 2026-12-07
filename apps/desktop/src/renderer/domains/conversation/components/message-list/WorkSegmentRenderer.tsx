import type { ChatToolCallPresentationViewModel, ThinkingBlock, ToolCallBlock } from "@shared/store/atoms";
import {
	chatDisplayPreferencesAtom,
	languageAtom,
	pluginAgentToolLabelsAtom,
	pluginI18nByIdAtom,
} from "@shared/store/atoms";
import { ProcessSummaryChips, ProcessSummaryMetrics } from "@vetta-org/theme-ui/chat/AssistantMessageView";
import { SegmentShell } from "@vetta-org/theme-ui/chat/MessageBlockSegmentsView";
import { ProgressGroup } from "@vetta-org/theme-ui/chat/ProgressGroupView";
import { ToolCallDiffStats } from "@vetta-org/theme-ui/chat/ToolCallBlockView";
import { useAtomValue } from "jotai";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { useToolCallLabel } from "../../hooks/useToolCallBlockCapabilities";
import { CompactionBlockView } from "../blocks/CompactionBlock";
import { ErrorBlockView } from "../blocks/ErrorBlock";
import { TextBlockView } from "../blocks/TextBlock";
import { ConciseThinkingBlockView, LiveThinkingBlock } from "../blocks/ThinkingBlock";
import { EmbeddedToolCallBlockView, ToolCallBlockView } from "../blocks/ToolCallBlock";
import { formatDurationCompact } from "../blocks/tool-views/shared/format";
import {
	getShellCommand,
	getToolSkillName,
	parseMcpTool,
	type ToolLabelResult,
	toolAlias,
	toolIcon,
	toolLabel,
	truncateFirstLine,
} from "../blocks/tool-views/shared/parse-tool";
import { ToolPathTooltip } from "../blocks/tool-views/shared/ToolPathTooltip";
import { getToolCallDiffStats } from "../blocks/tool-views/shared/tool-diff-stats";
import { ContentRenderer } from "./ContentRendering";
import { useExpansion } from "./expansionStore";
import { buildProcessSummaryView, buildSemanticGroupTitle, summarizeProcessBlocks } from "./processSummaryModel";
import type { GroupBlock, ProgressGroupSegment, WorkSegment } from "./progressGroupModel";
import { isProgressGroupDone } from "./progressGroupModel";
import { ToolCallPresentation } from "./ToolCallPresentation";
import { compactWorkActivityText, selectWorkGroupActivity } from "./workActivityModel";

function useToolLabelInputs(): void {
	// toolLabel reads these stores outside React; subscribe here so live titles and rows
	// are recomputed when the language or a plugin-provided label changes.
	useAtomValue(languageAtom);
	useAtomValue(pluginAgentToolLabelsAtom);
	useAtomValue(pluginI18nByIdAtom);
}

function getRowSemanticIcon(block: ToolCallBlock): { icon: string; colorClass: string } {
	if (block.status === "pending") {
		return {
			icon: "icon-[solar--refresh-linear] animate-spin",
			colorClass: "text-muted-foreground/60",
		};
	}
	if (block.status === "error" || block.isError === true) {
		return {
			icon: "icon-[solar--danger-circle-linear]",
			colorClass: "text-destructive/80",
		};
	}
	if (block.status === "cancelled") {
		return {
			icon: "icon-[solar--close-circle-linear]",
			colorClass: "text-muted-foreground/55",
		};
	}
	if (block.toolName === "invoke_skill") {
		return {
			icon: toolIcon(block.toolName),
			colorClass: "text-primary",
		};
	}
	return {
		icon: toolIcon(block.toolName),
		colorClass: "text-muted-foreground/70",
	};
}

/** Row text: always keep tool alias/identity as prefix, with description primary and arg preview secondary. */
function rowText(
	block: ToolCallBlock,
	label: ToolLabelResult,
): {
	prefix?: string;
	text: string;
	textTooltip?: string;
	secondary?: string;
	secondaryTooltip?: string;
} {
	const description = typeof block.args.description === "string" ? block.args.description.trim() : "";
	const shellCommand = getShellCommand(block);
	const skillName = getToolSkillName(block);

	if (skillName) {
		const skillArgs = typeof block.args.args === "string" ? block.args.args.trim() : "";
		const text = description || skillArgs || toolAlias(block.toolName);
		const secondary = description && skillArgs ? skillArgs : undefined;
		return { text, ...(secondary ? { secondary } : {}) };
	}

	if (shellCommand) {
		const commandPreview = `$ ${truncateFirstLine(shellCommand, 48)}`;
		return {
			prefix: toolAlias(block.toolName),
			text: description || commandPreview,
			...(description ? { secondary: commandPreview } : {}),
		};
	}

	return {
		prefix: label.name,
		text: label.detail,
		...(label.detailTitle ? { textTooltip: label.detailTitle } : {}),
		...(label.secondary ? { secondary: label.secondary } : {}),
		...(label.secondaryTitle ? { secondaryTooltip: label.secondaryTitle } : {}),
	};
}

interface StageRowProps {
	block: ToolCallBlock;
	exportMode: boolean;
	defaultExpanded?: boolean;
}

const StageRow = memo(function StageRow({ block, exportMode, defaultExpanded = false }: StageRowProps) {
	const [expanded, toggle] = useExpansion(`row:${block.toolCallId}`, defaultExpanded);
	const { t } = useTranslation("chat");
	const label = useToolCallLabel(block, true);
	const { prefix, text, textTooltip, secondary, secondaryTooltip } = rowText(block, label);
	const mcp = parseMcpTool(block.toolName);
	const skillName = getToolSkillName(block);
	const semantic = getRowSemanticIcon(block);
	const diffStats = getToolCallDiffStats(block);
	const durationLabel = block.durationMs !== undefined ? formatDurationCompact(block.durationMs) : null;

	return (
		<ProgressGroup.RowRoot exportMode={exportMode} expanded={expanded} onToggle={toggle}>
			<ProgressGroup.RowFrame>
				<ProgressGroup.RowTrigger>
					<span aria-hidden="true" className={`${semantic.icon} h-3.5 w-3.5 shrink-0 ${semantic.colorClass}`} />
					{skillName ? (
						<span className="shrink-0 rounded-full border border-primary/25 bg-primary/10 px-1.5 py-px text-[10px] font-medium leading-4 text-primary">
							{t("messageList.processSummary.skillChip", { name: skillName })}
						</span>
					) : null}
					{mcp ? (
						<span className="shrink-0 rounded-full border border-border/60 bg-muted/70 px-1.5 py-px text-[10px] font-medium leading-4 text-foreground/80">
							{t("messageList.processSummary.mcpChip", { server: mcp.server })}
						</span>
					) : null}
					{prefix ? (
						<span className="shrink-0 text-[12px] font-medium text-foreground/75">{prefix}</span>
					) : null}
					{text ? (
						textTooltip ? (
							<ToolPathTooltip path={textTooltip} exportMode={exportMode}>
								<ProgressGroup.RowText>{text}</ProgressGroup.RowText>
							</ToolPathTooltip>
						) : (
							<ProgressGroup.RowText title={text}>{text}</ProgressGroup.RowText>
						)
					) : null}
					{secondary ? (
						secondaryTooltip ? (
							<ToolPathTooltip path={secondaryTooltip} exportMode={exportMode}>
								<span className="hidden min-w-0 max-w-[35%] truncate font-mono text-[11px] text-muted-foreground/50 sm:inline">
									{secondary}
								</span>
							</ToolPathTooltip>
						) : (
							<span
								title={secondary}
								className="hidden min-w-0 max-w-[35%] truncate font-mono text-[11px] text-muted-foreground/50 sm:inline"
							>
								{secondary}
							</span>
						)
					) : null}
					{diffStats ? (
						<ToolCallDiffStats additions={diffStats.additions} deletions={diffStats.deletions} />
					) : null}
					<span className="ml-auto flex shrink-0 items-center gap-1.5">
						{durationLabel ? (
							<span className="text-[11px] tabular-nums text-muted-foreground/45">{durationLabel}</span>
						) : null}
						<ProgressGroup.RowChevron />
					</span>
				</ProgressGroup.RowTrigger>
				<ProgressGroup.RowContent>
					<ContentRenderer block={block} exportMode={exportMode}>
						<EmbeddedToolCallBlockView block={block} exportMode={exportMode} aliased />
					</ContentRenderer>
				</ProgressGroup.RowContent>
			</ProgressGroup.RowFrame>
		</ProgressGroup.RowRoot>
	);
});

interface StageGroupProps {
	segment: ProgressGroupSegment;
	fallbackTitle: string;
	exportMode: boolean;
	isLiveActivity: boolean;
	isStreamingMessage: boolean;
	liveThinkingId?: string | null;
	liveToolCallId?: string | null;
}

const StageGroup = memo(function StageGroup({
	segment,
	fallbackTitle,
	exportMode,
	isLiveActivity,
	isStreamingMessage,
	liveThinkingId,
	liveToolCallId,
}: StageGroupProps) {
	const preferences = useAtomValue(chatDisplayPreferencesAtom);
	const { t } = useTranslation("chat");
	useToolLabelInputs();
	const done = isProgressGroupDone(segment);

	// 流式执行期间默认展开当前进行中的小组；若开启「已完成小组自动收起」，完成后自动折叠。
	const defaultExpanded =
		!exportMode &&
		isStreamingMessage &&
		(preferences.autoCollapseCompletedGroups ? isLiveActivity && !done : true);
	const [expanded, toggle] = useExpansion(`stage:${segment.id}`, defaultExpanded);

	const activity = isLiveActivity && !done ? selectWorkGroupActivity(segment.blocks) : null;
	let liveTitle: string | null = null;
	if (activity?.type === "thinking") {
		liveTitle = t("messageList.progressGroup.thinkingActivity", { text: activity.preview });
	} else if (activity?.type === "tool") {
		const phase = compactWorkActivityText(activity.block.currentPhase ?? "");
		const description = compactWorkActivityText(
			typeof activity.block.args.description === "string" ? activity.block.args.description : "",
		);
		liveTitle = phase || description || toolLabel(activity.block, true).name;
	}

	const summaryStats = summarizeProcessBlocks(segment.blocks, { showThinking: preferences.showThinking });
	const summaryView = buildProcessSummaryView(summaryStats, {
		toolCount: (count) => t("messageList.processSummary.toolCount", { count }),
		shellCount: (count) => t("messageList.processSummary.shellCount", { count }),
		hasThinking: t("messageList.processSummary.hasThinking"),
		errorCount: (count) => t("messageList.processSummary.errorCount", { count }),
		skillChip: (name) => t("messageList.processSummary.skillChip", { name }),
		mcpChip: (server) => t("messageList.processSummary.mcpChip", { server }),
		moreChip: (count) => t("messageList.processSummary.moreChip", { count }),
	});

	return (
		<ProgressGroup.Root
			blockCount={segment.blocks.length}
			done={done}
			exportMode={exportMode}
			expanded={expanded}
			onToggle={toggle}
		>
			<ProgressGroup.Frame>
				<ProgressGroup.Trigger>
					<ProgressGroup.Status />
					<ProgressGroup.Title>
						{liveTitle ?? segment.summary ?? segment.label ?? fallbackTitle}
					</ProgressGroup.Title>
					{summaryView.metrics.length > 0 ? (
						<ProcessSummaryMetrics metrics={summaryView.metrics} size="compact" className="ml-1" />
					) : null}
					{summaryView.chips.length > 0 ? <ProcessSummaryChips chips={summaryView.chips} /> : null}
					<ProgressGroup.Chevron />
				</ProgressGroup.Trigger>
				<ProgressGroup.Content>
					{/* thinking 与工具调用按原顺序同列，展开阶段后可见。 */}
					{segment.blocks.map((block) =>
						block.type === "tool_call" ? (
							<StageRow
								key={block.toolCallId}
								block={block}
								exportMode={exportMode}
								defaultExpanded={!exportMode && liveToolCallId === block.toolCallId}
							/>
						) : (
							<ContentRenderer key={block.id} block={block} exportMode={exportMode}>
								{liveThinkingId === block.id ? (
									// 进行中的思考就地展示实时滚动卡片，不脱离所属阶段组。
									<LiveThinkingBlock key={`thinking-${block.id}`} text={block.text} />
								) : (
									<ConciseThinkingBlockView
										key={`thinking-${block.id}`}
										text={block.text}
										defaultExpanded={!preferences.autoCollapseThinking}
										exportMode={exportMode}
										title={t("messageList.progressGroup.thinkingLabel")}
									/>
								)}
							</ContentRenderer>
						),
					)}
				</ProgressGroup.Content>
			</ProgressGroup.Frame>
		</ProgressGroup.Root>
	);
});

interface WorkSegmentRendererProps {
	segment: WorkSegment;
	presentation?: ChatToolCallPresentationViewModel;
	onTeamMemberOpen?: (memberId: string) => void;
	isStreamingTail?: boolean;
	/** This is the last process segment in the currently streaming assistant turn. */
	isLiveActivity?: boolean;
	/** Whether the enclosing assistant message is still streaming. */
	isStreamingMessage?: boolean;
	/** Whether this segment sits inside the process flow (styles intermediate text as sub-narrative). */
	isProcessSegment?: boolean;
	/** 仍在追加的 thinking block id：就地换成实时滚动卡片。 */
	liveThinkingId?: string | null;
	/** 正在调用的最后一个工具 id：默认展开，完成后自动折叠。 */
	liveToolCallId?: string | null;
	animateIn?: boolean;
	exportMode?: boolean;
}

function areBlocksEqual(previous: GroupBlock[], next: GroupBlock[]): boolean {
	return previous.length === next.length && previous.every((block, index) => block === next[index]);
}

function arePropsEqual(previous: WorkSegmentRendererProps, next: WorkSegmentRendererProps): boolean {
	if (
		previous.isStreamingTail !== next.isStreamingTail ||
		previous.isLiveActivity !== next.isLiveActivity ||
		previous.isStreamingMessage !== next.isStreamingMessage ||
		previous.isProcessSegment !== next.isProcessSegment ||
		previous.liveThinkingId !== next.liveThinkingId ||
		previous.liveToolCallId !== next.liveToolCallId ||
		previous.animateIn !== next.animateIn ||
		previous.exportMode !== next.exportMode ||
		previous.presentation !== next.presentation ||
		previous.onTeamMemberOpen !== next.onTeamMemberOpen
	) {
		return false;
	}
	const a = previous.segment;
	const b = next.segment;
	if (a.type !== b.type) return false;
	if (a.type === "single") return b.type === "single" && a.block === b.block;
	if (a.type === "tool_group") return b.type === "tool_group" && areBlocksEqual(a.blocks, b.blocks as GroupBlock[]);
	if (a.type === "progress_divider") return b.type === "progress_divider" && a.block === b.block;
	const other = b as ProgressGroupSegment;
	return (
		a.label === other.label &&
		a.summary === other.summary &&
		a.closed === other.closed &&
		areBlocksEqual(a.blocks, other.blocks)
	);
}

/**
 * Process & answer segment renderer.
 * Supports flat narrative flow, key-tools-first mode, and progress-group collapse mode.
 */
export const WorkSegmentRenderer = memo(function WorkSegmentRenderer({
	segment,
	presentation,
	onTeamMemberOpen,
	isStreamingTail = false,
	isLiveActivity = false,
	isStreamingMessage = false,
	isProcessSegment = false,
	liveThinkingId,
	liveToolCallId,
	animateIn = false,
	exportMode = false,
}: WorkSegmentRendererProps) {
	const { t } = useTranslation("chat");
	const preferences = useAtomValue(chatDisplayPreferencesAtom);
	let content: JSX.Element | null;

	if (segment.type === "progress_divider") {
		content = null;
	} else if (segment.type === "progress_group") {
		content = (
			<StageGroup
				segment={segment}
				fallbackTitle={t("messageList.progressGroup.fallbackTitle")}
				exportMode={exportMode}
				isLiveActivity={isLiveActivity}
				isStreamingMessage={isStreamingMessage}
				liveThinkingId={liveThinkingId}
				liveToolCallId={liveToolCallId}
			/>
		);
	} else if (segment.type === "tool_group") {
		const blocks = segment.blocks as (ToolCallBlock | ThinkingBlock)[];
		const toolBlocks = blocks.filter((block): block is ToolCallBlock => block.type === "tool_call");
		const done = toolBlocks.every((block) => block.status !== "pending");
		const firstThinking = blocks.find((block): block is ThinkingBlock => block.type === "thinking");
		const stats = summarizeProcessBlocks(blocks, { showThinking: preferences.showThinking });
		const semanticTitle =
			toolBlocks.length === 0
				? t(isLiveActivity ? "messageList.progressGroup.thinking" : "messageList.progressGroup.thinkingLabel")
				: done
					? buildSemanticGroupTitle(stats.categories, {
							search: t("messageList.groupActions.search"),
							read: t("messageList.groupActions.read"),
							write: t("messageList.groupActions.write"),
							shell: t("messageList.groupActions.shell"),
							skill: t("messageList.groupActions.skill"),
							mcp: t("messageList.groupActions.mcp"),
							fallback: t("messageList.progressGroup.genericDone", { count: toolBlocks.length }),
							joinSeparator: t("messageList.groupActions.joinSeparator"),
							andConnector: t("messageList.groupActions.andConnector"),
							etcSuffix: t("messageList.groupActions.etcSuffix"),
						})
					: t("messageList.progressGroup.genericRunning");

		content = (
			<StageGroup
				segment={{
					type: "progress_group",
					id: `heuristic-${toolBlocks[0]?.toolCallId ?? firstThinking?.id ?? "empty"}`,
					stageId: "heuristic",
					closed: done && !isLiveActivity,
					blocks,
				}}
				fallbackTitle={semanticTitle}
				exportMode={exportMode}
				isLiveActivity={isLiveActivity}
				isStreamingMessage={isStreamingMessage}
				liveThinkingId={liveThinkingId}
				liveToolCallId={liveToolCallId}
			/>
		);
	} else {
		switch (segment.block.type) {
			case "text":
				content = (
					<TextBlockView
						text={segment.block.text}
						isStreamingTail={isStreamingTail}
						className={isProcessSegment ? "text-[13px] leading-[1.6] text-foreground/85" : undefined}
					/>
				);
				break;
			case "thinking":
				content =
					liveThinkingId === segment.block.id ? (
						<LiveThinkingBlock text={segment.block.text} />
					) : (
						<ConciseThinkingBlockView
							text={segment.block.text}
							defaultExpanded={!preferences.autoCollapseThinking}
							exportMode={exportMode}
							title={t("messageList.progressGroup.thinkingLabel")}
						/>
					);
				break;
			case "tool_call": {
				const defaultExpanded = !exportMode && liveToolCallId === segment.block.toolCallId;
				content = presentation ? (
					<ToolCallPresentation
						block={segment.block}
						presentation={presentation}
						exportMode={exportMode}
						defaultExpanded={defaultExpanded}
						aliased
						onTeamMemberOpen={onTeamMemberOpen}
					/>
				) : (
					<ToolCallBlockView
						block={segment.block}
						exportMode={exportMode}
						defaultExpanded={defaultExpanded}
						aliased
					/>
				);
				break;
			}
			case "error":
				content = <ErrorBlockView block={segment.block} exportMode={exportMode} />;
				break;
			case "compaction":
				content = <CompactionBlockView block={segment.block} exportMode={exportMode} />;
				break;
			default:
				content = null;
		}
	}

	return (
		<SegmentShell animateIn={animateIn}>
			{segment.type === "single" || segment.type === "progress_divider" ? (
				<ContentRenderer block={segment.block} isStreamingTail={isStreamingTail} exportMode={exportMode}>
					{content}
				</ContentRenderer>
			) : (
				content
			)}
		</SegmentShell>
	);
}, arePropsEqual);
