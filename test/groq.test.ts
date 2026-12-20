import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGroqProvider, parseFailedGeneration } from "../src/providers/groq.js";
import type { StreamEvent } from "../src/providers/types.js";

const create = vi.hoisted(() => vi.fn());

vi.mock("groq-sdk", () => ({
	default: class {
		chat = { completions: { create } };
	},
}));
vi.mock("consola", () => ({ consola: { debug: vi.fn(), warn: vi.fn() } }));

const known = new Set(["Read", "Write"]);

describe("parseFailedGeneration", () => {
	it.each([
		["Llama markup", '<function=Read {"file_path": "a.ts"}</function>'],
		["gpt-oss text", 'commentary to=functions.Read <|message|>{"file_path": "a.ts"}'],
		["a JSON object", '{"name": "Read", "arguments": {"file_path": "a.ts"}}'],
		["JSON with string arguments", '[{"name": "Read", "arguments": "{\\"file_path\\": \\"a.ts\\"}"}]'],
	])("recovers a call written as %s", (_format, text) => {
		const calls = parseFailedGeneration(text, known);
		expect(calls.map((c) => [c.name, JSON.parse(c.args)])).toEqual([["Read", { file_path: "a.ts" }]]);
	});

	it("keeps braces and quotes inside string arguments", () => {
		const args = { file_path: "a.ts", content: 'if (x) { say("}") }' };
		const calls = parseFailedGeneration(`to=functions.Write ${JSON.stringify(args)} trailing`, known);
		expect(JSON.parse(calls[0]!.args)).toEqual(args);
	});

	it.each([
		["an unknown tool in Llama markup", '<function=Delete {"file_path": "a.ts"}</function>'],
		["an unknown tool in gpt-oss text", 'to=functions.Delete {"file_path": "a.ts"}'],
		["an unknown tool in JSON", '{"name": "Delete", "arguments": {"file_path": "a.ts"}}'],
		["truncated arguments", 'to=functions.Read {"file_path": "a.ts"'],
		["ordinary text", "I will read the file now."],
	])("rejects %s", (_case, text) => {
		expect(parseFailedGeneration(text, known)).toEqual([]);
	});
});

describe("Groq provider recovery", () => {
	beforeEach(() => create.mockReset());

	// biome-ignore lint/correctness/useYield: stands in for a stream that fails before its first chunk.
	async function* failing(status: number, failed_generation?: string) {
		throw Object.assign(new Error(`${status} error`), { status, error: { failed_generation } });
	}

	async function* answering(content: string) {
		yield { choices: [{ delta: { content }, finish_reason: "stop" }] };
	}

	async function complete() {
		const events: StreamEvent[] = [];
		const tools = [{ name: "Read", description: "", input_schema: {} }];
		for await (const event of createGroqProvider("test-key").complete({
			model: "m",
			system: "",
			messages: [{ role: "user", content: "go" }],
			tools,
			max_tokens: 10,
		})) {
			events.push(event);
		}
		return events;
	}

	it("turns a rejected generation into a normal tool call", async () => {
		create.mockResolvedValueOnce(failing(400, '<function=Read {"file_path": "a.ts"}</function>'));
		const events = await complete();
		expect(events.map((e) => e.type)).toEqual([
			"tool_use_start",
			"tool_use_input_delta",
			"tool_use_end",
			"message_end",
		]);
		expect(events[0]).toMatchObject({ name: "Read" });
		expect(events.at(-1)).toMatchObject({ stop_reason: "tool_use" });
	});

	it("retries once when nothing can be recovered", async () => {
		create.mockResolvedValueOnce(failing(400, "garbage")).mockResolvedValueOnce(answering("hello"));
		const events = await complete();
		expect(create).toHaveBeenCalledTimes(2);
		expect(events[0]).toEqual({ type: "text_delta", delta: "hello" });
	});

	it("fails loudly after the retry instead of ending the turn as if it were done", async () => {
		create.mockImplementation(async () => failing(400, "garbage"));
		await expect(complete()).rejects.toThrow("kept returning a malformed tool call");
		expect(create).toHaveBeenCalledTimes(2);
	});

	it("does not retry unrelated errors", async () => {
		create.mockResolvedValueOnce(failing(429));
		await expect(complete()).rejects.toThrow("429");
		expect(create).toHaveBeenCalledTimes(1);
	});
});
