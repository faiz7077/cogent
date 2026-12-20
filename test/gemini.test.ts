import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGeminiProvider } from "../src/providers/gemini.js";
import type { StreamEvent } from "../src/providers/types.js";
import type { Message } from "../src/types.js";

const generateContentStream = vi.hoisted(() => vi.fn());

vi.mock("@google/genai", () => ({
	GoogleGenAI: class {
		models = { generateContentStream };
	},
}));
vi.mock("consola", () => ({ consola: { debug: vi.fn(), warn: vi.fn() } }));

async function* chunks(parts: unknown[]) {
	yield { candidates: [{ content: { parts } }] };
}

async function complete(messages: Message[], parts: unknown[] = [{ text: "ok" }]) {
	generateContentStream.mockResolvedValue(chunks(parts));
	const events: StreamEvent[] = [];
	for await (const event of createGeminiProvider("test-key").complete({
		model: "m",
		system: "",
		messages,
		tools: [],
		max_tokens: 100,
	})) {
		events.push(event);
	}
	return { events, contents: generateContentStream.mock.calls[0]![0].contents };
}

function history(...signatures: (string | undefined)[]): Message[] {
	return [
		{
			role: "assistant",
			content: signatures.map((thought_signature, i) => ({
				type: "tool_use",
				id: `id-${i}`,
				name: `Tool${i}`,
				input: {},
				thought_signature,
			})),
		},
		{
			role: "user",
			content: signatures.map((_, i) => ({ type: "tool_result", tool_use_id: `id-${i}`, content: "done" })),
		},
	];
}

describe("Gemini provider", () => {
	beforeEach(() => generateContentStream.mockReset());

	it("passes on the thought signature that arrives with a tool call", async () => {
		const { events } = await complete([], [{ functionCall: { name: "Ls", args: {} }, thoughtSignature: "sig" }]);
		expect(events).toContainEqual(expect.objectContaining({ type: "tool_use_end", thought_signature: "sig" }));
	});

	it("sends signatures back, leaving later parallel calls as Gemini sent them", async () => {
		const { contents } = await complete(history("sig", undefined));
		expect(contents[0].parts).toEqual([
			{ functionCall: { name: "Tool0", args: {} }, thoughtSignature: "sig" },
			{ functionCall: { name: "Tool1", args: {} } },
		]);
	});

	it("uses the documented placeholder for calls saved without a signature", async () => {
		const { contents } = await complete(history(undefined));
		expect(contents[0].parts[0].thoughtSignature).toBe("skip_thought_signature_validator");
	});

	it("labels each result with the tool's name, not our internal id", async () => {
		const { contents } = await complete(history("sig", undefined));
		expect(contents[1].parts.map((p: { functionResponse: { name: string } }) => p.functionResponse.name)).toEqual([
			"Tool0",
			"Tool1",
		]);
	});
});
