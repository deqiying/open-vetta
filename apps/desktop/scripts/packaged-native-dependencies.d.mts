export interface PackagedNativeDependencies {
	required: string[];
	optional: string[];
	asarUnpack: string[];
}

export interface PackagedNativeDependencyOptions {
	speechInputEnabled?: boolean;
}

export const SPEECH_INPUT_NATIVE_DEPENDENCIES: readonly string[];

export function resolvePackagedNativeDependencies(
	platformFamilies: Set<string>,
	options?: PackagedNativeDependencyOptions,
): PackagedNativeDependencies;

export function resolveMainBundleExternals(options?: PackagedNativeDependencyOptions): string[];
