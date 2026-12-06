import type { SettingsTab } from "@shared/store/atoms";

export type ActiveSettingsTab = Exclude<SettingsTab, "mcp" | "extensions">;

export interface SettingsNavigationItem {
	beta?: boolean;
	group?: string;
	groupLabel?: string;
	icon: string;
	key: ActiveSettingsTab;
	label: string;
	title?: string;
}

export interface SettingsPageModel {
	activeTab: ActiveSettingsTab;
	betaBadgeLabel: string;
	narrow: boolean;
	onSelectTab: (tab: ActiveSettingsTab) => void;
	tabs: readonly SettingsNavigationItem[];
	title: string;
}
