import { ModelsProvidersSectionView } from "@vetta-org/theme-ui/settings";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { AddAiServiceDialog } from "./AddAiServiceDialog";
import { ModelsFetchedModelsDrawer } from "./ModelsFetchedModelsDrawer";
import { ModelsModelDialog } from "./ModelsModelDialog";
import { ModelsProviderDialog } from "./ModelsProviderDialog";
import { ModelsProviderRow } from "./ModelsProviderRow";
import { PresetProviderRow } from "./PresetProviderRow";
import type { ModelsSettingsModel } from "./useModelsSettingsModel";
import type { PresetProvidersSectionModel } from "./usePresetProvidersSectionModel";

export function ModelsProvidersSection({
	model,
	presetModel,
}: {
	model: ModelsSettingsModel;
	presetModel?: PresetProvidersSectionModel;
}): JSX.Element {
	const { t } = useTranslation("settings");
	const [addServiceOpen, setAddServiceOpen] = useState(false);

	const adoptedPresetById = useMemo(
		() => new Map((presetModel?.rows ?? []).filter((row) => row.adopted).map((row) => [row.id, row])),
		[presetModel?.rows],
	);

	const configuredRows = useMemo(() => {
		const providers = model.config?.providers;
		if (!providers) return [];
		const items: JSX.Element[] = [];

		for (const name of Object.keys(providers)) {
			const provider = providers[name];
			if (!provider) continue;
			const isManagedOrTemplate = provider.source === "template" || provider.source === "magpie";
			if (isManagedOrTemplate) {
				const presetRow = adoptedPresetById.get(name);
				if (presetRow && presetModel) {
					items.push(
						<PresetProviderRow
							key={name}
							row={presetRow}
							draftKey={presetModel.draftKeys[presetRow.id] ?? ""}
							saving={presetModel.saving}
							labels={presetModel.labels}
							onToggleExpanded={presetModel.onToggleExpanded}
							onToggleEditor={presetModel.onToggleEditor}
							onDraftKeyChange={presetModel.onDraftKeyChange}
							onAdopt={presetModel.onAdopt}
							onToggleEnabled={presetModel.onToggleEnabled}
							onRemove={presetModel.onRemove}
							onRefreshModels={presetModel.onRefreshModels}
							onCopyApiKey={presetModel.onCopyApiKey}
							onOpenManagedGuide={presetModel.onOpenManagedGuide}
							variant="card"
						/>,
					);
				}
				continue;
			}
			items.push(<ModelsProviderRow key={name} name={name} model={model} />);
		}

		return items;
	}, [adoptedPresetById, model, presetModel]);

	const handleStartAdd = (): void => {
		if (presetModel) {
			setAddServiceOpen(true);
		} else {
			model.onStartAddProvider();
		}
	};

	return (
		<>
			<ModelsProvidersSectionView
				section={SETTINGS_SECTION["models-providers"]}
				labels={{
					localProviders: t("aiServices"),
					addProvider: t("addAiService"),
					noProvidersAdded: t("noAiServicesConfigured"),
				}}
				count={configuredRows.length}
				showAddButton={!model.addingProvider}
				onStartAdd={handleStartAdd}
				empty={configuredRows.length === 0}
				rows={configuredRows}
			/>
			{presetModel && (
				<AddAiServiceDialog
					open={addServiceOpen}
					onOpenChange={setAddServiceOpen}
					presetModel={presetModel}
					onSelectCustomEndpoint={model.onStartAddProvider}
				/>
			)}
			<ModelsProviderDialog model={model} />
			<ModelsModelDialog model={model} />
			<ModelsFetchedModelsDrawer model={model} />
		</>
	);
}
