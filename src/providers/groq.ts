// Groq provider — OpenAI-compatible chat completions with streaming.
// Docs: https://console.groq.com/docs/openai

import { consola } from "consola";
import Groq from "groq-sdk";
import type { ContentBlock } from "../types.js";
import type { CompletionOptions, Provider, StreamEvent } from "./types.js";

// Translate our universal Message[] into OpenAI/Groq chat messages. Tool calls
// live on the assistant message; tool results become separate "tool" messages.
function toGroqMessages(messages: CompletionOptions["messages"]) {
	// biome-ignore lint/complexity/useFlatMap: map().flat() preserves the union return type; flatMap doesn't infer it.
	return messages
		.filter((m) => m.role !== "system")
		.map((m) => {
			if (typeof m.content === "string") {
				return { role: m.role as "user" | "assistant", content: m.content };
			}

			const textParts = m.content
				.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text")
				.map((b) => b.text)
				.join("");

			const toolCalls = m.content
				.filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use")
				.map((b) => ({
					id: b.id,
					type: "function" as const,
					function: { name: b.name, arguments: JSON.stringify(b.input) },
				}));

			if (m.role === "assistant") {
				return {
					role: "assistant" as const,
					content: textParts || null,
					...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
				};
			}

			const toolResults = m.content.filter(
				(b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result",
			);

			if (toolResults.length > 0) {
				return toolResults.map((b) => ({
					role: "tool" as const,
					tool_call_id: b.tool_use_id,
					content: b.content,
				}));
			}

			return { role: "user" as const, content: textParts };
		})
		.flat();
}

// A tool call recovered from Groq's failed_generation text.
export interface RecoveredToolCall {
	name: string;
	args: string;
}

// Return the balanced {...} JSON object that starts at `start`, or undefined.
function balancedJsonAt(text: string, start: number): string | undefined {
	let depth = 0;
	let inString = false;
	for (let i = start; i < text.length; i++) {
		const ch = text[i];
		if (inString) {
			if (ch === "\\") i++;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') inString = true;
		else if (ch === "{") depth++;
		else if (ch === "}") {
			depth--;
			if (depth === 0) return text.slice(start, i + 1);
		}
	}
	return undefined;
}

function isJsonObject(s: string): boolean {
	try {
		const v = JSON.parse(s);
		return typeof v === "object" && v !== null && !Array.isArray(v);
	} catch {
		return false;
	}
}

// When a model writes a tool call as plain text, Groq rejects it with a 400
// and returns the text as failed_generation. Models use different shapes:
//   Llama:    <function=Read {"file_path": "a.ts"}</function>
//   gpt-oss:  ...to=functions.Read ... {"file_path": "a.ts"}
//   JSON:     {"name": "Read", "arguments": {...}}  (or an array of these)
// Recover every call we can; only names in `known` are accepted.
export function parseFailedGeneration(text: string, known: Set<string>): RecoveredToolCall[] {
	const calls: RecoveredToolCall[] = [];

	for (const m of text.matchAll(/<function=(\w+)\s*(\{[\s\S]*?\})\s*<\/function>/g)) {
		if (known.has(m[1]!) && isJsonObject(m[2]!)) calls.push({ name: m[1]!, args: m[2]! });
	}
	if (calls.length > 0) return calls;

	for (const m of text.matchAll(/to=functions\.(\w+)/g)) {
		const name = m[1]!;
		const brace = text.indexOf("{", m.index! + m[0].length);
		if (!known.has(name) || brace === -1) continue;
		const json = balancedJsonAt(text, brace);
		if (json && isJsonObject(json)) calls.push({ name, args: json });
	}
	if (calls.length > 0) return calls;

	try {
		const parsed = JSON.parse(text.trim());
		for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
			const name = item?.name ?? item?.function?.name;
			let args = item?.arguments ?? item?.parameters ?? item?.function?.arguments ?? {};
			if (typeof args === "string") args = JSON.parse(args);
			if (typeof name === "string" && known.has(name)) calls.push({ name, args: JSON.stringify(args) });
		}
	} catch {
		// Not JSON: nothing more to recover.
	}
	return calls;
}

const MAX_RECOVERY_RETRIES = 1;

export function createGroqProvider(apiKey: string): Provider {
	const client = new Groq({ apiKey });

	async function* run(options: CompletionOptions, attempt: number): AsyncGenerator<StreamEvent> {
		const messages = [{ role: "system", content: options.system }, ...toGroqMessages(options.messages)];

		const tools = options.tools.map((t) => ({
			type: "function" as const,
			function: {
				name: t.name,
				description: t.description,
				parameters: t.input_schema,
			},
		}));

		consola.debug(`groq: ${options.model}, ${messages.length} messages, ${tools.length} tools`);

		const stream = await client.chat.completions.create({
			model: options.model,
			messages: messages as any,
			tools: tools.length > 0 ? tools : undefined,
			stream: true,
			max_tokens: options.max_tokens,
			temperature: options.temperature,
		});

		// Groq streams tool-call arguments as fragments, keyed by index.
		const toolCallAccumulator: Record<number, { id: string; name: string; args: string }> = {};
		let finishReason = "end_turn";
		let promptTokens = 0;
		let completionTokens = 0;

		try {
			for await (const chunk of stream) {
				const delta = chunk.choices[0]?.delta;
				if (chunk.choices[0]?.finish_reason) {
					finishReason = chunk.choices[0].finish_reason;
				}
				if (chunk.x_groq?.usage) {
					promptTokens = chunk.x_groq.usage.prompt_tokens ?? 0;
					completionTokens = chunk.x_groq.usage.completion_tokens ?? 0;
				}
				if (!delta) continue;

				if (delta.content) {
					yield { type: "text_delta", delta: delta.content };
				}

				for (const tc of delta.tool_calls ?? []) {
					const idx = tc.index;
					if (tc.id) {
						toolCallAccumulator[idx] = { id: tc.id, name: tc.function?.name ?? "", args: "" };
						yield { type: "tool_use_start", id: tc.id, name: tc.function?.name ?? "" };
					}
					if (tc.function?.arguments) {
						toolCallAccumulator[idx]!.args += tc.function.arguments;
						yield { type: "tool_use_input_delta", id: toolCallAccumulator[idx]!.id, delta: tc.function.arguments };
					}
				}
			}
		} catch (err: any) {
			// Some models write a tool call as plain text instead of a structured
			// call; Groq rejects that with a 400 carrying failed_generation.
			const failedGen = err?.error?.failed_generation as string | undefined;
			if (err?.status !== 400 || failedGen === undefined) throw err;

			const known = new Set(options.tools.map((t) => t.name));
			const recovered = parseFailedGeneration(failedGen, known);
			if (recovered.length === 0) {
				// Nothing usable in the text. Generation is not deterministic, so ask
				// again once; never end the turn silently as if the task were done.
				if (attempt < MAX_RECOVERY_RETRIES) {
					consola.warn("groq: tool call came back as unparseable text, retrying once");
					yield* run(options, attempt + 1);
					return;
				}
				throw new Error(
					`groq: ${options.model} kept returning a malformed tool call. Retry, or switch model with --model or /model.`,
				);
			}

			consola.warn(`groq: recovered ${recovered.length} tool call(s) from failed_generation`);
			for (const call of recovered) {
				const idx = Object.keys(toolCallAccumulator).length;
				const id = `tc_${call.name}_${idx}`;
				toolCallAccumulator[idx] = { id, name: call.name, args: call.args };
				yield { type: "tool_use_start", id, name: call.name };
				yield { type: "tool_use_input_delta", id, delta: call.args };
			}
			finishReason = "tool_calls";
		}

		for (const tc of Object.values(toolCallAccumulator)) {
			yield { type: "tool_use_end", id: tc.id };
		}

		yield {
			type: "message_end",
			stop_reason: finishReason === "tool_calls" ? "tool_use" : "end_turn",
			usage: { input_tokens: promptTokens, output_tokens: completionTokens },
		};
	}

	return {
		name: "groq",
		complete: (options: CompletionOptions) => run(options, 0),
	};
}
