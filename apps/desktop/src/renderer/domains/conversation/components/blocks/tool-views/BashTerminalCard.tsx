import { chatDisplayPreferencesAtom } from "@shared/store/atoms";
import { BashTerminal } from "@vetta-org/theme-ui/chat/BashTerminalCard";
import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { CopyIconButton } from "./shared/CopyIconButton";
import { formatDurationPrecise, formatPhases, formatStartedAt } from "./shared/format";
import { bashHeaderLabel } from "./shared/parse-tool";

/** Local shapes — avoid @shared/store so inventory is not dataHeavy. */
type ToolStatus = "pending" | "success" | "error" | "cancelled";
interface PhaseInfo {
	label: string;
	atMs: number;
}
interface BgTask {
	id: string;
	status: string;
	tail?: string;
	exitCode?: number;
}

function BackgroundTaskTail({ task }: { task: BgTask }): JSX.Element {
	const { t } = useTranslation("chat");
	const statusLine =
		task.status === "running" ? (
			<>
				<span className="icon-[solar--refresh-linear] h-3 w-3 animate-spin" />
				<span className="tool-call-shimmer-text">
					{t("bashTerminalCard.backgroundRunning", { id: task.id })}
				</span>
			</>
		) : (
			<>
				<span
					className={
						task.status === "completed"
							? "icon-[solar--check-circle-linear] h-3 w-3 text-muted-foreground/70"
							: task.status === "killed"
								? "icon-[solar--stop-circle-linear] h-3 w-3"
								: "icon-[solar--close-circle-linear] h-3 w-3 text-destructive"
					}
				/>
				<span>
					{t("bashTerminalCard.backgroundFinished", {
						id: task.id,
						status:
							task.status === "completed"
								? t("bashTerminalCard.statusCompleted")
								: task.status === "killed"
									? t("bashTerminalCard.statusKilled")
									: t("bashTerminalCard.statusFailed"),
					})}
					{task.exitCode !== undefined ? ` (exit ${task.exitCode})` : ""}
				</span>
			</>
		);
	return (
		<BashTerminal.BackgroundTaskTail taskId={task.id} status={task.status} tail={task.tail}>
			{statusLine}
		</BashTerminal.BackgroundTaskTail>
	);
}

export function BashTerminalCard({
	command,
	result,
	status,
	isError,
	startedAt,
	durationMs,
	phases,
	backgroundTask,
}: {
	command: string;
	result: string | undefined;
	status: ToolStatus;
	isError: boolean | undefined;
	startedAt: number | undefined;
	durationMs: number | undefined;
	phases: PhaseInfo[] | undefined;
	backgroundTask?: BgTask;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const { autoCollapseLongCommandOutput } = useAtomValue(chatDisplayPreferencesAtom);
	const pending = status === "pending";

	return (
		<BashTerminal.Root
			command={command}
			result={result}
			status={status}
			isError={isError}
			startedAt={startedAt}
			durationMs={durationMs}
			startedAtLabel={startedAt !== undefined ? formatStartedAt(startedAt) : undefined}
			durationLabel={durationMs !== undefined ? formatDurationPrecise(durationMs) : undefined}
			phasesLabel={
				phases && phases.length > 0 && durationMs !== undefined ? formatPhases(phases, durationMs) : undefined
			}
			headerLabel={bashHeaderLabel(status, command)}
			autoCollapseLongOutput={autoCollapseLongCommandOutput}
			labels={{
				metaDescription: t("bashTerminalCard.metaDescription"),
				executing: t("bashTerminalCard.executing"),
				meta: "meta",
				outputTitle: t("bashTerminalCard.outputTitle"),
				outputErrorBadge: t("bashTerminalCard.outputErrorBadge"),
				linesCount: (count) => t("bashTerminalCard.linesCount", { count }),
				expandCommand: (count) => t("bashTerminalCard.expandCommand", { count }),
				collapseCommand: t("bashTerminalCard.collapseCommand"),
				expandOutput: (count) => t("bashTerminalCard.expandOutput", { count }),
				collapseOutput: t("bashTerminalCard.collapseOutput"),
				expand: t("bashTerminalCard.expand"),
				collapse: t("bashTerminalCard.collapse"),
			}}
		>
			<BashTerminal.Card>
				<BashTerminal.Header>
					<BashTerminal.StatusDot />
					<BashTerminal.HeaderLabel />
					<BashTerminal.CopyAction>
						<CopyIconButton
							showLabel
							getText={() => command}
							label={t("bashTerminalCard.copyCommand")}
						/>
					</BashTerminal.CopyAction>
				</BashTerminal.Header>
				<BashTerminal.Command />
				<BashTerminal.Result>
					{result ? (
						<BashTerminal.CopyAction>
							<CopyIconButton
								showLabel
								getText={() => result}
								label={t("bashTerminalCard.copyOutput")}
							/>
						</BashTerminal.CopyAction>
					) : null}
				</BashTerminal.Result>
				{!pending && backgroundTask ? <BackgroundTaskTail task={backgroundTask} /> : null}
				<BashTerminal.PendingStatus />
				<BashTerminal.Meta />
			</BashTerminal.Card>
		</BashTerminal.Root>
	);
}
