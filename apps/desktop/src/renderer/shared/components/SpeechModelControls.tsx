import type { SpeechModelState } from "@preload/api";
import { Button } from "@shared/components/ui/button";
import { useTranslation } from "react-i18next";

const MIB = 1024 * 1024;

/** 以 MiB 显示模型体积，与发布说明中的「约 160 MiB」口径一致。 */
export function formatSpeechModelSize(bytes: number): string {
	const mib = bytes / MIB;
	return `${mib >= 10 ? Math.round(mib) : mib.toFixed(1)} MiB`;
}

export function speechModelProgressPercent(state: SpeechModelState): number {
	if (state.totalBytes <= 0) return 0;
	return Math.min(100, Math.floor(((state.downloadedBytes ?? 0) / state.totalBytes) * 100));
}

export interface SpeechModelControlsProps {
	readonly state: SpeechModelState;
	readonly onInstall: () => void;
	readonly onCancel: () => void;
	/** 仅在允许移除已安装模型的位置（设置页）提供。 */
	readonly onRemove?: () => void;
}

/**
 * 离线语音模型的安装状态与操作：未安装/损坏时下载，下载中显示进度并可取消，
 * 失败时说明原因并重试，就绪后可选移除。只呈现状态并转发用户意图，不直接调用 IPC。
 */
export function SpeechModelControls({ state, onInstall, onCancel, onRemove }: SpeechModelControlsProps): JSX.Element {
	const { t } = useTranslation("chat");
	const percent = speechModelProgressPercent(state);

	let statusText: string;
	let statusClass = "text-muted-foreground";
	let action: JSX.Element | null = null;
	switch (state.phase) {
		case "downloading":
			statusText = t("speechModel.states.downloading", {
				downloaded: formatSpeechModelSize(state.downloadedBytes ?? 0),
				total: formatSpeechModelSize(state.totalBytes),
			});
			action = (
				<Button variant="outline" size="sm" type="button" onClick={onCancel}>
					{t("speechModel.actions.cancel")}
				</Button>
			);
			break;
		case "ready":
			statusText = t("speechModel.states.ready");
			statusClass = "text-emerald-400";
			action = onRemove ? (
				<Button variant="destructive" size="sm" type="button" onClick={onRemove}>
					<span className="icon-[solar--trash-bin-trash-linear] h-3.5 w-3.5" />
					{t("speechModel.actions.remove")}
				</Button>
			) : null;
			break;
		case "failed":
			statusText = state.errorCode ? t(`speechModel.errors.${state.errorCode}`) : t("speechModel.states.failed");
			statusClass = "text-destructive";
			action = (
				<Button variant="primary" size="sm" type="button" onClick={onInstall}>
					<span className="icon-[solar--refresh-linear] h-3.5 w-3.5" />
					{t("speechModel.actions.retry")}
				</Button>
			);
			break;
		case "not-installed":
			statusText = state.damaged ? t("speechModel.states.damaged") : t("speechModel.states.notInstalled");
			statusClass = state.damaged ? "text-amber-400" : "text-muted-foreground";
			action = (
				<Button variant="primary" size="sm" type="button" onClick={onInstall}>
					<span className="icon-[solar--download-minimalistic-linear] h-3.5 w-3.5" />
					{state.damaged ? t("speechModel.actions.redownload") : t("speechModel.actions.download")}
				</Button>
			);
			break;
		default:
			statusText = t("inputBar.speech.errors.unsupported");
	}

	return (
		<div className="flex min-w-0 flex-col gap-2">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<span className={`min-w-0 text-[12px] ${statusClass}`}>{statusText}</span>
				{action}
			</div>
			{state.phase === "downloading" ? (
				<div
					role="progressbar"
					aria-label={t("speechModel.progressLabel")}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={percent}
					className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
				>
					<div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${percent}%` }} />
				</div>
			) : null}
		</div>
	);
}
