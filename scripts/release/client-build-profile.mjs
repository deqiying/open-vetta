export function resolveClientBuildProfile(value) {
	if (value === undefined || value === "") return "desktop-only";
	if (value === "desktop-only" || value === "full") return value;
	throw new Error(`Invalid VETTA_CLIENT_BUILD_PROFILE ${JSON.stringify(value)}; expected desktop-only or full`);
}
