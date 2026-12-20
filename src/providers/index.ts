import { createAnthropicProvider } from "./anthropic.js";
import { createGeminiProvider } from "./gemini.js";
import { createGroqProvider } from "./groq.js";
import type { ModelInfo, Provider } from "./types.js";

// All supported models — add more here as needed
export const MODELS: ModelInfo[] = [
	// Anthropic
	{
		id: "claude-sonnet-5",
		name: "Claude Sonnet 5",
		provider: "anthropic",
		contextWindow: 1_000_000,
		maxOutputTokens: 128_000,
	},
	{
		id: "claude-haiku-4-5",
		name: "Claude Haiku 4.5",
		provider: "anthropic",
		contextWindow: 200_000,
		maxOutputTokens: 64_000,
	},
	// Gemini. Google refuses the 2.0 and 2.5 ids for new API keys; its errors name
	// these two as the replacements.
	{
		id: "gemini-3.8-flash",
		name: "Gemini 3.8 Flash",
		provider: "gemini",
		contextWindow: 1_048_576,
		maxOutputTokens: 65536,
	},
	{
		id: "gemini-3.5-flash-lite",
		name: "Gemini 3.5 Flash Lite",
		provider: "gemini",
		contextWindow: 1_048_576,
		maxOutputTokens: 65536,
	},
	// Groq. The llama-3.x and kimi ids Groq hosted through 2025 have been retired;
	// these are what /v1/models actually serves.
	{
		id: "openai/gpt-oss-120b",
		name: "GPT-OSS 120B",
		provider: "groq",
		contextWindow: 131_072,
		maxOutputTokens: 65536,
	},
	{
		id: "openai/gpt-oss-20b",
		name: "GPT-OSS 20B",
		provider: "groq",
		contextWindow: 131_072,
		maxOutputTokens: 65536,
	},
	{ id: "qwen/qwen3.8-27b", name: "Qwen3.8 27B", provider: "groq", contextWindow: 131_042, maxOutputTokens: 16384 },
	{ id: "qwen/qwen3.6-27b", name: "Qwen3.6 27B", provider: "groq", contextWindow: 131_072, maxOutputTokens: 16384 },
	{ id: "groq/compound", name: "Compound", provider: "groq", contextWindow: 131_072, maxOutputTokens: 8192 },
	{ id: "groq/compound-mini", name: "Compound Mini", provider: "groq", contextWindow: 131_072, maxOutputTokens: 8192 },
];

export function createProvider(providerName: string, apiKey: string): Provider {
	switch (providerName) {
		case "anthropic":
			return createAnthropicProvider(apiKey);
		case "gemini":
			return createGeminiProvider(apiKey);
		case "groq":
			return createGroqProvider(apiKey);
		default:
			throw new Error(`Unknown provider: "${providerName}". Available: anthropic, gemini, groq`);
	}
}

export function getModelInfo(modelId: string): ModelInfo | undefined {
	return MODELS.find((m) => m.id === modelId);
}

export function getProviderModels(providerName: string): ModelInfo[] {
	return MODELS.filter((m) => m.provider === providerName);
}

// Picked deliberately rather than "first in the list": the default should be a
// fast, widely-available model, not the largest one.
const DEFAULT_MODELS: Record<string, string> = {
	anthropic: "claude-sonnet-5",
	gemini: "gemini-3.5-flash-lite",
	groq: "openai/gpt-oss-120b",
};

export function getDefaultModel(providerName: string): string {
	const preferred = DEFAULT_MODELS[providerName];
	if (preferred) return preferred;

	const models = getProviderModels(providerName);
	if (models.length === 0) throw new Error(`No models for provider: ${providerName}`);
	return models[0]!.id;
}
