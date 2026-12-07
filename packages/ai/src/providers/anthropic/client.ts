import Anthropic from "@anthropic-ai/sdk";
import type { FetchFunction, Model } from "../../types.js";
import { resolveProviderMaxRetries } from "../retry-policy.js";

const claudeCodeVersion = "2.1.2";

export function normalizeAnthropicBaseUrl(baseUrl: string | undefined): string | undefined {
	if (!baseUrl) return undefined;
	const trimmed = baseUrl.trim();
	if (!trimmed) return undefined;
	try {
		const parsed = new URL(trimmed);
		const trimmedPath = parsed.pathname.replace(/\/+$/, "");
		if (!trimmedPath.endsWith("/v1")) return trimmed;
		// @anthropic-ai/sdk 会在所有资源路径前固定拼接 `/v1/...`，仅剥离末尾独立的 `/v1`
		// 路径段，避免 `/v1/v1/messages`，同时不影响 `/v1beta` 或中间段 `/v1/anthropic`。
		const strippedPath = trimmedPath.slice(0, -"/v1".length);
		parsed.pathname = strippedPath || "/";
		const normalized = parsed.toString();
		return strippedPath === "" && !parsed.search && !parsed.hash ? normalized.replace(/\/$/, "") : normalized;
	} catch {
		return trimmed;
	}
}

export function createAnthropicClient(
	model: Model<"anthropic-messages">,
	apiKey: string,
	interleavedThinking: boolean,
	optionsHeaders?: Record<string, string>,
	dynamicHeaders?: Record<string, string>,
	providerFetch?: FetchFunction,
	maxRetries?: number,
): { client: Anthropic; isOAuthToken: boolean } {
	const resolvedMaxRetries = resolveProviderMaxRetries(maxRetries);
	const baseURL = normalizeAnthropicBaseUrl(model.gatewayUrl || model.baseUrl);
	if (model.provider === "github-copilot") {
		const betaFeatures = interleavedThinking ? ["interleaved-thinking-2025-05-14"] : [];
		return {
			client: new Anthropic({
				apiKey: null,
				authToken: apiKey,
				baseURL,
				dangerouslyAllowBrowser: true,
				defaultHeaders: mergeHeaders(
					{
						accept: "application/json",
						"anthropic-dangerous-direct-browser-access": "true",
						...(betaFeatures.length > 0 ? { "anthropic-beta": betaFeatures.join(",") } : {}),
					},
					model.headers,
					dynamicHeaders,
					optionsHeaders,
				),
				fetch: providerFetch,
				maxRetries: resolvedMaxRetries,
			}),
			isOAuthToken: false,
		};
	}

	const betaFeatures = ["fine-grained-tool-streaming-2025-05-14"];
	if (interleavedThinking) betaFeatures.push("interleaved-thinking-2025-05-14");

	if (isOAuthToken(apiKey)) {
		return {
			client: new Anthropic({
				apiKey: null,
				authToken: apiKey,
				baseURL,
				dangerouslyAllowBrowser: true,
				defaultHeaders: mergeHeaders(
					{
						accept: "application/json",
						"anthropic-dangerous-direct-browser-access": "true",
						"anthropic-beta": `claude-code-20250219,oauth-2025-04-20,${betaFeatures.join(",")}`,
						"user-agent": `claude-cli/${claudeCodeVersion} (external, cli)`,
						"x-app": "cli",
					},
					model.headers,
					optionsHeaders,
				),
				fetch: providerFetch,
				maxRetries: resolvedMaxRetries,
			}),
			isOAuthToken: true,
		};
	}

	return {
		client: new Anthropic({
			apiKey,
			baseURL,
			dangerouslyAllowBrowser: true,
			defaultHeaders: mergeHeaders(
				{
					accept: "application/json",
					"anthropic-dangerous-direct-browser-access": "true",
					"anthropic-beta": betaFeatures.join(","),
				},
				model.headers,
				optionsHeaders,
			),
			fetch: providerFetch,
			maxRetries: resolvedMaxRetries,
		}),
		isOAuthToken: false,
	};
}

function isOAuthToken(apiKey: string): boolean {
	return apiKey.includes("sk-ant-oat");
}

function mergeHeaders(...headerSources: (Record<string, string> | undefined)[]): Record<string, string> {
	const merged: Record<string, string> = {};
	for (const headers of headerSources) {
		if (headers) Object.assign(merged, headers);
	}
	return merged;
}
